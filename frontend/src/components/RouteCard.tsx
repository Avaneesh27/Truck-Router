import { Award, Clock, MapPin, ShieldAlert } from "lucide-react";
import type { RouteOption } from "../types";

interface RouteCardProps {
  route: RouteOption;
  rank: number;
  isRecommended: boolean;
  isSelected: boolean;
  onSelect: () => void;
}

function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return `${hrs}h ${String(mins).padStart(2, "0")}m`;
}

export function RouteCard({
  route,
  rank,
  isRecommended,
  isSelected,
  onSelect,
}: RouteCardProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`route-card ${isSelected ? "selected" : ""} ${
        isRecommended ? "recommended" : ""
      }`}
    >
      <div className="route-card-header">
        <div className="route-title-row">
          <span className="rank-pill">#{rank}</span>
          <span className="route-name">{route.name}</span>
        </div>
        {isRecommended && (
          <span className="rec-badge">
            <Award size={13} />
            Recommended
          </span>
        )}
      </div>

      <div className="route-stats-grid">
        <div className="stat-item">
          <span className="stat-label">Distance</span>
          <span className="stat-value">{route.distance_miles.toFixed(1)} mi</span>
        </div>
        <div className="stat-item">
          <span className="stat-label">
            <Clock size={12} /> Duration
          </span>
          <span className="stat-value">{formatDuration(route.duration_seconds)}</span>
        </div>
        <div className="stat-item">
          <span className="stat-label">
            <MapPin size={12} /> Arrival (Origin TZ)
          </span>
          <span className="stat-value">{route.arrival_local}</span>
        </div>
        <div className="stat-item">
          <span className="stat-label">
            <ShieldAlert size={12} /> Avg Risk
          </span>
          <span className="stat-value">{route.average_risk.toFixed(2)}</span>
        </div>
      </div>

      <div className="risk-miles-row">
        <span className={`risk-chip ${route.no_travel_miles > 0 ? "lvl-4" : "muted"}`}>
          No Travel: {route.no_travel_miles.toFixed(1)} mi
        </span>
        <span className={`risk-chip ${route.severe_miles > 0 ? "lvl-3" : "muted"}`}>
          Severe: {route.severe_miles.toFixed(1)} mi
        </span>
        <span className={`risk-chip ${route.high_miles > 0 ? "lvl-2" : "muted"}`}>
          High: {route.high_miles.toFixed(1)} mi
        </span>
      </div>
    </button>
  );
}
