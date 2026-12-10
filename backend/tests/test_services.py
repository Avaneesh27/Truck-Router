"""Unit tests for checkpoint ETA interpolation, heatmap capping, and plan validation."""
from datetime import datetime, timedelta, timezone

import pytest
from rest_framework.test import APIClient

from routing.clients.base import (
    HourlyWeatherPoint,
    RawRoute,
    RouteSpan,
    WeatherForecastSeries,
)
from routing.services import PlanValidationError, TripPlanRequest, build_route_checkpoints, build_trip_plan
from routing.services.checkpoints import METERS_PER_MILE


class TestCheckpointETAInterpolation:
    def test_eta_uses_span_durations_not_average_speed(self) -> None:
        # Span 1: 20 miles in 1 hour (20 mph slow urban/mountain)
        # Span 2: 40 miles in 0.5 hour (80 mph highway)
        # Total: 60 miles in 1.5 hours. Average speed would put 25 mi at 37.5m,
        # but span-duration puts 20 mi at 60m and 25 mi at 60m + (5/40)*30m = 63.75m!
        spans = [
            RouteSpan(40.0, -90.0, 40.0, -89.5, 20.0 * METERS_PER_MILE, 3600.0),
            RouteSpan(40.0, -89.5, 40.0, -88.5, 40.0 * METERS_PER_MILE, 1800.0),
        ]
        route = RawRoute(
            route_id="r1",
            name="Test Route",
            distance_meters=60.0 * METERS_PER_MILE,
            duration_seconds=5400.0,
            coordinates=[(40.0, -90.0), (40.0, -89.5), (40.0, -88.5)],
            spans=spans,
        )
        dep = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)
        cps = build_route_checkpoints(route, interval_miles=25, departure_utc=dep)

        assert [cp.mile_marker for cp in cps] == [0.0, 25.0, 50.0, 60.0]
        assert cps[0].eta_utc == dep
        assert cps[1].eta_utc == dep + timedelta(seconds=3600.0 + 225.0)
        assert cps[2].eta_utc == dep + timedelta(seconds=3600.0 + 1350.0)
        assert cps[3].eta_utc == dep + timedelta(seconds=5400.0)
        # Lat/lon interpolated along span 2
        assert cps[1].lon == pytest.approx(-89.5 + (5.0 / 40.0) * 1.0)


class _StubRoutingClient:
    def __init__(self, route: RawRoute) -> None:
        self.route = route

    def get_routes(self, origin, destination, gross_weight_lb, departure_utc):
        return [self.route], None


class _StubWeatherClient:
    def __init__(self, hours: int = 52) -> None:
        self.hours = hours

    def get_timezone(self, lat: float, lon: float) -> tuple[str, int]:
        return ("America/Chicago", -21600)

    def get_hourly_forecasts(self, coords, forecast_days: int = 7):
        base = datetime(2026, 12, 10, 14, 0, tzinfo=timezone.utc)
        out = []
        for lat, lon in coords:
            pts = [
                HourlyWeatherPoint(
                    time_utc=base + timedelta(hours=h),
                    wind_mph=15.0,
                    gusts_mph=22.0,
                    rain_in_hr=0.0,
                    snow_in_hr=0.0,
                )
                for h in range(self.hours)
            ]
            out.append(WeatherForecastSeries(lat=lat, lon=lon, hourly=pts))
        return out


class TestPlanServiceAndEndpoints:
    def test_trip_beyond_forecast_range_is_rejected(self) -> None:
        # 200-hour trip exceeds 52-hour stub forecast
        span = RouteSpan(41.88, -87.63, 39.74, -104.99, 100.0 * METERS_PER_MILE, 200 * 3600.0)
        route = RawRoute("r1", "Long Route", span.distance_meters, span.duration_seconds, [(41.88, -87.63), (39.74, -104.99)], [span])
        req = TripPlanRequest(
            origin_lat=41.88,
            origin_lon=-87.63,
            origin_label="Chicago, IL",
            destination_lat=39.74,
            destination_lon=-104.99,
            destination_label="Denver, CO",
            departure_local="2026-12-10T08:00",
            load_lb=20_000,
            interval_miles=50,
        )
        with pytest.raises(PlanValidationError, match="forecast range"):
            build_trip_plan(req, routing_client=_StubRoutingClient(route), weather_client=_StubWeatherClient(hours=52))

    def test_plan_returns_49h_heatmap_and_recommendation(self) -> None:
        span = RouteSpan(41.88, -87.63, 41.50, -88.00, 50.0 * METERS_PER_MILE, 3600.0)
        route = RawRoute("r1", "Route 1", span.distance_meters, span.duration_seconds, [(41.88, -87.63), (41.50, -88.00)], [span])
        req = TripPlanRequest(
            origin_lat=41.88,
            origin_lon=-87.63,
            origin_label="Chicago, IL",
            destination_lat=41.50,
            destination_lon=-88.00,
            destination_label="Joliet, IL",
            departure_local="2026-12-10T08:00",
            load_lb=20_000,
            interval_miles=25,
        )
        res = build_trip_plan(req, routing_client=_StubRoutingClient(route), weather_client=_StubWeatherClient(hours=52))
        assert res["recommendation"]["recommended_route_id"] == "r1"
        assert len(res["routes"]) == 1
        assert len(res["routes"][0]["checkpoints"]) == 3
        assert len(res["heatmap"]["features"]) >= 1
        assert len(res["heatmap"]["features"][0]["properties"]) == 49

    def test_health_and_validation_endpoints(self) -> None:
        client = APIClient()
        resp = client.get("/api/health")
        assert resp.status_code == 200
        assert resp.json() == {"status": "ok"}

        bad_plan = client.post("/api/plan", {"load_lb": 99999}, format="json")
        assert bad_plan.status_code == 400
