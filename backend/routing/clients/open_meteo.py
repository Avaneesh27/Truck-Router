"""Open-Meteo hourly forecast client with batching, 30-min caching, and rate-limit retries."""
from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any

import httpx
from django.conf import settings
from django.core.cache import cache

from .base import ExternalAPIError, HourlyWeatherPoint, WeatherForecastSeries

CACHE_TTL_SECONDS = 30 * 60
BATCH_SIZE = 50
USER_AGENT = "WeatherAwareTruckRouter/1.0"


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

    def _get_with_retry(self, client: httpx.Client, params: dict[str, Any]) -> Any:
        delays = (0.5, 1.5, 3.0)
        last_exc: Exception | None = None
        for attempt in range(len(delays) + 1):
            try:
                resp = client.get(
                    self.base_url,
                    params=params,
                    headers={"User-Agent": USER_AGENT},
                    timeout=15.0,
                )
                if resp.status_code in (429, 502, 503, 504) and attempt < len(delays):
                    retry_after = resp.headers.get("Retry-After")
                    wait_s = delays[attempt]
                    if retry_after and retry_after.isdigit():
                        wait_s = min(5.0, max(wait_s, float(retry_after)))
                    time.sleep(wait_s)
                    continue
                if resp.status_code == 429:
                    raise ExternalAPIError(
                        "Open-Meteo",
                        "Open-Meteo rate limit reached (429 Too Many Requests). Please wait a few seconds and try again.",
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
        key = f"om:tz:{lat:.2f}:{lon:.2f}"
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
        cache.set(key, result, CACHE_TTL_SECONDS)
        return result

    def get_hourly_forecasts(
        self,
        coords: list[tuple[float, float]],
        forecast_days: int = 7,
    ) -> list[WeatherForecastSeries]:
        if not coords:
            return []

        results: dict[int, WeatherForecastSeries] = {}
        uncached_indices: list[int] = []

        for idx, (lat, lon) in enumerate(coords):
            key = f"om:fc:{forecast_days}:{lat:.2f}:{lon:.2f}"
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
                            "hourly": "wind_speed_10m,wind_gusts_10m,rain,showers,snowfall",
                            "wind_speed_unit": "mph",
                            "precipitation_unit": "inch",
                            "timezone": "UTC",
                            "forecast_days": forecast_days,
                        },
                    )
                    items = payload if isinstance(payload, list) else [payload]
                    if len(items) != len(batch_indices):
                        raise ExternalAPIError(
                            "Open-Meteo",
                            f"Expected {len(batch_indices)} forecast series, got {len(items)}",
                        )

                    for idx, item in zip(batch_indices, items):
                        lat, lon = coords[idx]
                        hourly_data = item.get("hourly") or {}
                        times = hourly_data.get("time") or []
                        winds = hourly_data.get("wind_speed_10m") or []
                        gusts = hourly_data.get("wind_gusts_10m") or []
                        rains = hourly_data.get("rain") or []
                        showers = hourly_data.get("showers") or []
                        snows = hourly_data.get("snowfall") or []

                        points: list[HourlyWeatherPoint] = []
                        for t_str, w, g, r, sh, sn in zip(times, winds, gusts, rains, showers, snows):
                            w_val = _float_or_none(w)
                            g_val = _float_or_none(g)
                            r_val = _float_or_none(r)
                            sh_val = _float_or_none(sh)
                            sn_val = _float_or_none(sn)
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

                        series = WeatherForecastSeries(lat=lat, lon=lon, hourly=points)
                        results[idx] = series
                        key = f"om:fc:{forecast_days}:{lat:.2f}:{lon:.2f}"
                        cache.set(key, series, CACHE_TTL_SECONDS)

        return [results[i] for i in range(len(coords))]
