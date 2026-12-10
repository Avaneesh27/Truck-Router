"""Checkpoint placement and span-duration ETA interpolation."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from routing.clients.base import RawRoute

METERS_PER_MILE = 1609.344


@dataclass(frozen=True)
class RouteCheckpointPosition:
    index: int
    mile_marker: float
    lat: float
    lon: float
    eta_utc: datetime


def build_route_checkpoints(
    route: RawRoute,
    interval_miles: int,
    departure_utc: datetime,
) -> list[RouteCheckpointPosition]:
    """Place checkpoints at origin, every interval_miles, and destination using span durations."""
    if interval_miles <= 0:
        raise ValueError("interval_miles must be positive")
    if not route.spans:
        if not route.coordinates:
            return []
        lat, lon = route.coordinates[0]
        return [
            RouteCheckpointPosition(
                index=0,
                mile_marker=0.0,
                lat=lat,
                lon=lon,
                eta_utc=departure_utc,
            )
        ]

    total_miles = route.distance_meters / METERS_PER_MILE
    targets_miles: list[float] = [0.0]
    m = float(interval_miles)
    while m < total_miles - 0.05:
        targets_miles.append(m)
        m += interval_miles
    if total_miles > 0.05:
        targets_miles.append(round(total_miles, 2))

    checkpoints: list[RouteCheckpointPosition] = []
    span_idx = 0
    cum_dist_m = 0.0
    cum_dur_s = 0.0
    num_spans = len(route.spans)

    for idx, target_mi in enumerate(targets_miles):
        target_m = target_mi * METERS_PER_MILE
        if target_m <= 0.0:
            first = route.spans[0]
            checkpoints.append(
                RouteCheckpointPosition(
                    index=idx,
                    mile_marker=0.0,
                    lat=first.start_lat,
                    lon=first.start_lon,
                    eta_utc=departure_utc,
                )
            )
            continue

        while span_idx < num_spans - 1 and cum_dist_m + route.spans[span_idx].distance_meters < target_m:
            span = route.spans[span_idx]
            cum_dist_m += span.distance_meters
            cum_dur_s += span.duration_seconds
            span_idx += 1

        span = route.spans[span_idx]
        if span.distance_meters > 0:
            frac = max(0.0, min(1.0, (target_m - cum_dist_m) / span.distance_meters))
        else:
            frac = 1.0

        lat = span.start_lat + frac * (span.end_lat - span.start_lat)
        lon = span.start_lon + frac * (span.end_lon - span.start_lon)
        eta_s = cum_dur_s + frac * span.duration_seconds
        checkpoints.append(
            RouteCheckpointPosition(
                index=idx,
                mile_marker=round(target_mi, 1),
                lat=lat,
                lon=lon,
                eta_utc=departure_utc + timedelta(seconds=eta_s),
            )
        )

    return checkpoints
