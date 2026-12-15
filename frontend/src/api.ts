import type { PlaceSuggestion, TripPlanPayload, TripPlanResponse } from "./types";

export type PlanProgressStep = "routes" | "weather" | "risk";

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

export async function planTrip(
  payload: TripPlanPayload,
  onStep?: (step: PlanProgressStep) => void,
  signal?: AbortSignal
): Promise<TripPlanResponse> {
  const res = await fetch("/api/plan?stream=1", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/x-ndjson") || !res.body) {
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Failed to plan trip");
    }
    return data as TripPlanResponse;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: TripPlanResponse | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const msg = JSON.parse(trimmed);
      if (msg.step && onStep) {
        onStep(msg.step as PlanProgressStep);
      } else if (msg.error) {
        throw new Error(msg.error);
      } else if (msg.result) {
        finalResult = msg.result as TripPlanResponse;
      }
    }
  }

  if (!finalResult) {
    throw new Error("Incomplete response from trip planner");
  }
  return finalResult;
}
