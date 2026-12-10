"""Trip planning orchestration service supporting any past, forecast, or climatology date."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import time
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable
from zoneinfo import ZoneInfo

from routing.clients import (
    ExternalAPIError,
    HourlyWeatherPoint,
    OpenMeteoClient,
    OsrmRoutingClient,
    RoutingClient,
    WeatherClient,
    WeatherForecastSeries,
)
from routing.clients.open_meteo import weather_coord_key
from routing.risk import (
    RiskLevel,
    RouteMetricsInput,
    classify_checkpoint_weather,
    compute_route_risk_summary,
    rank_routes,
)
from routing.services.checkpoints import METERS_PER_MILE, build_route_checkpoints
from routing.services.heatmap import build_heatmap_geojson, sample_corridor_points
from routing.services.weather_sources import (
    classify_eta_source,
    previous_five_years_datetimes,
    summarize_five_year_samples,
)

TRACTOR_TARE_WEIGHT_LB = 35_000.0
VALID_INTERVALS = (10, 25, 50)


class PlanValidationError(ValueError):
    """Raised when user trip inputs are invalid."""


@dataclass(frozen=True)
class TripPlanRequest:
    origin_lat: float
    origin_lon: float
    origin_label: str
    destination_lat: float
    destination_lon: float
    destination_label: str
    departure_local: str
    load_lb: float
    interval_miles: int


@dataclass(frozen=True)
class EvaluatedHourWeather:
    wind_mph: float
    gusts_mph: float
    rain_in_hr: float
    snow_in_hr: float
    level: RiskLevel
    label: str
    rule: str
    source_label: str
    high_or_worse_years: int | None = None
    total_years: int | None = None


def _perpendicular_distance(
    pt: tuple[float, float],
    start: tuple[float, float],
    end: tuple[float, float],
) -> float:
    dx = end[0] - start[0]
    dy = end[1] - start[1]
    if dx == 0.0 and dy == 0.0:
        return ((pt[0] - start[0]) ** 2 + (pt[1] - start[1]) ** 2) ** 0.5
    num = abs(dy * pt[0] - dx * pt[1] + end[0] * start[1] - end[1] * start[0])
    den = (dx * dx + dy * dy) ** 0.5
    return num / den


def _douglas_peucker(
    coords: list[tuple[float, float]],
    tolerance: float = 0.00012,
) -> list[tuple[float, float]]:
    if len(coords) <= 2:
        return coords
    stack: list[tuple[int, int]] = [(0, len(coords) - 1)]
    keep = [False] * len(coords)
    keep[0] = True
    keep[-1] = True

    while stack:
        start_idx, end_idx = stack.pop()
        max_dist = 0.0
        index = start_idx
        for i in range(start_idx + 1, end_idx):
            dist = _perpendicular_distance(coords[i], coords[start_idx], coords[end_idx])
            if dist > max_dist:
                max_dist = dist
                index = i
        if max_dist > tolerance:
            keep[index] = True
            if index - start_idx > 1:
                stack.append((start_idx, index))
            if end_idx - index > 1:
                stack.append((index, end_idx))

    return [pt for pt, k in zip(coords, keep) if k]


def _downsample_coords(coords: list[tuple[float, float]], max_points: int = 3000) -> list[list[float]]:
    if len(coords) <= max_points:
        return [[lon, lat] for lat, lon in coords]
    simplified = _douglas_peucker(coords, tolerance=0.00012)
    if len(simplified) > max_points:
        simplified = _douglas_peucker(coords, tolerance=0.0003)
    return [[lon, lat] for lat, lon in simplified]


def _extract_hour_sample(
    by_time: dict[datetime, HourlyWeatherPoint],
    target_hour: datetime,
) -> tuple[float, float, float, float] | None:
    precip_hour = target_hour + timedelta(hours=1)
    w_pt = by_time.get(target_hour)
    if w_pt is None:
        return None
    p_pt = by_time.get(precip_hour) or w_pt
    if (
        w_pt.wind_mph is None
        or w_pt.gusts_mph is None
        or p_pt.rain_in_hr is None
        or p_pt.snow_in_hr is None
    ):
        return None
    return w_pt.wind_mph, w_pt.gusts_mph, p_pt.rain_in_hr, p_pt.snow_in_hr


def _nearest_coord_map(
    unique_coords: list[tuple[float, float]],
    sampled_coords: list[tuple[float, float]],
) -> dict[tuple[float, float], tuple[float, float]]:
    mapping: dict[tuple[float, float], tuple[float, float]] = {}
    for lat, lon in unique_coords:
        best = min(
            sampled_coords,
            key=lambda c: (c[0] - lat) ** 2 + (c[1] - lon) ** 2,
        )
        mapping[weather_coord_key(lat, lon)] = best
    return mapping


def _dedupe_and_cap(
    coords: list[tuple[float, float]],
    grid_deg: float,
    max_pts: int,
) -> list[tuple[float, float]]:
    by_cell: dict[tuple[int, int], tuple[float, float]] = {}
    for lat, lon in coords:
        cell = (round(lat / grid_deg), round(lon / grid_deg))
        by_cell.setdefault(cell, (lat, lon))
    pts = list(by_cell.values())
    if len(pts) > max_pts:
        step = (len(pts) - 1) / (max_pts - 1)
        pts = [pts[round(i * step)] for i in range(max_pts)]
    return pts


def _index_series_map(
    coords: list[tuple[float, float]],
    series_list: list[WeatherForecastSeries],
) -> dict[tuple[float, float], dict[datetime, HourlyWeatherPoint]]:
    return {
        weather_coord_key(lat, lon): {pt.time_utc: pt for pt in fc.hourly}
        for (lat, lon), fc in zip(coords, series_list)
    }


def build_trip_plan(
    req: TripPlanRequest,
    routing_client: RoutingClient | None = None,
    weather_client: WeatherClient | None = None,
    now_utc: datetime | None = None,
    on_progress: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    """Execute routing, any-date weather lookup, risk scoring, ranking, and heatmap build."""
    if not (0 <= req.load_lb <= 80_000):
        raise PlanValidationError("Load weight must be between 0 and 80,000 lb.")
    if req.interval_miles not in VALID_INTERVALS:
        raise PlanValidationError("Checkpoint interval must be 10, 25, or 50 miles.")

    try:
        naive_dep = datetime.fromisoformat(req.departure_local)
    except ValueError as exc:
        raise PlanValidationError("Invalid departure date/time format.") from exc

    current_utc = now_utc or datetime.now(timezone.utc)
    r_client = routing_client or OsrmRoutingClient()
    w_client = weather_client or OpenMeteoClient()

    if on_progress:
        on_progress("routes")

    # Fetch origin timezone in parallel with route geometry
    with ThreadPoolExecutor(max_workers=2) as pool:
        tz_future = pool.submit(w_client.get_timezone, req.origin_lat, req.origin_lon)
        route_future = pool.submit(
            r_client.get_routes,
            origin=(req.origin_lat, req.origin_lon),
            destination=(req.destination_lat, req.destination_lon),
            gross_weight_lb=req.load_lb + TRACTOR_TARE_WEIGHT_LB,
            departure_utc=current_utc,
        )
        origin_tz_name, _ = tz_future.result()
        origin_tz = ZoneInfo(origin_tz_name)
        if naive_dep.tzinfo is None:
            departure_local_dt = naive_dep.replace(tzinfo=origin_tz)
        else:
            departure_local_dt = naive_dep.astimezone(origin_tz)
        departure_utc = departure_local_dt.astimezone(timezone.utc)
        gross_weight_lb = req.load_lb + TRACTOR_TARE_WEIGHT_LB
        raw_routes, routing_notice = route_future.result()

    if on_progress:
        on_progress("weather")

    route_checkpoints: dict[str, list[Any]] = {}
    all_coords_rounded: dict[tuple[float, float], tuple[float, float]] = {}
    needed_hours: set[datetime] = set()

    for route in raw_routes:
        cps = build_route_checkpoints(route, req.interval_miles, departure_utc)
        route_checkpoints[route.route_id] = cps
        for cp in cps:
            key = weather_coord_key(cp.lat, cp.lon)
            all_coords_rounded.setdefault(key, (cp.lat, cp.lon))
            needed_hours.add(cp.eta_utc.replace(minute=0, second=0, microsecond=0))

    heatmap_points = sample_corridor_points(raw_routes)
    for lat, lon in heatmap_points:
        key = weather_coord_key(lat, lon)
        all_coords_rounded.setdefault(key, (lat, lon))

    base_hm_hour = departure_utc.replace(minute=0, second=0, microsecond=0)
    for h in range(49):
        needed_hours.add(base_hm_hour + timedelta(hours=h))

    unique_coords = list(all_coords_rounded.values())

    # Partition needed hours by Open-Meteo source
    need_forecast = False
    need_past_days = False
    archive_dates: set[date] = set()
    clim_years: dict[int, set[date]] = {}

    for hr in needed_hours:
        src = classify_eta_source(hr, current_utc)
        if src.kind == "forecast":
            need_forecast = True
        elif src.kind == "forecast_past":
            need_forecast = True
            need_past_days = True
        elif src.kind == "archive":
            archive_dates.add(hr.date())
            archive_dates.add((hr + timedelta(hours=1)).date())
        else:
            for hist_dt in previous_five_years_datetimes(hr, current_utc):
                s = clim_years.setdefault(hist_dt.year, set())
                s.add(hist_dt.date())
                s.add((hist_dt + timedelta(hours=1)).date())

    forecast_map: dict[tuple[float, float], dict[datetime, HourlyWeatherPoint]] = {}
    if need_forecast:
        max_fc_hour = max(
            (
                hr
                for hr in needed_hours
                if classify_eta_source(hr, current_utc).kind in ("forecast", "forecast_past")
            ),
            default=current_utc,
        )
        needed_days = max(2, (max_fc_hour.date() - current_utc.date()).days + 2)
        fc_days = min(16, needed_days)
        fc_list = w_client.get_hourly_forecasts(
            unique_coords,
            forecast_days=fc_days,
            past_days=7 if need_past_days else 0,
        )
        forecast_map = _index_series_map(unique_coords, fc_list)

    archive_map: dict[tuple[float, float], dict[datetime, HourlyWeatherPoint]] = {}
    if archive_dates:
        arch_coords = _dedupe_and_cap(unique_coords, grid_deg=0.75, max_pts=45)
        arch_list = w_client.get_archive_forecasts(
            arch_coords,
            start_date=min(archive_dates),
            end_date=max(archive_dates),
        )
        by_arch = {
            pt_coord: {pt.time_utc: pt for pt in fc.hourly}
            for pt_coord, fc in zip(arch_coords, arch_list)
        }
        nearest_arch = _nearest_coord_map(unique_coords, arch_coords)
        archive_map = {
            wkey: by_arch[nearest_arch[wkey]]
            for wkey in (weather_coord_key(lat, lon) for lat, lon in unique_coords)
        }

    clim_maps_by_year: dict[int, dict[tuple[float, float], dict[datetime, HourlyWeatherPoint]]] = {}
    if clim_years:
        clim_coords = _dedupe_and_cap(unique_coords, grid_deg=1.0, max_pts=25)
        nearest_clim = _nearest_coord_map(unique_coords, clim_coords)

        for idx_y, (y, dates) in enumerate(sorted(clim_years.items())):
            if idx_y > 0:
                time.sleep(0.25)
            y_list = w_client.get_archive_forecasts(
                clim_coords,
                start_date=min(dates),
                end_date=max(dates),
            )
            by_clim = {
                pt_coord: {pt.time_utc: pt for pt in fc.hourly}
                for pt_coord, fc in zip(clim_coords, y_list)
            }
            clim_maps_by_year[y] = {
                wkey: by_clim[nearest_clim[wkey]]
                for wkey in (weather_coord_key(lat, lon) for lat, lon in unique_coords)
            }

    if on_progress:
        on_progress("risk")

    eval_cache: dict[tuple[tuple[float, float], datetime], EvaluatedHourWeather] = {}

    def evaluate_at(coord_key: tuple[float, float], eta_utc: datetime) -> EvaluatedHourWeather:
        target_hour = eta_utc.replace(minute=0, second=0, microsecond=0)
        cache_key = (coord_key, target_hour)
        if cache_key in eval_cache:
            return eval_cache[cache_key]

        src = classify_eta_source(target_hour, current_utc)
        if src.kind in ("forecast", "forecast_past"):
            sample = _extract_hour_sample(forecast_map.get(coord_key, {}), target_hour)
            if sample is None:
                raise ExternalAPIError(
                    "Open-Meteo",
                    f"Missing forecast weather data at {target_hour.isoformat()}; cannot classify as Low.",
                )
            wind_mph, gusts_mph, rain_in_hr, snow_in_hr = sample
            risk = classify_checkpoint_weather(
                wind_mph=wind_mph,
                rain_in_hr=rain_in_hr,
                snow_in_hr=snow_in_hr,
                load_lb=req.load_lb,
            )
            evaluated = EvaluatedHourWeather(
                wind_mph=wind_mph,
                gusts_mph=gusts_mph,
                rain_in_hr=rain_in_hr,
                snow_in_hr=snow_in_hr,
                level=risk.level,
                label=risk.label,
                rule=risk.rule,
                source_label=src.label,
            )
        elif src.kind == "archive":
            sample = _extract_hour_sample(archive_map.get(coord_key, {}), target_hour)
            if sample is None:
                raise ExternalAPIError(
                    "Open-Meteo",
                    f"Missing historical weather data at {target_hour.isoformat()}; cannot classify as Low.",
                )
            wind_mph, gusts_mph, rain_in_hr, snow_in_hr = sample
            risk = classify_checkpoint_weather(
                wind_mph=wind_mph,
                rain_in_hr=rain_in_hr,
                snow_in_hr=snow_in_hr,
                load_lb=req.load_lb,
            )
            evaluated = EvaluatedHourWeather(
                wind_mph=wind_mph,
                gusts_mph=gusts_mph,
                rain_in_hr=rain_in_hr,
                snow_in_hr=snow_in_hr,
                level=risk.level,
                label=risk.label,
                rule=risk.rule,
                source_label=src.label,
            )
        else:
            hist_dts = previous_five_years_datetimes(target_hour, current_utc)
            samples: list[tuple[float, float, float, float]] = []
            for hist_dt in hist_dts:
                cmap = clim_maps_by_year.get(hist_dt.year, {})
                s = _extract_hour_sample(cmap.get(coord_key, {}), hist_dt)
                if s is not None:
                    samples.append(s)
            if not samples:
                raise ExternalAPIError(
                    "Open-Meteo",
                    f"Missing 5-year historical data for {target_hour.isoformat()}; cannot classify as Low.",
                )
            clim = summarize_five_year_samples(samples, req.load_lb)
            evaluated = EvaluatedHourWeather(
                wind_mph=clim.wind_mph,
                gusts_mph=clim.gusts_mph,
                rain_in_hr=clim.rain_in_hr,
                snow_in_hr=clim.snow_in_hr,
                level=clim.median_level,
                label=clim.label,
                rule=clim.rule,
                source_label=src.label,
                high_or_worse_years=clim.high_or_worse_years,
                total_years=clim.total_years,
            )

        eval_cache[cache_key] = evaluated
        return evaluated

    route_outputs: list[dict[str, Any]] = []
    ranking_inputs: list[RouteMetricsInput] = []
    seen_sources: list[str] = []

    def record_source(label: str) -> None:
        if label not in seen_sources:
            seen_sources.append(label)

    for route in raw_routes:
        cps = route_checkpoints[route.route_id]
        cp_payloads: list[dict[str, Any]] = []
        cp_levels: list[tuple[float, RiskLevel]] = []

        for cp in cps:
            coord_key = weather_coord_key(cp.lat, cp.lon)
            ev = evaluate_at(coord_key, cp.eta_utc)
            record_source(ev.source_label)
            cp_levels.append((cp.mile_marker, ev.level))
            eta_local = cp.eta_utc.astimezone(origin_tz)
            cp_payload: dict[str, Any] = {
                "index": cp.index,
                "mile_marker": cp.mile_marker,
                "lat": round(cp.lat, 5),
                "lon": round(cp.lon, 5),
                "eta_utc": cp.eta_utc.isoformat(),
                "eta_local": eta_local.strftime("%Y-%m-%d %H:%M"),
                "wind_mph": round(ev.wind_mph, 1),
                "gusts_mph": round(ev.gusts_mph, 1),
                "rain_in_hr": round(ev.rain_in_hr, 2),
                "snow_in_hr": round(ev.snow_in_hr, 2),
                "risk_level": int(ev.level),
                "risk_label": ev.label,
                "rule": ev.rule,
                "source_label": ev.source_label,
            }
            if ev.high_or_worse_years is not None:
                cp_payload["high_or_worse_years"] = ev.high_or_worse_years
                cp_payload["total_years"] = ev.total_years
            cp_payloads.append(cp_payload)

        summary = compute_route_risk_summary(cp_levels)
        distance_miles = round(route.distance_meters / METERS_PER_MILE, 1)
        duration_seconds = int(round(route.duration_seconds))
        arrival_local = (departure_utc + timedelta(seconds=duration_seconds)).astimezone(origin_tz)

        ranking_inputs.append(
            RouteMetricsInput(
                route_id=route.route_id,
                name=route.name,
                distance_miles=distance_miles,
                duration_seconds=duration_seconds,
                no_travel_miles=summary.no_travel_miles,
                severe_miles=summary.severe_miles,
                high_miles=summary.high_miles,
                average_risk=summary.average_risk,
            )
        )
        route_outputs.append(
            {
                "route_id": route.route_id,
                "name": route.name,
                "distance_miles": distance_miles,
                "duration_seconds": duration_seconds,
                "arrival_local": arrival_local.strftime("%Y-%m-%d %H:%M"),
                "no_travel_miles": summary.no_travel_miles,
                "severe_miles": summary.severe_miles,
                "high_miles": summary.high_miles,
                "average_risk": summary.average_risk,
                "geometry": {
                    "type": "LineString",
                    "coordinates": _downsample_coords(route.coordinates),
                },
                "checkpoints": cp_payloads,
            }
        )

    ranked = rank_routes(ranking_inputs)
    rank_order = {r.route_id: idx for idx, r in enumerate(ranked.ordered_routes)}
    route_outputs.sort(key=lambda r: rank_order[r["route_id"]])

    heatmap_geojson = build_heatmap_geojson(
        points=heatmap_points,
        departure_utc=departure_utc,
        now_utc=current_utc,
        score_at_coord_hour=lambda ck, hr: evaluate_at(ck, hr).level,
    )
    for hs in heatmap_geojson.get("hour_sources", []):
        record_source(hs)

    return {
        "origin": {
            "label": req.origin_label,
            "lat": req.origin_lat,
            "lon": req.origin_lon,
            "timezone": origin_tz_name,
        },
        "destination": {
            "label": req.destination_label,
            "lat": req.destination_lat,
            "lon": req.destination_lon,
        },
        "departure_local": departure_local_dt.strftime("%Y-%m-%d %H:%M"),
        "departure_utc": departure_utc.isoformat(),
        "load_lb": req.load_lb,
        "gross_weight_lb": gross_weight_lb,
        "interval_miles": req.interval_miles,
        "routing_notice": routing_notice,
        "data_sources": seen_sources,
        "recommendation": {
            "recommended_route_id": ranked.recommended_route_id,
            "all_routes_unsafe": ranked.all_routes_unsafe,
            "reason": ranked.reason,
        },
        "routes": route_outputs,
        "heatmap": heatmap_geojson,
    }
