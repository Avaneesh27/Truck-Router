"""Boundary and unit tests for pure-Python risk classification and route ranking."""
import pytest

from routing.risk import (
    RiskLevel,
    CheckpointRisk,
    RouteMetricsInput,
    classify_checkpoint_weather,
    compute_checkpoint_weights,
    compute_route_risk_summary,
    rank_routes,
)


class TestWindThresholds:
    @pytest.mark.parametrize(
        ("wind_mph", "expected"),
        [
            (0.0, RiskLevel.LOW),
            (24.99, RiskLevel.LOW),
            (25.0, RiskLevel.MODERATE),
            (34.99, RiskLevel.MODERATE),
            (35.0, RiskLevel.HIGH),
            (44.99, RiskLevel.HIGH),
            (45.0, RiskLevel.SEVERE),
            (54.99, RiskLevel.SEVERE),
            (55.0, RiskLevel.NO_TRAVEL),
            (75.0, RiskLevel.NO_TRAVEL),
        ],
    )
    def test_wind_boundaries_light_load(self, wind_mph: float, expected: RiskLevel) -> None:
        result = classify_checkpoint_weather(
            wind_mph=wind_mph,
            rain_in_hr=0.0,
            snow_in_hr=0.0,
            load_lb=10_000,
        )
        assert result.level == expected


class TestRainThresholds:
    @pytest.mark.parametrize(
        ("rain_in_hr", "expected"),
        [
            (0.0, RiskLevel.LOW),
            (0.099, RiskLevel.LOW),
            (0.10, RiskLevel.MODERATE),
            (0.249, RiskLevel.MODERATE),
            (0.25, RiskLevel.HIGH),
            (0.499, RiskLevel.HIGH),
            (0.50, RiskLevel.SEVERE),
            (1.00, RiskLevel.SEVERE),
            (1.001, RiskLevel.NO_TRAVEL),
        ],
    )
    def test_rain_boundaries(self, rain_in_hr: float, expected: RiskLevel) -> None:
        result = classify_checkpoint_weather(
            wind_mph=0.0,
            rain_in_hr=rain_in_hr,
            snow_in_hr=0.0,
            load_lb=10_000,
        )
        assert result.level == expected


class TestSnowThresholds:
    @pytest.mark.parametrize(
        ("snow_in_hr", "expected"),
        [
            (0.0, RiskLevel.LOW),
            (0.499, RiskLevel.LOW),
            (0.5, RiskLevel.MODERATE),
            (0.999, RiskLevel.MODERATE),
            (1.0, RiskLevel.HIGH),
            (1.999, RiskLevel.HIGH),
            (2.0, RiskLevel.SEVERE),
            (3.0, RiskLevel.SEVERE),
            (3.001, RiskLevel.NO_TRAVEL),
        ],
    )
    def test_snow_boundaries(self, snow_in_hr: float, expected: RiskLevel) -> None:
        result = classify_checkpoint_weather(
            wind_mph=0.0,
            rain_in_hr=0.0,
            snow_in_hr=snow_in_hr,
            load_lb=10_000,
        )
        assert result.level == expected


class TestLoadRules:
    def test_wind_45_to_below_55_with_load_at_30000_is_severe(self) -> None:
        result = classify_checkpoint_weather(
            wind_mph=45.0, rain_in_hr=0.0, snow_in_hr=0.0, load_lb=30_000
        )
        assert result.level == RiskLevel.SEVERE

    def test_wind_45_to_below_55_with_load_above_30000_is_no_travel(self) -> None:
        result = classify_checkpoint_weather(
            wind_mph=45.0, rain_in_hr=0.0, snow_in_hr=0.0, load_lb=30_001
        )
        assert result.level == RiskLevel.NO_TRAVEL
        assert "30,000" in result.rule

    def test_wind_35_to_below_45_with_load_at_40000_is_high(self) -> None:
        result = classify_checkpoint_weather(
            wind_mph=35.0, rain_in_hr=0.0, snow_in_hr=0.0, load_lb=40_000
        )
        assert result.level == RiskLevel.HIGH

    def test_wind_35_to_below_45_with_load_above_40000_is_severe(self) -> None:
        result = classify_checkpoint_weather(
            wind_mph=44.9, rain_in_hr=0.0, snow_in_hr=0.0, load_lb=40_001
        )
        assert result.level == RiskLevel.SEVERE
        assert "40,000" in result.rule

    def test_missing_weather_data_raises_value_error(self) -> None:
        with pytest.raises(ValueError):
            classify_checkpoint_weather(
                wind_mph=None, rain_in_hr=0.0, snow_in_hr=0.0, load_lb=20_000  # type: ignore[arg-type]
            )


class TestMileageAndRanking:
    def test_checkpoint_weights_sum_to_route_length(self) -> None:
        mile_markers = [0.0, 25.0, 50.0, 62.4]
        weights = compute_checkpoint_weights(mile_markers)
        assert weights == pytest.approx([12.5, 25.0, 18.7, 6.2])
        assert sum(weights) == pytest.approx(62.4)

    def test_route_risk_summary_totals(self) -> None:
        # 4 checkpoints at 0, 25, 50, 75 -> weights: 12.5, 25, 25, 12.5 (total 75.0)
        checkpoints = [
            (0.0, RiskLevel.LOW),
            (25.0, RiskLevel.HIGH),
            (50.0, RiskLevel.SEVERE),
            (75.0, RiskLevel.NO_TRAVEL),
        ]
        summary = compute_route_risk_summary(checkpoints)
        assert summary.no_travel_miles == 12.5
        assert summary.severe_miles == 25.0
        assert summary.high_miles == 25.0
        # avg_risk = (12.5*0 + 25*2 + 25*3 + 12.5*4) / 75 = (0 + 50 + 75 + 50) / 75 = 175 / 75 = 2.3333 -> 2.33
        assert summary.average_risk == 2.33

    def test_ranking_priority_and_tie_breaks(self) -> None:
        r_no_travel = RouteMetricsInput(
            route_id="r1",
            name="Fastest but No Travel",
            distance_miles=100.0,
            duration_seconds=3600,
            no_travel_miles=5.0,
            severe_miles=0.0,
            high_miles=0.0,
            average_risk=0.20,
        )
        r_severe = RouteMetricsInput(
            route_id="r2",
            name="Has Severe",
            distance_miles=100.0,
            duration_seconds=3800,
            no_travel_miles=0.0,
            severe_miles=10.0,
            high_miles=0.0,
            average_risk=0.30,
        )
        r_high = RouteMetricsInput(
            route_id="r3",
            name="Has High",
            distance_miles=100.0,
            duration_seconds=4000,
            no_travel_miles=0.0,
            severe_miles=0.0,
            high_miles=15.0,
            average_risk=0.30,
        )
        r_avg_higher = RouteMetricsInput(
            route_id="r4",
            name="Higher Avg Risk",
            distance_miles=100.0,
            duration_seconds=3900,
            no_travel_miles=0.0,
            severe_miles=0.0,
            high_miles=0.0,
            average_risk=0.55,
        )
        r_avg_lower_slower = RouteMetricsInput(
            route_id="r5",
            name="Lower Avg Risk Slower",
            distance_miles=100.0,
            duration_seconds=5000,
            no_travel_miles=0.0,
            severe_miles=0.0,
            high_miles=0.0,
            average_risk=0.25,
        )
        r_best = RouteMetricsInput(
            route_id="r6",
            name="Lower Avg Risk Faster",
            distance_miles=100.0,
            duration_seconds=4200,
            no_travel_miles=0.0,
            severe_miles=0.0,
            high_miles=0.0,
            average_risk=0.25,
        )

        ranked = rank_routes([r_no_travel, r_severe, r_high, r_avg_higher, r_avg_lower_slower, r_best])
        assert [r.route_id for r in ranked.ordered_routes] == ["r6", "r5", "r4", "r3", "r2", "r1"]
        assert ranked.recommended_route_id == "r6"
        assert ranked.all_routes_unsafe is False

    def test_all_routes_no_travel_flags_unsafe(self) -> None:
        r1 = RouteMetricsInput("r1", "Route A", 100.0, 4000, 10.0, 0.0, 0.0, 1.0)
        r2 = RouteMetricsInput("r2", "Route B", 110.0, 4200, 20.0, 0.0, 0.0, 1.2)
        ranked = rank_routes([r2, r1])
        assert ranked.all_routes_unsafe is True
        assert ranked.recommended_route_id == "r1"
        assert "delay" in ranked.reason.lower()
        assert "no route is safe" in ranked.reason.lower()
