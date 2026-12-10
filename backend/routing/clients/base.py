"""Typed interfaces and data structures for geocoding, routing, and weather clients."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Protocol


class ExternalAPIError(Exception):
    """Raised when an upstream API fails or returns an invalid response."""

    def __init__(self, service: str, message: str, status_code: int = 502) -> None:
        super().__init__(f"{service}: {message}")
        self.service = service
        self.message = message
        self.status_code = status_code


@dataclass(frozen=True)
class PlaceSuggestion:
    label: str
    lat: float
    lon: float
    country_code: str = ""
    place_type: str = ""


@dataclass(frozen=True)
class RouteSpan:
    start_lat: float
    start_lon: float
    end_lat: float
    end_lon: float
    distance_meters: float
    duration_seconds: float


@dataclass(frozen=True)
class RawRoute:
    route_id: str
    name: str
    distance_meters: float
    duration_seconds: float
    coordinates: list[tuple[float, float]]  # (lat, lon)
    spans: list[RouteSpan]


@dataclass(frozen=True)
class HourlyWeatherPoint:
    time_utc: datetime
    wind_mph: float | None
    gusts_mph: float | None
    rain_in_hr: float | None
    snow_in_hr: float | None


@dataclass(frozen=True)
class WeatherForecastSeries:
    lat: float
    lon: float
    hourly: list[HourlyWeatherPoint]


class GeocodingClient(Protocol):
    def suggest(self, query: str, limit: int = 5) -> list[PlaceSuggestion]: ...


class RoutingClient(Protocol):
    def get_routes(
        self,
        origin: tuple[float, float],
        destination: tuple[float, float],
        gross_weight_lb: float,
        departure_utc: datetime,
    ) -> tuple[list[RawRoute], str | None]: ...


class WeatherClient(Protocol):
    def get_timezone(self, lat: float, lon: float) -> tuple[str, int]: ...

    def get_hourly_forecasts(
        self,
        coords: list[tuple[float, float]],
        forecast_days: int = 16,
        past_days: int = 0,
    ) -> list[WeatherForecastSeries]: ...

    def get_archive_forecasts(
        self,
        coords: list[tuple[float, float]],
        start_date: date,
        end_date: date,
    ) -> list[WeatherForecastSeries]: ...
