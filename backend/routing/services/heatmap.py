"""Corridor weather heatmap point sampling and 49-hour GeoJSON builder."""
from __future__ import annotations

import math
from datetime import datetime, timedelta
from typing import Any

from routing.clients.base import HourlyWeatherPoint, RawRoute, WeatherForecastSeries
from routing.risk import RiskLevel, classify_checkpoint_weather

METERS_PER_MILE = 1609.344
MAX_HEATMAP_POINTS = 300
CORRIDOR_OFFSET_MILES = 25.0
SAMPLE_STEP_MILES = 35.0


def sample_corridor_points(routes: list[RawRoute]) -> list[tuple[float, float]]:
    """Sample points along all routes and ~25 miles to each side, deduplicated and capped at 300."""
    raw_points: list[tuple[float, float]] = []

    for route in routes:
        if not route.spans:
            continue
        next_sample_m = 0.0
        cum_m = 0.0
        for span in route.spans:
            if cum_m >= next_sample_m:
                lat, lon = span.start_lat, span.start_lon
                raw_points.append((lat, lon))

                # Perpendicular ~25 miles left and right
                dlat = span.end_lat - span.start_lat
                dlon = span.end_lon - span.start_lon
                cos_lat = max(0.2, math.cos(math.radians(lat)))
                norm = math.hypot(dlat, dlon * cos_lat)
                if norm > 1e-9:
                    perp_lat = (-dlon * cos_lat / norm) * (CORRIDOR_OFFSET_MILES / 69.0)
                    perp_lon = (dlat / norm) * (CORRIDOR_OFFSET_MILES / (69.0 * cos_lat))
                    raw_points.append((lat + perp_lat, lon + perp_lon))
                    raw_points.append((lat - perp_lat, lon - perp_lon))

                next_sample_m += SAMPLE_STEP_MILES * METERS_PER_MILE
            cum_m += span.distance_meters

        # Always include destination neighborhood
        last = route.spans[-1]
        raw_points.append((last.end_lat, last.end_lon))

    # Spatial deduplication (~0.15 deg ~ 10 miles)
    deduped: list[tuple[float, float]] = []
    seen_cells: set[tuple[int, int]] = set()
    for lat, lon in raw_points:
        cell = (round(lat * 6.5), round(lon * 6.5))
        if cell not in seen_cells:
            seen_cells.add(cell)
            deduped.append((round(lat, 4), round(lon, 4)))

    if len(deduped) > MAX_HEATMAP_POINTS:
        step = (len(deduped) - 1) / (MAX_HEATMAP_POINTS - 1)
        deduped = [deduped[round(i * step)] for i in range(MAX_HEATMAP_POINTS)]

    return deduped


def build_heatmap_geojson(
    points: list[tuple[float, float]],
    series_by_coord: dict[tuple[float, float], WeatherForecastSeries],
    departure_utc: datetime,
    load_lb: float,
) -> dict[str, Any]:
    """Build a GeoJSON FeatureCollection with h0..h48 risk levels on each point."""
    base_hour = departure_utc.replace(minute=0, second=0, microsecond=0)
    features: list[dict[str, Any]] = []

    for lat, lon in points:
        series = series_by_coord.get((round(lat, 1), round(lon, 1)))
        if series is None:
            continue
        by_time: dict[datetime, HourlyWeatherPoint] = {
            pt.time_utc: pt for pt in series.hourly
        }

        props: dict[str, int] = {}
        for h in range(49):
            wind_t = base_hour + timedelta(hours=h)
            precip_t = wind_t + timedelta(hours=1)
            w_pt = by_time.get(wind_t)
            p_pt = by_time.get(precip_t) or w_pt
            if w_pt is None or p_pt is None:
                continue
            if (
                w_pt.wind_mph is None
                or p_pt.rain_in_hr is None
                or p_pt.snow_in_hr is None
            ):
                continue
            risk = classify_checkpoint_weather(
                wind_mph=w_pt.wind_mph,
                rain_in_hr=p_pt.rain_in_hr,
                snow_in_hr=p_pt.snow_in_hr,
                load_lb=load_lb,
            )
            props[f"h{h}"] = int(risk.level)

        if len(props) == 49:
            features.append(
                {
                    "type": "Feature",
                    "geometry": {"type": "Point", "coordinates": [lon, lat]},
                    "properties": props,
                }
            )

    return {"type": "FeatureCollection", "features": features}
