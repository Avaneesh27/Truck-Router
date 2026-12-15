"""Unit tests for checkpoint ETA interpolation, any-date weather sources, and endpoints."""
from datetime import date, datetime, timedelta, timezone

import pytest
from rest_framework.test import APIClient

from routing.clients.base import (
    HourlyWeatherPoint,
    RawRoute,
    RouteSpan,
    WeatherForecastSeries,
)
from routing.services import TripPlanRequest, build_route_checkpoints, build_trip_plan
from routing.services.checkpoints import METERS_PER_MILE
from routing.services.weather_sources import LABEL_FORECAST, LABEL_RECORDED, LABEL_TYPICAL


class TestCheckpointETAInterpolation:
    def test_eta_uses_span_durations_not_average_speed(self) -> None:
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
        assert cps[1].lon == pytest.approx(-89.5 + (5.0 / 40.0) * 1.0)


class _StubRoutingClient:
    def __init__(self, route: RawRoute) -> None:
        self.route = route

    def get_routes(self, origin, destination, gross_weight_lb, departure_utc):
        return [self.route], None


class _StubWeatherClient:
    def __init__(self, base_utc: datetime, hours: int = 72) -> None:
        self.base_utc = base_utc
        self.hours = hours

    def get_timezone(self, lat: float, lon: float) -> tuple[str, int]:
        return ("America/Chicago", -21600)

    def get_hourly_forecasts(self, coords, forecast_days: int = 16, past_days: int = 0):
        out = []
        for lat, lon in coords:
            pts = [
                HourlyWeatherPoint(
                    time_utc=self.base_utc + timedelta(hours=h),
                    wind_mph=15.0,
                    gusts_mph=22.0,
                    rain_in_hr=0.0,
                    snow_in_hr=0.0,
                )
                for h in range(self.hours)
            ]
            out.append(WeatherForecastSeries(lat=lat, lon=lon, hourly=pts))
        return out

    def get_archive_forecasts(self, coords, start_date: date, end_date: date):
        start_dt = datetime(start_date.year, start_date.month, start_date.day, 0, 0, tzinfo=timezone.utc)
        total_hours = ((end_date - start_date).days + 2) * 24
        out = []
        for lat, lon in coords:
            pts = [
                HourlyWeatherPoint(
                    time_utc=start_dt + timedelta(hours=h),
                    wind_mph=36.0 if start_date.year % 2 == 0 else 12.0,
                    gusts_mph=42.0,
                    rain_in_hr=0.0,
                    snow_in_hr=0.0,
                )
                for h in range(total_hours)
            ]
            out.append(WeatherForecastSeries(lat=lat, lon=lon, hourly=pts))
        return out


class TestPlanServiceAndEndpoints:
    def test_future_beyond_16_days_uses_five_year_climatology(self) -> None:
        span = RouteSpan(41.88, -87.63, 41.50, -88.00, 50.0 * METERS_PER_MILE, 3600.0)
        route = RawRoute("r1", "Route 1", span.distance_meters, span.duration_seconds, [(41.88, -87.63), (41.50, -88.00)], [span])
        now = datetime(2026, 12, 10, 14, 0, tzinfo=timezone.utc)
        req = TripPlanRequest(
            origin_lat=41.88,
            origin_lon=-87.63,
            origin_label="Chicago, IL",
            destination_lat=41.50,
            destination_lon=-88.00,
            destination_label="Joliet, IL",
            departure_local="2027-02-10T08:00",
            load_lb=20_000,
            interval_miles=25,
        )
        res = build_trip_plan(
            req,
            routing_client=_StubRoutingClient(route),
            weather_client=_StubWeatherClient(now),
            now_utc=now,
        )
        assert res["data_sources"] == [LABEL_TYPICAL]
        cp0 = res["routes"][0]["checkpoints"][0]
        assert cp0["source_label"] == LABEL_TYPICAL
        assert cp0["total_years"] == 5
        assert cp0["high_or_worse_years"] >= 0

    def test_past_date_uses_recorded_archive(self) -> None:
        span = RouteSpan(41.88, -87.63, 41.50, -88.00, 50.0 * METERS_PER_MILE, 3600.0)
        route = RawRoute("r1", "Route 1", span.distance_meters, span.duration_seconds, [(41.88, -87.63), (41.50, -88.00)], [span])
        now = datetime(2026, 12, 10, 14, 0, tzinfo=timezone.utc)
        req = TripPlanRequest(
            origin_lat=41.88,
            origin_lon=-87.63,
            origin_label="Chicago, IL",
            destination_lat=41.50,
            destination_lon=-88.00,
            destination_label="Joliet, IL",
            departure_local="2026-09-15T08:00",
            load_lb=20_000,
            interval_miles=25,
        )
        res = build_trip_plan(
            req,
            routing_client=_StubRoutingClient(route),
            weather_client=_StubWeatherClient(now),
            now_utc=now,
        )
        assert res["data_sources"] == [LABEL_RECORDED]
        assert res["routes"][0]["checkpoints"][0]["source_label"] == LABEL_RECORDED

    def test_plan_returns_49h_heatmap_and_recommendation(self) -> None:
        span = RouteSpan(41.88, -87.63, 41.50, -88.00, 50.0 * METERS_PER_MILE, 3600.0)
        route = RawRoute("r1", "Route 1", span.distance_meters, span.duration_seconds, [(41.88, -87.63), (41.50, -88.00)], [span])
        now = datetime(2026, 12, 10, 13, 0, tzinfo=timezone.utc)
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
        res = build_trip_plan(
            req,
            routing_client=_StubRoutingClient(route),
            weather_client=_StubWeatherClient(now),
            now_utc=now,
        )
        assert res["recommendation"]["recommended_route_id"] == "r1"
        assert res["data_sources"] == [LABEL_FORECAST]
        assert len(res["routes"]) == 1
        assert len(res["routes"][0]["checkpoints"]) == 3
        assert len(res["heatmap"]["features"]) >= 1
        assert len(res["heatmap"]["features"][0]["properties"]) == 49
        assert len(res["heatmap"]["hour_sources"]) == 49

    def test_health_and_validation_endpoints(self) -> None:
        client = APIClient()
        resp = client.get("/api/health")
        assert resp.status_code == 200
        assert resp.json() == {"status": "ok"}

        bad_plan = client.post("/api/plan", {"load_lb": 99999}, format="json")
        assert bad_plan.status_code == 400

    def test_rejects_out_of_range_coordinates_and_long_geocode_query(self) -> None:
        client = APIClient()
        bad_coords = client.post(
            "/api/plan",
            {
                "origin": {"lat": 120.0, "lon": -87.6, "label": "Invalid"},
                "destination": {"lat": 39.7, "lon": -104.9, "label": "Denver"},
                "departure_time": "2026-12-11T08:00",
                "load_lb": 20000,
                "interval_miles": 25,
            },
            format="json",
        )
        assert bad_coords.status_code == 400

        long_q = client.get("/api/geocode", {"q": "a" * 121})
        assert long_q.status_code == 400
