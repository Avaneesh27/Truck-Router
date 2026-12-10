import { Award, Truck } from "lucide-react";
import { RISK_HEX, RISK_META, type RouteOption } from "../types";
import {
  computeRiskShares,
  formatArrivalShort,
  formatDistance,
  type DistanceUnit,
} from "../units";

interface RouteCardProps {
  route: RouteOption;
  originShort: string;
  destinationShort: string;
  departureUtc: string;
  originTimeZone: string;
  isRecommended: boolean;
  shortReason: string;
  isSelected: boolean;
  distanceUnit: DistanceUnit;
  onSelect: () => void;
}

function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return `${hrs}h ${String(mins).padStart(2, "0")}m`;
}

function formatClock(dateObj: Date, timeZone: string): string {
  return dateObj.toLocaleTimeString("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function RouteCard({
  route,
  originShort,
  destinationShort,
  departureUtc,
  originTimeZone,
  isRecommended,
  shortReason,
  isSelected,
  distanceUnit,
  onSelect,
}: RouteCardProps) {
  const shares = computeRiskShares(route.checkpoints);
  const depDate = new Date(departureUtc);
  const arrDate = new Date(depDate.getTime() + route.duration_seconds * 1000);
  const depClock = formatClock(depDate, originTimeZone);
  const arrClock = formatClock(arrDate, originTimeZone);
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
      <div className="rc-top-row">
        <span className="rc-clock">{depClock}</span>
        <div className="rc-center-meta">
          <span className="route-duration">{formatDuration(route.duration_seconds)}</span>
          {isRecommended && (
            <span className="rec-badge">
              <Award size={11} />
              Recommended
            </span>
          )}
        </div>
        <span className="rc-clock">{arrClock}</span>
      </div>

      <div className="rc-timeline-row">
        <span className="rc-dot origin" />
        <div className="rc-track-wrap">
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
          <span className="rc-distance-pill">
            <Truck size={11} />
            {formatDistance(route.distance_miles, distanceUnit)}
          </span>
        </div>
        <span className="rc-dot dest" />
      </div>

      <div className="rc-bottom-row">
        <span className="rc-place">{originShort}</span>
        <span className="rc-arrival">{arrivalStr}</span>
        <span className="rc-place right">{destinationShort}</span>
      </div>

      {isSelected && (
        <div className="route-details">
          <div className="route-name-line">{route.name}</div>
          {isRecommended && <p className="rec-short-reason">{shortReason}</p>}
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
