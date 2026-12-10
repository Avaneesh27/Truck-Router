"""Open-Meteo hourly forecast client with batching, 30-min caching, and rate-limit retries."""
from __future__ import annotations

import time
from datetime import date, datetime, timezone
from typing import Any

import httpx
from django.conf import settings
from django.core.cache import cache

from .base import ExternalAPIError, HourlyWeatherPoint, WeatherForecastSeries

CACHE_TTL_SECONDS = 30 * 60
ARCHIVE_CACHE_TTL_SECONDS = 24 * 60 * 60
ARCHIVE_BASE_URL = "https://archive-api.open-meteo.com/v1/archive"
BATCH_SIZE = 100
USER_AGENT = "WeatherAwareTruckRouter/1.0"


def weather_coord_key(lat: float, lon: float) -> tuple[float, float]:
    """Snap coordinates to a ~0.25 deg (~17 mi) grid matching forecast/ERA5 resolution."""
    return (round(lat * 4.0) / 4.0, round(lon * 4.0) / 4.0)


def _parse_utc_hour(ts: str) -> datetime:
    dt = datetime.fromisoformat(ts)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _float_or_none(val: Any) -> float | None:
    if val is None:
        return None
    return float(val)


class OpenMeteoClient:
    """Fetches hourly wind, gusts, rain, showers, and snowfall from Open-Meteo."""

    def __init__(self, base_url: str | None = None) -> None:
        self.base_url = (base_url or settings.OPEN_METEO_BASE_URL).rstrip("/")

    def _get_with_retry(
        self,
        client: httpx.Client,
        params: dict[str, Any],
        url: str | None = None,
    ) -> Any:
        delays = (1.0, 2.5, 5.0)
        last_exc: Exception | None = None
        target_url = url or self.base_url
        for attempt in range(len(delays) + 1):
            try:
                resp = client.get(
                    target_url,
                    params=params,
                    headers={"User-Agent": USER_AGENT},
                    timeout=18.0,
                )
                if resp.status_code in (429, 502, 503, 504):
                    retry_after = resp.headers.get("Retry-After")
                    retry_sec = float(retry_after) if (retry_after and retry_after.isdigit()) else 0.0
                    if resp.status_code == 429 and retry_sec > 30:
                        reason = ""
                        try:
                            reason = str(resp.json().get("reason") or "")
                        except ValueError:
                            pass
                        mins = max(1, round(retry_sec / 60))
                        msg = reason or f"Open-Meteo rate limit reached (429). Try again in ~{mins} min."
                        raise ExternalAPIError("Open-Meteo", msg, status_code=429)
                    if attempt < len(delays):
                        wait_s = min(5.0, max(delays[attempt], retry_sec))
                        time.sleep(wait_s)
                        continue
                if resp.status_code == 429:
                    raise ExternalAPIError(
                        "Open-Meteo",
                        "Open-Meteo rate limit reached (429 Too Many Requests). Please wait a moment and try again.",
                        status_code=429,
                    )
                resp.raise_for_status()
                return resp.json()
            except httpx.HTTPError as exc:
                last_exc = exc
                if attempt < len(delays):
                    time.sleep(delays[attempt])
                    continue
                raise ExternalAPIError("Open-Meteo", f"Weather request failed: {exc}") from exc
            except ValueError as exc:
                raise ExternalAPIError("Open-Meteo", "Invalid JSON from weather service") from exc
        raise ExternalAPIError("Open-Meteo", f"Weather request failed: {last_exc}")

    def get_timezone(self, lat: float, lon: float) -> tuple[str, int]:
        key = f"om:tz:{lat:.1f}:{lon:.1f}"
        cached = cache.get(key)
        if cached is not None:
            return cached

        with httpx.Client() as client:
            payload = self._get_with_retry(
                client,
                {
                    "latitude": f"{lat:.4f}",
                    "longitude": f"{lon:.4f}",
                    "current": "wind_speed_10m",
                    "timezone": "auto",
                },
            )
        item = payload[0] if isinstance(payload, list) else payload
        tz_name = str(item.get("timezone") or "UTC")
        offset_sec = int(item.get("utc_offset_seconds") or 0)
        result = (tz_name, offset_sec)
        cache.set(key, result, 24 * 60 * 60)
        return result

    def _parse_series(self, lat: float, lon: float, item: dict[str, Any]) -> WeatherForecastSeries:
        hourly_data = item.get("hourly") or {}
        times = hourly_data.get("time") or []
        winds = hourly_data.get("wind_speed_10m") or []
        gusts = hourly_data.get("wind_gusts_10m") or []
        rains = hourly_data.get("rain") or []
        showers = hourly_data.get("showers")
        snows = hourly_data.get("snowfall") or []

        points: list[HourlyWeatherPoint] = []
        for idx, t_str in enumerate(times):
            w_val = _float_or_none(winds[idx] if idx < len(winds) else None)
            g_val = _float_or_none(gusts[idx] if idx < len(gusts) else None)
            r_val = _float_or_none(rains[idx] if idx < len(rains) else None)
            sh_val = _float_or_none(showers[idx] if (showers is not None and idx < len(showers)) else 0.0)
            sn_val = _float_or_none(snows[idx] if idx < len(snows) else None)
            rain_total = (
                (r_val + sh_val) if (r_val is not None and sh_val is not None) else None
            )
            points.append(
                HourlyWeatherPoint(
                    time_utc=_parse_utc_hour(t_str),
                    wind_mph=w_val,
                    gusts_mph=g_val,
                    rain_in_hr=rain_total,
                    snow_in_hr=sn_val,
                )
            )

        return WeatherForecastSeries(lat=lat, lon=lon, hourly=points)

    def get_hourly_forecasts(
        self,
        coords: list[tuple[float, float]],
        forecast_days: int = 16,
        past_days: int = 0,
    ) -> list[WeatherForecastSeries]:
        if not coords:
            return []

        results: dict[int, WeatherForecastSeries] = {}
        uncached_indices: list[int] = []

        for idx, (lat, lon) in enumerate(coords):
            klat, klon = weather_coord_key(lat, lon)
            key = f"om:fc:{forecast_days}:{past_days}:{klat:.1f}:{klon:.1f}"
            cached = cache.get(key)
            if cached is not None:
                results[idx] = cached
            else:
                uncached_indices.append(idx)

        if uncached_indices:
            with httpx.Client() as client:
                for start in range(0, len(uncached_indices), BATCH_SIZE):
                    batch_indices = uncached_indices[start : start + BATCH_SIZE]
                    lats = ",".join(f"{coords[i][0]:.4f}" for i in batch_indices)
                    lons = ",".join(f"{coords[i][1]:.4f}" for i in batch_indices)
                    params: dict[str, Any] = {
                        "latitude": lats,
                        "longitude": lons,
                        "hourly": "wind_speed_10m,wind_gusts_10m,rain,showers,snowfall",
                        "wind_speed_unit": "mph",
                        "precipitation_unit": "inch",
                        "timezone": "UTC",
                        "forecast_days": forecast_days,
                    }
                    if past_days > 0:
                        params["past_days"] = past_days
                    payload = self._get_with_retry(client, params)
                    items = payload if isinstance(payload, list) else [payload]
                    if len(items) != len(batch_indices):
                        raise ExternalAPIError(
                            "Open-Meteo",
                            f"Expected {len(batch_indices)} forecast series, got {len(items)}",
                        )

                    for idx, item in zip(batch_indices, items):
                        lat, lon = coords[idx]
                        series = self._parse_series(lat, lon, item)
                        results[idx] = series
                        key = f"om:fc:{forecast_days}:{past_days}:{weather_coord_key(lat, lon)[0]:.1f}:{weather_coord_key(lat, lon)[1]:.1f}"
                        cache.set(key, series, CACHE_TTL_SECONDS)

        return [results[i] for i in range(len(coords))]

    def get_archive_forecasts(
        self,
        coords: list[tuple[float, float]],
        start_date: date,
        end_date: date,
    ) -> list[WeatherForecastSeries]:
        if not coords:
            return []

        s_str = start_date.isoformat()
        e_str = end_date.isoformat()
        results: dict[int, WeatherForecastSeries] = {}
        uncached_indices: list[int] = []

        for idx, (lat, lon) in enumerate(coords):
            klat, klon = weather_coord_key(lat, lon)
            key = f"om:arch:{s_str}:{e_str}:{klat:.1f}:{klon:.1f}"
            cached = cache.get(key)
            if cached is not None:
                results[idx] = cached
            else:
                uncached_indices.append(idx)

        if uncached_indices:
            with httpx.Client() as client:
                for start in range(0, len(uncached_indices), BATCH_SIZE):
                    batch_indices = uncached_indices[start : start + BATCH_SIZE]
                    lats = ",".join(f"{coords[i][0]:.4f}" for i in batch_indices)
                    lons = ",".join(f"{coords[i][1]:.4f}" for i in batch_indices)
                    payload = self._get_with_retry(
                        client,
                        {
                            "latitude": lats,
                            "longitude": lons,
                            "start_date": s_str,
                            "end_date": e_str,
                            "hourly": "wind_speed_10m,wind_gusts_10m,rain,snowfall",
                            "wind_speed_unit": "mph",
                            "precipitation_unit": "inch",
                            "timezone": "UTC",
                        },
                        url=ARCHIVE_BASE_URL,
                    )
                    items = payload if isinstance(payload, list) else [payload]
                    if len(items) != len(batch_indices):
                        raise ExternalAPIError(
                            "Open-Meteo",
                            f"Expected {len(batch_indices)} archive series, got {len(items)}",
                        )

                    for idx, item in zip(batch_indices, items):
                        lat, lon = coords[idx]
                        series = self._parse_series(lat, lon, item)
                        results[idx] = series
                        klat, klon = weather_coord_key(lat, lon)
                        key = f"om:arch:{s_str}:{e_str}:{klat:.1f}:{klon:.1f}"
                        cache.set(key, series, ARCHIVE_CACHE_TTL_SECONDS)

        return [results[i] for i in range(len(coords))]
