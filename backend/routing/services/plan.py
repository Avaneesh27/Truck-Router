"""Trip planning orchestration service."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from routing.clients import (
    ExternalAPIError,
    HourlyWeatherPoint,
    OpenMeteoClient,
    OsrmRoutingClient,
    RawRoute,
    RoutingClient,
    WeatherClient,
    WeatherForecastSeries,
)
from routing.risk import (
    RiskLevel,
    RouteMetricsInput,
    classify_checkpoint_weather,
    compute_route_risk_summary,
    rank_routes,
)
from routing.services.checkpoints import METERS_PER_MILE, build_route_checkpoints
from routing.services.heatmap import build_heatmap_geojson, sample_corridor_points

TRACTOR_TARE_WEIGHT_LB = 35_000.0
VALID_INTERVALS = (10, 25, 50)


class PlanValidationError(ValueError):
    """Raised when user trip inputs are invalid or outside forecast range."""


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


def _pick_weather_at_eta(
    series: WeatherForecastSeries,
    eta_utc: datetime,
) -> tuple[float, float, float, float]:
    """Pick (wind_mph, gusts_mph, rain_in_hr, snow_in_hr) for the hour containing eta_utc."""
    by_time: dict[datetime, HourlyWeatherPoint] = {pt.time_utc: pt for pt in series.hourly}
    wind_hour = eta_utc.replace(minute=0, second=0, microsecond=0)
    precip_hour = wind_hour + timedelta(hours=1)

    w_pt = by_time.get(wind_hour)
    if w_pt is None:
        raise PlanValidationError(
            f"Trip ETA ({eta_utc.isoformat()}) extends beyond the available weather forecast range."
        )
    p_pt = by_time.get(precip_hour) or w_pt

    if (
        w_pt.wind_mph is None
        or w_pt.gusts_mph is None
        or p_pt.rain_in_hr is None
        or p_pt.snow_in_hr is None
    ):
        raise ExternalAPIError(
            "Open-Meteo",
            f"Missing weather data at {wind_hour.isoformat()}; cannot classify risk as Low.",
        )

    return w_pt.wind_mph, w_pt.gusts_mph, p_pt.rain_in_hr, p_pt.snow_in_hr


def build_trip_plan(
    req: TripPlanRequest,
    routing_client: RoutingClient | None = None,
    weather_client: WeatherClient | None = None,
) -> dict[str, Any]:
    """Execute routing, checkpoint weather lookup, risk scoring, ranking, and heatmap build."""
    if not (0 <= req.load_lb <= 80_000):
        raise PlanValidationError("Load weight must be between 0 and 80,000 lb.")
    if req.interval_miles not in VALID_INTERVALS:
        raise PlanValidationError("Checkpoint interval must be 10, 25, or 50 miles.")

    try:
        naive_dep = datetime.fromisoformat(req.departure_local)
    except ValueError as exc:
        raise PlanValidationError("Invalid departure date/time format.") from exc

    r_client = routing_client or OsrmRoutingClient()
    w_client = weather_client or OpenMeteoClient()

    origin_tz_name, _ = w_client.get_timezone(req.origin_lat, req.origin_lon)
    origin_tz = ZoneInfo(origin_tz_name)
    if naive_dep.tzinfo is None:
        departure_local_dt = naive_dep.replace(tzinfo=origin_tz)
    else:
        departure_local_dt = naive_dep.astimezone(origin_tz)
    departure_utc = departure_local_dt.astimezone(timezone.utc)

    gross_weight_lb = req.load_lb + TRACTOR_TARE_WEIGHT_LB
    raw_routes, routing_notice = r_client.get_routes(
        origin=(req.origin_lat, req.origin_lon),
        destination=(req.destination_lat, req.destination_lon),
        gross_weight_lb=gross_weight_lb,
        departure_utc=departure_utc,
    )

    # Checkpoints and heatmap points
    route_checkpoints: dict[str, list[Any]] = {}
    all_coords_rounded: dict[tuple[float, float], tuple[float, float]] = {}

    for route in raw_routes:
        cps = build_route_checkpoints(route, req.interval_miles, departure_utc)
        route_checkpoints[route.route_id] = cps
        for cp in cps:
            key = (round(cp.lat, 1), round(cp.lon, 1))
            all_coords_rounded.setdefault(key, (cp.lat, cp.lon))

    heatmap_points = sample_corridor_points(raw_routes)
    for lat, lon in heatmap_points:
        key = (round(lat, 1), round(lon, 1))
        all_coords_rounded.setdefault(key, (lat, lon))

    # Validate forecast horizon before or after fetching (fetch 7 days and check ETA)
    unique_coords = list(all_coords_rounded.values())
    forecasts = w_client.get_hourly_forecasts(unique_coords, forecast_days=7)
    series_by_coord: dict[tuple[float, float], WeatherForecastSeries] = {
        (round(lat, 1), round(lon, 1)): fc
        for (lat, lon), fc in zip(unique_coords, forecasts)
    }

    route_outputs: list[dict[str, Any]] = []
    ranking_inputs: list[RouteMetricsInput] = []

    for route in raw_routes:
        cps = route_checkpoints[route.route_id]
        cp_payloads: list[dict[str, Any]] = []
        cp_levels: list[tuple[float, RiskLevel]] = []

        for cp in cps:
            fc = series_by_coord[(round(cp.lat, 1), round(cp.lon, 1))]
            wind_mph, gusts_mph, rain_in_hr, snow_in_hr = _pick_weather_at_eta(fc, cp.eta_utc)
            risk = classify_checkpoint_weather(
                wind_mph=wind_mph,
                rain_in_hr=rain_in_hr,
                snow_in_hr=snow_in_hr,
                load_lb=req.load_lb,
            )
            cp_levels.append((cp.mile_marker, risk.level))
            eta_local = cp.eta_utc.astimezone(origin_tz)
            cp_payloads.append(
                {
                    "index": cp.index,
                    "mile_marker": cp.mile_marker,
                    "lat": round(cp.lat, 5),
                    "lon": round(cp.lon, 5),
                    "eta_utc": cp.eta_utc.isoformat(),
                    "eta_local": eta_local.strftime("%Y-%m-%d %H:%M"),
                    "wind_mph": round(wind_mph, 1),
                    "gusts_mph": round(gusts_mph, 1),
                    "rain_in_hr": round(rain_in_hr, 2),
                    "snow_in_hr": round(snow_in_hr, 2),
                    "risk_level": int(risk.level),
                    "risk_label": risk.label,
                    "rule": risk.rule,
                }
            )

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
        series_by_coord=series_by_coord,
        departure_utc=departure_utc,
        load_lb=req.load_lb,
    )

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
        "recommendation": {
            "recommended_route_id": ranked.recommended_route_id,
            "all_routes_unsafe": ranked.all_routes_unsafe,
            "reason": ranked.reason,
        },
        "routes": route_outputs,
        "heatmap": heatmap_geojson,
    }
