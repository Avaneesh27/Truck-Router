export type LoadUnit = "lb" | "kg";
export type DistanceUnit = "mi" | "km";

export const KG_PER_LB = 0.45359237;
export const KM_PER_MILE = 1.609344;
export const MM_PER_INCH = 25.4;
export const MAX_LOAD_LB = 80_000;

export function lbToKgExact(lb: number): number {
  return lb * KG_PER_LB;
}

export function kgToLbExact(kg: number): number {
  return kg / KG_PER_LB;
}

export function lbToKg(lb: number): number {
  return Math.round(lb * KG_PER_LB);
}

export function kgToLb(kg: number): number {
  return Math.round(kg / KG_PER_LB);
}

export function milesToDisplay(miles: number, unit: DistanceUnit): number {
  return unit === "km" ? miles * KM_PER_MILE : miles;
}

export function mphToDisplay(mph: number, unit: DistanceUnit): number {
  return unit === "km" ? mph * KM_PER_MILE : mph;
}

export function inHrToDisplay(inHr: number, unit: DistanceUnit): number {
  return unit === "km" ? inHr * MM_PER_INCH : inHr;
}

export function formatDistance(miles: number, unit: DistanceUnit): string {
  const val = milesToDisplay(miles, unit);
  return `${val.toFixed(1)} ${unit}`;
}

export function formatWind(mph: number, unit: DistanceUnit): string {
  const val = mphToDisplay(mph, unit);
  return `${val.toFixed(1)} ${unit === "km" ? "km/h" : "mph"}`;
}

export function formatPrecip(inHr: number, unit: DistanceUnit): string {
  if (unit === "km") {
    return `${inHrToDisplay(inHr, "km").toFixed(1)} mm/hr`;
  }
  return `${inHr.toFixed(2)} in/hr`;
}

export const INTERVAL_OPTIONS: {
  miles: 10 | 25 | 50;
  kmLabel: string;
  miLabel: string;
}[] = [
  { miles: 10, miLabel: "10 mi", kmLabel: "16 km" },
  { miles: 25, miLabel: "25 mi", kmLabel: "40 km" },
  { miles: 50, miLabel: "50 mi", kmLabel: "80 km" },
];

export function formatArrivalShort(
  departureUtcIso: string,
  durationSeconds: number,
  timeZone: string
): string {
  const arrival = new Date(
    new Date(departureUtcIso).getTime() + durationSeconds * 1000
  );
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(arrival);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const dayPeriod = get("dayPeriod").toUpperCase();
  return `${get("weekday")}, ${get("day")} ${get("month")}, ${get("hour")}:${get("minute")} ${dayPeriod}`;
}

export interface RiskShareSegment {
  level: 0 | 1 | 2 | 3 | 4;
  miles: number;
  percent: number;
}

export function computeRiskShares(
  checkpoints: { mile_marker: number; risk_level: 0 | 1 | 2 | 3 | 4 }[]
): RiskShareSegment[] {
  const totals: Record<0 | 1 | 2 | 3 | 4, number> = {
    0: 0,
    1: 0,
    2: 0,
    3: 0,
    4: 0,
  };
  const n = checkpoints.length;
  if (n === 0) return [];

  let sum = 0;
  for (let i = 0; i < n; i++) {
    let w = 0;
    if (n === 1) w = 1;
    else if (i === 0) w = (checkpoints[1].mile_marker - checkpoints[0].mile_marker) / 2;
    else if (i === n - 1)
      w = (checkpoints[n - 1].mile_marker - checkpoints[n - 2].mile_marker) / 2;
    else w = (checkpoints[i + 1].mile_marker - checkpoints[i - 1].mile_marker) / 2;
    const clamped = Math.max(0, w);
    totals[checkpoints[i].risk_level] += clamped;
    sum += clamped;
  }

  if (sum <= 0) return [];
  return ([0, 1, 2, 3, 4] as const)
    .map((level) => ({
      level,
      miles: Math.round(totals[level] * 10) / 10,
      percent: (totals[level] / sum) * 100,
    }))
    .filter((seg) => seg.percent > 0);
}

export function formatShortRecommendation(
  routes: {
    route_id: string;
    name: string;
    no_travel_miles: number;
    severe_miles: number;
    high_miles: number;
    average_risk: number;
  }[],
  recommendedId: string | null,
  allUnsafe: boolean,
  unit: DistanceUnit
): string {
  if (allUnsafe) {
    return "No route is safe; advise delaying departure.";
  }
  const best = routes.find((r) => r.route_id === recommendedId) ?? routes[0];
  if (!best) return "No viable routes found.";
  if (routes.length === 1) return "Only viable route found.";

  const runnerUp = routes.find((r) => r.route_id !== best.route_id);
  if (!runnerUp) return "Only viable route found.";

  if (runnerUp.no_travel_miles > best.no_travel_miles) {
    return `Avoids ${formatDistance(runnerUp.no_travel_miles, unit)} of No Travel weather.`;
  }
  if (runnerUp.severe_miles > best.severe_miles) {
    return `Avoids ${formatDistance(runnerUp.severe_miles, unit)} of Severe weather.`;
  }
  if (runnerUp.high_miles > best.high_miles) {
    return `Fewest High-risk miles (${formatDistance(best.high_miles, unit)} vs ${formatDistance(runnerUp.high_miles, unit)}).`;
  }
  if (runnerUp.average_risk > best.average_risk) {
    return `Lowest average risk (${best.average_risk.toFixed(2)} vs ${runnerUp.average_risk.toFixed(2)}).`;
  }
  if (best.average_risk === 0) {
    return `Fastest of ${routes.length} equally low-risk routes.`;
  }
  return `Fastest of ${routes.length} equally risky routes.`;
}
