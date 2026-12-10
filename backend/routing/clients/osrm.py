"""OSRM routing client implementing RoutingClient with via-point fallback for 3 routes."""
from __future__ import annotations

import math
from datetime import datetime
from typing import Any

import httpx

from .base import ExternalAPIError, RawRoute, RouteSpan

USER_AGENT = "WeatherAwareTruckRouter/1.0"
EARTH_RADIUS_MILES = 3958.8


def _haversine_miles(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _sample_points(coords: list[tuple[float, float]], count: int = 20) -> list[tuple[float, float]]:
    if len(coords) <= count:
        return coords
    step = (len(coords) - 1) / (count - 1)
    return [coords[round(i * step)] for i in range(count)]


def _is_near_duplicate(
    candidate: RawRoute,
    existing: list[RawRoute],
    overlap_threshold: float = 0.70,
) -> bool:
    cand_pts = _sample_points(candidate.coordinates, 25)
    for other in existing:
        other_pts = _sample_points(other.coordinates, 40)
        close_count = 0
        for clat, clon in cand_pts:
            if any(_haversine_miles(clat, clon, olat, olon) < 3.0 for olat, olon in other_pts):
                close_count += 1
        if close_count / max(1, len(cand_pts)) >= overlap_threshold:
            return True
    return False


def _offset_midpoint(
    origin: tuple[float, float],
    destination: tuple[float, float],
    fraction: float,
) -> tuple[float, float]:
    """Return a point offset perpendicular to the origin-destination chord."""
    mid_lat = (origin[0] + destination[0]) / 2.0
    mid_lon = (origin[1] + destination[1]) / 2.0
    cos_lat = max(0.2, math.cos(math.radians(mid_lat)))
    dlat = destination[0] - origin[0]
    dlon = (destination[1] - origin[1]) * cos_lat
    # Perpendicular vector (-dlon, dlat)
    via_lat = mid_lat + (-dlon) * fraction
    via_lon = mid_lon + (dlat * fraction) / cos_lat
    via_lat = max(-85.0, min(85.0, via_lat))
    via_lon = max(-180.0, min(180.0, via_lon))
    return (via_lat, via_lon)


class OsrmRoutingClient:
    """Routing client backed by the public OSRM driving endpoint."""

    def __init__(self, base_url: str = "https://router.project-osrm.org/route/v1/driving") -> None:
        self.base_url = base_url.rstrip("/")

    def _request_osrm(
        self,
        client: httpx.Client,
        waypoints: list[tuple[float, float]],
        alternatives: int | bool,
    ) -> list[dict[str, Any]]:
        coord_str = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in waypoints)
        url = f"{self.base_url}/{coord_str}"
        params = {
            "alternatives": str(alternatives).lower() if isinstance(alternatives, bool) else str(alternatives),
            "overview": "full",
            "geometries": "geojson",
            "annotations": "duration,distance",
        }
        try:
            resp = client.get(url, params=params, headers={"User-Agent": USER_AGENT}, timeout=15.0)
            resp.raise_for_status()
            data = resp.json()
        except httpx.HTTPError as exc:
            raise ExternalAPIError("OSRM", f"Routing request failed: {exc}") from exc
        except ValueError as exc:
            raise ExternalAPIError("OSRM", "Invalid JSON from routing service") from exc

        if data.get("code") != "Ok":
            msg = data.get("message") or data.get("code") or "Unknown routing error"
            raise ExternalAPIError("OSRM", str(msg), status_code=400)

        return list(data.get("routes") or [])

    def _parse_route(self, raw: dict[str, Any], route_id: str, name: str) -> RawRoute:
        geom = raw.get("geometry") or {}
        raw_coords = geom.get("coordinates") or []
        coords: list[tuple[float, float]] = [(float(lat), float(lon)) for lon, lat in raw_coords]

        spans: list[RouteSpan] = []
        coord_idx = 0
        for leg in raw.get("legs") or []:
            ann = leg.get("annotation") or {}
            dists = ann.get("distance") or []
            durs = ann.get("duration") or []
            for d_m, dur_s in zip(dists, durs):
                if coord_idx + 1 >= len(coords):
                    break
                s_lat, s_lon = coords[coord_idx]
                e_lat, e_lon = coords[coord_idx + 1]
                spans.append(
                    RouteSpan(
                        start_lat=s_lat,
                        start_lon=s_lon,
                        end_lat=e_lat,
                        end_lon=e_lon,
                        distance_meters=float(d_m),
                        duration_seconds=float(dur_s),
                    )
                )
                coord_idx += 1

        # Build a readable highway/corridor label from leg summaries if available
        summaries = [str(leg.get("summary") or "").strip() for leg in (raw.get("legs") or [])]
        summary_label = " / ".join(s for s in summaries if s)
        display_name = f"{name} ({summary_label})" if summary_label else name

        return RawRoute(
            route_id=route_id,
            name=display_name,
            distance_meters=float(raw["distance"]),
            duration_seconds=float(raw["duration"]),
            coordinates=coords,
            spans=spans,
        )

    def get_routes(
        self,
        origin: tuple[float, float],
        destination: tuple[float, float],
        gross_weight_lb: float,
        departure_utc: datetime,
    ) -> tuple[list[RawRoute], str | None]:
        del gross_weight_lb, departure_utc  # OSRM public driving profile does not accept weight/time

        with httpx.Client() as client:
            primary_raw = self._request_osrm(client, [origin, destination], alternatives=3)
            if not primary_raw:
                raise ExternalAPIError("OSRM", "No routes found between origin and destination", 404)

            fastest_duration = min(float(r["duration"]) for r in primary_raw)
            fastest_distance = min(float(r["distance"]) for r in primary_raw)
            max_duration = fastest_duration * 1.4
            max_distance = fastest_distance * 1.25

            accepted: list[RawRoute] = []
            for raw in primary_raw:
                if float(raw["duration"]) > max_duration:
                    continue
                parsed = self._parse_route(raw, f"route-{len(accepted) + 1}", f"Route {len(accepted) + 1}")
                if not _is_near_duplicate(parsed, accepted, overlap_threshold=0.80):
                    accepted.append(parsed)
                if len(accepted) == 3:
                    break

            if len(accepted) < 3:
                for frac in (0.08, -0.08):
                    if len(accepted) >= 3:
                        break
                    via = _offset_midpoint(origin, destination, frac)
                    try:
                        via_raw = self._request_osrm(client, [origin, via, destination], alternatives=False)
                    except ExternalAPIError:
                        continue
                    for raw in via_raw:
                        if float(raw["duration"]) > max_duration or float(raw["distance"]) > max_distance:
                            continue
                        parsed = self._parse_route(
                            raw,
                            f"route-{len(accepted) + 1}",
                            f"Route {len(accepted) + 1}",
                        )
                        if not _is_near_duplicate(parsed, accepted, overlap_threshold=0.65):
                            accepted.append(parsed)
                            break

        notice: str | None = None
        if len(accepted) < 3:
            notice = (
                f"Showing {len(accepted)} sensible route(s) within 1.4x travel time and 1.25x distance; "
                "additional alternatives were duplicates or excessive detours."
            )

        return accepted, notice
