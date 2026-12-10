"""Pure-Python weather risk classification, mileage weighting, and route ranking.

No Django or network imports are permitted in this module.
"""
from __future__ import annotations

from dataclasses import dataclass
from enum import IntEnum
from typing import Iterable, Sequence


class RiskLevel(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self) -> str:
        return {
            RiskLevel.LOW: "Low",
            RiskLevel.MODERATE: "Moderate",
            RiskLevel.HIGH: "High",
            RiskLevel.SEVERE: "Severe",
            RiskLevel.NO_TRAVEL: "No Travel",
        }[self]


@dataclass(frozen=True)
class CheckpointRisk:
    level: RiskLevel
    label: str
    rule: str


@dataclass(frozen=True)
class RouteRiskSummary:
    no_travel_miles: float
    severe_miles: float
    high_miles: float
    average_risk: float


@dataclass(frozen=True)
class RouteMetricsInput:
    route_id: str
    name: str
    distance_miles: float
    duration_seconds: int
    no_travel_miles: float
    severe_miles: float
    high_miles: float
    average_risk: float


@dataclass(frozen=True)
class RankedRoutesResult:
    ordered_routes: list[RouteMetricsInput]
    recommended_route_id: str | None
    all_routes_unsafe: bool
    reason: str


def _classify_wind(wind_mph: float) -> tuple[RiskLevel, str]:
    if wind_mph >= 55.0:
        return RiskLevel.NO_TRAVEL, "Wind >= 55 mph"
    if wind_mph >= 45.0:
        return RiskLevel.SEVERE, "Wind 45 to <55 mph"
    if wind_mph >= 35.0:
        return RiskLevel.HIGH, "Wind 35 to <45 mph"
    if wind_mph >= 25.0:
        return RiskLevel.MODERATE, "Wind 25 to <35 mph"
    return RiskLevel.LOW, "Wind < 25 mph"


def _classify_rain(rain_in_hr: float) -> tuple[RiskLevel, str]:
    if rain_in_hr > 1.00:
        return RiskLevel.NO_TRAVEL, "Rain > 1.00 in/hr"
    if rain_in_hr >= 0.50:
        return RiskLevel.SEVERE, "Rain 0.50 to 1.00 in/hr"
    if rain_in_hr >= 0.25:
        return RiskLevel.HIGH, "Rain 0.25 to <0.50 in/hr"
    if rain_in_hr >= 0.10:
        return RiskLevel.MODERATE, "Rain 0.10 to <0.25 in/hr"
    return RiskLevel.LOW, "Rain < 0.10 in/hr"


def _classify_snow(snow_in_hr: float) -> tuple[RiskLevel, str]:
    if snow_in_hr > 3.0:
        return RiskLevel.NO_TRAVEL, "Snow > 3.0 in/hr"
    if snow_in_hr >= 2.0:
        return RiskLevel.SEVERE, "Snow 2.0 to 3.0 in/hr"
    if snow_in_hr >= 1.0:
        return RiskLevel.HIGH, "Snow 1.0 to <2.0 in/hr"
    if snow_in_hr >= 0.5:
        return RiskLevel.MODERATE, "Snow 0.5 to <1.0 in/hr"
    return RiskLevel.LOW, "Snow < 0.5 in/hr"


def _classify_load_wind(wind_mph: float, load_lb: float) -> tuple[RiskLevel, str]:
    if 45.0 <= wind_mph < 55.0 and load_lb > 30_000:
        return RiskLevel.NO_TRAVEL, "Wind 45 to <55 mph + load > 30,000 lb"
    if 35.0 <= wind_mph < 45.0 and load_lb > 40_000:
        return RiskLevel.SEVERE, "Wind 35 to <45 mph + load > 40,000 lb"
    return RiskLevel.LOW, "Load within wind limit"


def classify_checkpoint_weather(
    *,
    wind_mph: float,
    rain_in_hr: float,
    snow_in_hr: float,
    load_lb: float,
) -> CheckpointRisk:
    """Classify weather risk at a checkpoint using sustained wind, rain, snow, and load."""
    if wind_mph is None or rain_in_hr is None or snow_in_hr is None:
        raise ValueError("Missing weather data cannot be classified as Low.")

    candidates = [
        _classify_load_wind(wind_mph, load_lb),
        _classify_wind(wind_mph),
        _classify_rain(rain_in_hr),
        _classify_snow(snow_in_hr),
    ]
    worst_level = max(level for level, _ in candidates)
    if worst_level == RiskLevel.LOW:
        return CheckpointRisk(
            level=RiskLevel.LOW,
            label=RiskLevel.LOW.label,
            rule="All conditions within Low thresholds",
        )

    matching_rules = [rule for level, rule in candidates if level == worst_level]
    return CheckpointRisk(
        level=worst_level,
        label=worst_level.label,
        rule="; ".join(matching_rules),
    )


def compute_checkpoint_weights(mile_markers: Sequence[float]) -> list[float]:
    """Compute distance weights so each checkpoint covers half the distance to each neighbor."""
    n = len(mile_markers)
    if n == 0:
        return []
    if n == 1:
        return [0.0]

    weights: list[float] = []
    for i in range(n):
        if i == 0:
            w = (mile_markers[1] - mile_markers[0]) / 2.0
        elif i == n - 1:
            w = (mile_markers[n - 1] - mile_markers[n - 2]) / 2.0
        else:
            w = (mile_markers[i + 1] - mile_markers[i - 1]) / 2.0
        weights.append(max(0.0, w))
    return weights


def compute_route_risk_summary(
    checkpoints: Sequence[tuple[float, RiskLevel]],
) -> RouteRiskSummary:
    """Aggregate No Travel, Severe, High miles and distance-weighted average risk."""
    if not checkpoints:
        return RouteRiskSummary(0.0, 0.0, 0.0, 0.0)

    mile_markers = [m for m, _ in checkpoints]
    weights = compute_checkpoint_weights(mile_markers)
    total_miles = sum(weights)

    no_travel = 0.0
    severe = 0.0
    high = 0.0
    weighted_sum = 0.0

    for weight, (_, level) in zip(weights, checkpoints):
        weighted_sum += weight * int(level)
        if level == RiskLevel.NO_TRAVEL:
            no_travel += weight
        elif level == RiskLevel.SEVERE:
            severe += weight
        elif level == RiskLevel.HIGH:
            high += weight

    avg_risk = (weighted_sum / total_miles) if total_miles > 0 else 0.0
    return RouteRiskSummary(
        no_travel_miles=round(no_travel, 1),
        severe_miles=round(severe, 1),
        high_miles=round(high, 1),
        average_risk=round(avg_risk, 2),
    )


def _format_duration(seconds: int) -> str:
    hours = seconds // 3600
    minutes = (seconds % 3600) // 60
    return f"{hours}h {minutes:02d}m"


def rank_routes(routes: Iterable[RouteMetricsInput]) -> RankedRoutesResult:
    """Rank routes by lowest No Travel, Severe, High miles, average risk, then travel time."""
    route_list = list(routes)
    if not route_list:
        return RankedRoutesResult(
            ordered_routes=[],
            recommended_route_id=None,
            all_routes_unsafe=True,
            reason="No viable routes were found.",
        )

    ordered = sorted(
        route_list,
        key=lambda r: (
            round(r.no_travel_miles, 1),
            round(r.severe_miles, 1),
            round(r.high_miles, 1),
            round(r.average_risk, 2),
            r.duration_seconds,
        ),
    )

    best = ordered[0]
    all_unsafe = all(round(r.no_travel_miles, 1) > 0.0 for r in ordered)

    if all_unsafe:
        reason = (
            f"No route is safe at this departure time (all {len(ordered)} routes have "
            f"No Travel miles); advise delaying departure. "
            f"Least-exposed option is {best.name} with {best.no_travel_miles:.1f} No Travel mi, "
            f"{best.severe_miles:.1f} Severe mi, and {_format_duration(best.duration_seconds)} travel time."
        )
    else:
        reason = (
            f"Recommended {best.name} with {best.no_travel_miles:.1f} No Travel mi, "
            f"{best.severe_miles:.1f} Severe mi, {best.high_miles:.1f} High mi, "
            f"average risk {best.average_risk:.2f}, and {_format_duration(best.duration_seconds)} travel time."
        )
        if len(ordered) > 1:
            runner_up = ordered[1]
            if round(runner_up.no_travel_miles, 1) > round(best.no_travel_miles, 1):
                reason += f" Avoids {runner_up.no_travel_miles:.1f} No Travel mi on {runner_up.name}."
            elif round(runner_up.severe_miles, 1) > round(best.severe_miles, 1):
                reason += f" Avoids {runner_up.severe_miles:.1f} Severe mi on {runner_up.name}."
            elif round(runner_up.high_miles, 1) > round(best.high_miles, 1):
                reason += f" Has fewer High-risk miles than {runner_up.name} ({runner_up.high_miles:.1f} mi)."
            elif round(runner_up.average_risk, 2) > round(best.average_risk, 2):
                reason += f" Lower average risk than {runner_up.name} ({runner_up.average_risk:.2f})."
            else:
                reason += f" Faster than {runner_up.name} ({_format_duration(runner_up.duration_seconds)})."

    return RankedRoutesResult(
        ordered_routes=ordered,
        recommended_route_id=best.route_id,
        all_routes_unsafe=all_unsafe,
        reason=reason,
    )
