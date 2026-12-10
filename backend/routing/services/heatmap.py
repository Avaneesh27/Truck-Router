"""Corridor weather heatmap point sampling and 49-hour GeoJSON builder."""
from __future__ import annotations

import math
from datetime import datetime, timedelta
from typing import Any, Callable

from routing.clients.base import RawRoute
from routing.clients.open_meteo import weather_coord_key
from routing.risk import RiskLevel
from routing.services.weather_sources import classify_eta_source

METERS_PER_MILE = 1609.344
MAX_HEATMAP_POINTS = 300
CORRIDOR_OFFSET_MILES = 22.0
SAMPLE_STEP_MILES = 18.0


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

        last = route.spans[-1]
        raw_points.append((last.end_lat, last.end_lon))

    # Spatial deduplication (~0.11 deg ~ 7.5 miles) for smooth continuous corridor coverage
    deduped: list[tuple[float, float]] = []
    seen_cells: set[tuple[int, int]] = set()
    for lat, lon in raw_points:
        cell = (round(lat * 9.0), round(lon * 9.0))
        if cell not in seen_cells:
            seen_cells.add(cell)
            deduped.append((round(lat, 4), round(lon, 4)))

    if len(deduped) > MAX_HEATMAP_POINTS:
        step = (len(deduped) - 1) / (MAX_HEATMAP_POINTS - 1)
        deduped = [deduped[round(i * step)] for i in range(MAX_HEATMAP_POINTS)]

    return deduped


def build_heatmap_geojson(
    points: list[tuple[float, float]],
    departure_utc: datetime,
    now_utc: datetime,
    score_at_coord_hour: Callable[[tuple[float, float], datetime], RiskLevel],
) -> dict[str, Any]:
    """Build a GeoJSON FeatureCollection with h0..h48 risk levels and per-hour source labels."""
    base_hour = departure_utc.replace(minute=0, second=0, microsecond=0)
    hour_sources = [
        classify_eta_source(base_hour + timedelta(hours=h), now_utc).label
        for h in range(49)
    ]

    features: list[dict[str, Any]] = []
    for lat, lon in points:
        coord_key = weather_coord_key(lat, lon)
        props: dict[str, int] = {}
        for h in range(49):
            target_hour = base_hour + timedelta(hours=h)
            level = score_at_coord_hour(coord_key, target_hour)
            props[f"h{h}"] = int(level)

        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [lon, lat]},
                "properties": props,
            }
        )

    return {
        "type": "FeatureCollection",
        "hour_sources": hour_sources,
        "features": features,
    }
