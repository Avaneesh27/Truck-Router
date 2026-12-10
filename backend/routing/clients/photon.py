"""Photon geocoding/autocomplete client (OpenStreetMap data, no API key required)."""
from __future__ import annotations

import httpx

from .base import ExternalAPIError, PlaceSuggestion

USER_AGENT = "WeatherAwareTruckRouter/1.0"
DISALLOWED_PLACE_TYPES = {"country", "state", "region", "continent", "ocean", "sea"}


class PhotonGeocodingClient:
    """Autocomplete place search backed by Komoot Photon."""

    def __init__(self, base_url: str = "https://photon.komoot.io/api/") -> None:
        self.base_url = base_url

    def suggest(self, query: str, limit: int = 5) -> list[PlaceSuggestion]:
        cleaned = query.strip()
        if len(cleaned) < 2:
            return []

        try:
            resp = httpx.get(
                self.base_url,
                params={"q": cleaned, "limit": limit, "lang": "en"},
                headers={"User-Agent": USER_AGENT},
                timeout=8.0,
            )
            resp.raise_for_status()
            payload = resp.json()
        except httpx.HTTPError as exc:
            raise ExternalAPIError("Photon", f"Geocoding request failed: {exc}") from exc
        except ValueError as exc:
            raise ExternalAPIError("Photon", "Invalid JSON from geocoding service") from exc

        features = payload.get("features") or []
        suggestions: list[PlaceSuggestion] = []
        seen_labels: set[str] = set()

        for feat in features:
            geom = feat.get("geometry") or {}
            coords = geom.get("coordinates") or []
            props = feat.get("properties") or {}
            if len(coords) < 2:
                continue

            place_type = str(props.get("type") or props.get("osm_value") or "").lower()
            if place_type in DISALLOWED_PLACE_TYPES:
                continue

            lon, lat = float(coords[0]), float(coords[1])
            parts = [
                props.get("name"),
                props.get("city") if props.get("city") != props.get("name") else None,
                props.get("state"),
                props.get("country"),
            ]
            label = ", ".join(str(p) for p in parts if p)
            if not label or label in seen_labels:
                continue
            seen_labels.add(label)

            suggestions.append(
                PlaceSuggestion(
                    label=label,
                    lat=lat,
                    lon=lon,
                    country_code=str(props.get("countrycode") or ""),
                    place_type=place_type,
                )
            )

        return suggestions
