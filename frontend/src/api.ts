import type { PlaceSuggestion, TripPlanPayload, TripPlanResponse } from "./types";

export async function fetchPlaceSuggestions(
  query: string,
  signal?: AbortSignal
): Promise<PlaceSuggestion[]> {
  if (query.trim().length < 2) return [];
  const res = await fetch(`/api/geocode?q=${encodeURIComponent(query.trim())}`, {
    signal,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "Failed to fetch place suggestions");
  }
  return data.suggestions ?? [];
}

export async function planTrip(payload: TripPlanPayload): Promise<TripPlanResponse> {
  const res = await fetch("/api/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "Failed to plan trip");
  }
  return data as TripPlanResponse;
}
