export type LoadUnit = "lb" | "kg";
export type DistanceUnit = "mi" | "km";

export const KG_PER_LB = 0.45359237;
export const KM_PER_MILE = 1.609344;
export const MM_PER_INCH = 25.4;
export const MAX_LOAD_LB = 80_000;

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
