import { Award } from "lucide-react";
import { RISK_HEX, RISK_META, type RouteOption } from "../types";
import {
  computeRiskShares,
  formatArrivalShort,
  formatDistance,
  type DistanceUnit,
} from "../units";

interface RouteCardProps {
  route: RouteOption;
  departureUtc: string;
  originTimeZone: string;
  isRecommended: boolean;
  recommendationReason: string;
  isSelected: boolean;
  distanceUnit: DistanceUnit;
  onSelect: () => void;
}

function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return `${hrs}h ${String(mins).padStart(2, "0")}m`;
}

function firstSentence(text: string): string {
  const idx = text.indexOf(".");
  if (idx === -1) return text;
  // Keep up to the first period that isn't part of a decimal like 0.0
  const match = text.match(/^.*?\.(?=\s|$)/);
  return match ? match[0] : text;
}

export function RouteCard({
  route,
  departureUtc,
  originTimeZone,
  isRecommended,
  recommendationReason,
  isSelected,
  distanceUnit,
  onSelect,
}: RouteCardProps) {
  const shares = computeRiskShares(route.checkpoints);
  const arrivalStr = formatArrivalShort(
    departureUtc,
    route.duration_seconds,
    originTimeZone
  );

  const nonZeroChips: { label: string; miles: number; cls: string }[] = [];
  if (route.no_travel_miles > 0) {
    nonZeroChips.push({ label: "No Travel", miles: route.no_travel_miles, cls: "lvl-4" });
  }
  if (route.severe_miles > 0) {
    nonZeroChips.push({ label: "Severe", miles: route.severe_miles, cls: "lvl-3" });
  }
  if (route.high_miles > 0) {
    nonZeroChips.push({ label: "High", miles: route.high_miles, cls: "lvl-2" });
  }

  return (
    <button
      type="button"
      onClick={onSelect}
      className={`route-card ${isSelected ? "selected" : ""}`}
    >
      <div className="route-card-top">
        <div className="route-duration-group">
          <span className="route-duration">{formatDuration(route.duration_seconds)}</span>
          <span className="route-subline">
            {formatDistance(route.distance_miles, distanceUnit)} · {arrivalStr}
          </span>
        </div>
        {isRecommended && (
          <span className="rec-badge">
            <Award size={12} />
            Recommended
          </span>
        )}
      </div>

      <div className="route-name-line">{route.name}</div>

      <div className="risk-bar" role="img" aria-label="Route risk distribution">
        {shares.map((seg) => (
          <div
            key={seg.level}
            className="risk-bar-seg"
            style={{
              width: `${seg.percent}%`,
              backgroundColor: RISK_HEX[seg.level],
            }}
            title={`${RISK_META[seg.level].label}: ${formatDistance(seg.miles, distanceUnit)}`}
          />
        ))}
      </div>

      {isSelected && (
        <div className="route-details">
          {isRecommended && (
            <p className="rec-short-reason">{firstSentence(recommendationReason)}</p>
          )}
          <div className="risk-miles-row">
            {nonZeroChips.map((chip) => (
              <span key={chip.label} className={`risk-chip ${chip.cls}`}>
                {chip.label}: {formatDistance(chip.miles, distanceUnit)}
              </span>
            ))}
            {route.average_risk > 0 && (
              <span className="risk-chip muted">
                Avg Risk: {route.average_risk.toFixed(2)}
              </span>
            )}
            {nonZeroChips.length === 0 && route.average_risk === 0 && (
              <span className="risk-chip lvl-0">All Low Risk</span>
            )}
          </div>
        </div>
      )}
    </button>
  );
}
