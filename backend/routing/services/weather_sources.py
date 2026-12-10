"""Pure-Python weather data source selection and 5-year historical median helpers."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from routing.risk import RiskLevel, classify_checkpoint_weather

WeatherSourceKind = Literal["archive", "forecast_past", "forecast", "climatology"]

LABEL_RECORDED = "Recorded (modelled estimate)"
LABEL_FORECAST = "Forecast"
LABEL_TYPICAL = "Typical conditions, not a forecast"


@dataclass(frozen=True)
class WeatherSourceSelection:
    kind: WeatherSourceKind
    label: str


def classify_eta_source(
    eta_utc: datetime,
    now_utc: datetime,
) -> WeatherSourceSelection:
    """Classify which Open-Meteo source covers eta_utc relative to now_utc."""
    archive_cutoff = now_utc - timedelta(days=6)
    forecast_limit = (now_utc + timedelta(days=15)).replace(
        hour=23, minute=0, second=0, microsecond=0
    )

    if eta_utc < archive_cutoff:
        return WeatherSourceSelection(kind="archive", label=LABEL_RECORDED)
    if eta_utc <= now_utc:
        return WeatherSourceSelection(kind="forecast_past", label=LABEL_RECORDED)
    if eta_utc <= forecast_limit:
        return WeatherSourceSelection(kind="forecast", label=LABEL_FORECAST)
    return WeatherSourceSelection(kind="climatology", label=LABEL_TYPICAL)


def previous_five_years_datetimes(
    target_utc: datetime,
    now_utc: datetime,
) -> list[datetime]:
    """Return 5 past-year datetimes at the same month/day/hour already in the archive."""
    safe_end = now_utc - timedelta(days=7)
    start_year = target_utc.year - 1
    while True:
        day = 28 if (target_utc.month == 2 and target_utc.day == 29 and start_year % 4 != 0) else target_utc.day
        candidate = target_utc.replace(year=start_year, day=day)
        if candidate <= safe_end:
            break
        start_year -= 1

    years: list[datetime] = []
    for offset in range(5):
        y = start_year - offset
        is_leap = (y % 4 == 0 and y % 100 != 0) or (y % 400 == 0)
        day = 28 if (target_utc.month == 2 and target_utc.day == 29 and not is_leap) else target_utc.day
        years.append(target_utc.replace(year=y, day=day))
    return years


@dataclass(frozen=True)
class ClimatologySummary:
    median_level: RiskLevel
    label: str
    rule: str
    high_or_worse_years: int
    total_years: int
    wind_mph: float
    gusts_mph: float
    rain_in_hr: float
    snow_in_hr: float


def summarize_five_year_samples(
    samples: list[tuple[float, float, float, float]],
    load_lb: float,
) -> ClimatologySummary:
    """Compute median risk level and count of High-or-worse years from 5 historical samples."""
    if not samples:
        raise ValueError("Missing historical samples; cannot classify as Low.")

    scored: list[tuple[RiskLevel, str, float, float, float, float]] = []
    for wind_mph, gusts_mph, rain_in_hr, snow_in_hr in samples:
        risk = classify_checkpoint_weather(
            wind_mph=wind_mph,
            rain_in_hr=rain_in_hr,
            snow_in_hr=snow_in_hr,
            load_lb=load_lb,
        )
        scored.append((risk.level, risk.rule, wind_mph, gusts_mph, rain_in_hr, snow_in_hr))

    scored.sort(key=lambda item: int(item[0]))
    median_item = scored[len(scored) // 2]
    median_level = median_item[0]
    high_or_worse = sum(1 for item in scored if item[0] >= RiskLevel.HIGH)

    winds = sorted(s[0] for s in samples)
    gusts = sorted(s[1] for s in samples)
    rains = sorted(s[2] for s in samples)
    snows = sorted(s[3] for s in samples)
    mid = len(samples) // 2

    rule = (
        f"Median of {len(samples)} yrs ({high_or_worse}/{len(samples)} High+): "
        f"{median_item[1]}"
    )

    return ClimatologySummary(
        median_level=median_level,
        label=median_level.label,
        rule=rule,
        high_or_worse_years=high_or_worse,
        total_years=len(samples),
        wind_mph=winds[mid],
        gusts_mph=gusts[mid],
        rain_in_hr=rains[mid],
        snow_in_hr=snows[mid],
    )
