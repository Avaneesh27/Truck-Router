"""Unit tests for Any-Date weather source selection and 5-year median logic."""
from datetime import datetime, timedelta, timezone

from routing.risk import RiskLevel
from routing.services.weather_sources import (
    LABEL_FORECAST,
    LABEL_RECORDED,
    LABEL_TYPICAL,
    classify_eta_source,
    previous_five_years_datetimes,
    summarize_five_year_samples,
)


class TestWeatherSourceBoundaries:
    def test_source_selection_across_all_boundaries(self) -> None:
        now = datetime(2026, 12, 10, 18, 0, tzinfo=timezone.utc)

        # Older than 6 days -> Archive ("Recorded (modelled estimate)")
        s_archive = classify_eta_source(now - timedelta(days=7), now)
        assert s_archive.kind == "archive"
        assert s_archive.label == LABEL_RECORDED

        # Exactly at 6-day cutoff -> Forecast past_days ("Recorded (modelled estimate)")
        s_recent = classify_eta_source(now - timedelta(days=6), now)
        assert s_recent.kind == "forecast_past"
        assert s_recent.label == LABEL_RECORDED

        # Exactly at now -> Recorded
        s_now = classify_eta_source(now, now)
        assert s_now.kind == "forecast_past"
        assert s_now.label == LABEL_RECORDED

        # Future within 16-day forecast -> Forecast
        s_tomorrow = classify_eta_source(now + timedelta(days=1), now)
        assert s_tomorrow.kind == "forecast"
        assert s_tomorrow.label == LABEL_FORECAST

        # Boundary at +15 days 23:00 -> still Forecast
        limit = (now + timedelta(days=15)).replace(hour=23, minute=0, second=0, microsecond=0)
        s_limit = classify_eta_source(limit, now)
        assert s_limit.kind == "forecast"

        # Beyond forecast limit -> 5-year climatology ("Typical conditions, not a forecast")
        s_later = classify_eta_source(limit + timedelta(hours=1), now)
        assert s_later.kind == "climatology"
        assert s_later.label == LABEL_TYPICAL

    def test_previous_five_years_handles_leap_day(self) -> None:
        now = datetime(2026, 12, 10, 18, 0, tzinfo=timezone.utc)
        target = datetime(2028, 2, 29, 14, 0, tzinfo=timezone.utc)
        years = previous_five_years_datetimes(target, now)
        assert [d.year for d in years] == [2026, 2025, 2024, 2023, 2022]
        assert [d.day for d in years] == [28, 28, 29, 28, 28]

    def test_five_year_median_and_high_or_worse_count(self) -> None:
        # 5 years: Low (10 mph), Low (15 mph), High (36 mph), Severe (46 mph), No Travel (60 mph)
        # Median = High (2), High or worse count = 3/5
        samples = [
            (10.0, 15.0, 0.0, 0.0),
            (60.0, 75.0, 0.0, 0.0),
            (36.0, 44.0, 0.0, 0.0),
            (15.0, 20.0, 0.0, 0.0),
            (46.0, 55.0, 0.0, 0.0),
        ]
        summary = summarize_five_year_samples(samples, load_lb=20_000)
        assert summary.median_level == RiskLevel.HIGH
        assert summary.high_or_worse_years == 3
        assert summary.total_years == 5
        assert "3/5 High+" in summary.rule
