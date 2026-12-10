export type RiskLevel = 0 | 1 | 2 | 3 | 4;

export interface PlaceSuggestion {
  label: string;
  lat: number;
  lon: number;
  country_code: string;
}

export interface Checkpoint {
  index: number;
  mile_marker: number;
  lat: number;
  lon: number;
  eta_utc: string;
  eta_local: string;
  wind_mph: number;
  gusts_mph: number;
  rain_in_hr: number;
  snow_in_hr: number;
  risk_level: RiskLevel;
  risk_label: string;
  rule: string;
  source_label: string;
  high_or_worse_years?: number;
  total_years?: number;
}

export interface RouteOption {
  route_id: string;
  name: string;
  distance_miles: number;
  duration_seconds: number;
  arrival_local: string;
  no_travel_miles: number;
  severe_miles: number;
  high_miles: number;
  average_risk: number;
  geometry: {
    type: "LineString";
    coordinates: [number, number][];
  };
  checkpoints: Checkpoint[];
}

export interface HeatmapFeatureCollection {
  type: "FeatureCollection";
  hour_sources?: string[];
  features: {
    type: "Feature";
    geometry: {
      type: "Point";
      coordinates: [number, number];
    };
    properties: Record<string, number>;
  }[];
}

export interface TripPlanResponse {
  origin: {
    label: string;
    lat: number;
    lon: number;
    timezone: string;
  };
  destination: {
    label: string;
    lat: number;
    lon: number;
  };
  departure_local: string;
  departure_utc: string;
  load_lb: number;
  gross_weight_lb: number;
  interval_miles: 10 | 25 | 50;
  routing_notice: string | null;
  data_sources?: string[];
  recommendation: {
    recommended_route_id: string | null;
    all_routes_unsafe: boolean;
    reason: string;
  };
  routes: RouteOption[];
  heatmap: HeatmapFeatureCollection;
}

export interface TripPlanPayload {
  origin: { lat: number; lon: number; label: string };
  destination: { lat: number; lon: number; label: string };
  departure_time: string;
  load_lb: number;
  interval_miles: 10 | 25 | 50;
}

export const RISK_META: Record<
  RiskLevel,
  { label: string; color: string; bg: string; border: string }
> = {
  0: { label: "Low", color: "#15803d", bg: "#dcfce7", border: "#86efac" },
  1: { label: "Moderate", color: "#a16207", bg: "#fef9c3", border: "#fde047" },
  2: { label: "High", color: "#c2410c", bg: "#ffedd5", border: "#fdba74" },
  3: { label: "Severe", color: "#b91c1c", bg: "#fee2e2", border: "#fca5a5" },
  4: { label: "No Travel", color: "#7f1d1d", bg: "#fecaca", border: "#f87171" },
};

export const RISK_HEX: Record<RiskLevel, string> = {
  0: "#22c55e",
  1: "#eab308",
  2: "#f97316",
  3: "#ef4444",
  4: "#991b1b",
};
