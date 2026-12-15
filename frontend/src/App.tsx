import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Edit3,
  Info,
  Loader2,
  Navigation,
  Truck,
} from "lucide-react";
import { fetchPlaceSuggestions, planTrip, type PlanProgressStep } from "./api";
import { DateTimePicker } from "./components/DateTimePicker";
import { PlanLoader } from "./components/loader/PlanLoader";
import { PlaceInput } from "./components/PlaceInput";
import { RouteCard } from "./components/RouteCard";
import { RouteMap } from "./components/RouteMap";
import type { PlaceSuggestion, TripPlanResponse } from "./types";
import {
  INTERVAL_OPTIONS,
  MAX_LOAD_LB,
  formatShortRecommendation,
  kgToLbExact,
  lbToKg,
  lbToKgExact,
  type DistanceUnit,
  type LoadUnit,
} from "./units";

function defaultDepartureLocal(): string {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  now.setHours(now.getHours() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(
    now.getHours()
  )}:00`;
}

function shortPlace(label: string): string {
  return label.split(",")[0]?.trim() || label;
}

const STEP_LABELS: Record<PlanProgressStep, string> = {
  routes: "1/3 Fetching routes...",
  weather: "2/3 Fetching weather...",
  risk: "3/3 Scoring risk...",
};

export function App() {
  const [origin, setOrigin] = useState<PlaceSuggestion | null>(null);
  const [destination, setDestination] = useState<PlaceSuggestion | null>(null);
  const [originText, setOriginText] = useState("");
  const [destinationText, setDestinationText] = useState("");
  const [departureTime, setDepartureTime] = useState<string>(defaultDepartureLocal);

  const [loadUnit, setLoadUnit] = useState<LoadUnit>("lb");
  const [loadLb, setLoadLb] = useState<number>(25000);
  const [distanceUnit, setDistanceUnit] = useState<DistanceUnit>("mi");
  const [intervalMiles, setIntervalMiles] = useState<10 | 25 | 50>(25);

  const [showIntro, setShowIntro] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  const [formCollapsed, setFormCollapsed] = useState(false);
  const [resultsCollapsed, setResultsCollapsed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progressStep, setProgressStep] = useState<PlanProgressStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<TripPlanResponse | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [heatmapHour, setHeatmapHour] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(true);

  const [sheetState, setSheetState] = useState<"peek" | "half" | "full">("peek");
  const dragStartYRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!showIntro) return;
    const t = window.setTimeout(() => setShowIntro(false), 1200);
    return () => window.clearTimeout(t);
  }, [showIntro]);

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setHeatmapHour((prev) => (prev >= 48 ? 0 : prev + 1));
    }, 250);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  const maxLoadInUnit = loadUnit === "lb" ? MAX_LOAD_LB : lbToKg(MAX_LOAD_LB);
  const displayLoadValue =
    loadUnit === "lb" ? Math.round(loadLb) : Math.round(lbToKgExact(loadLb));
  const grossDisplay =
    loadUnit === "lb"
      ? `${Math.round(loadLb + 35000).toLocaleString()} lb`
      : `${lbToKg(loadLb + 35000).toLocaleString()} kg`;

  const handleLoadUnitToggle = (nextUnit: LoadUnit) => {
    if (nextUnit === loadUnit) return;
    setLoadUnit(nextUnit);
  };

  const handleLoadInputChange = (rawDisplayVal: number) => {
    const clampedDisplay = Math.max(0, Math.min(maxLoadInUnit, rawDisplayVal || 0));
    setLoadLb(loadUnit === "lb" ? clampedDisplay : kgToLbExact(clampedDisplay));
  };

  const handleSwapPlaces = () => {
    setOrigin(destination);
    setDestination(origin);
    setOriginText(destinationText);
    setDestinationText(originText);
  };

  const handleCancelPlan = () => {
    abortRef.current?.abort();
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setProgressStep("routes");
    setError(null);
    setIsPlaying(false);
    try {
      let resolvedOrigin = origin;
      if (!resolvedOrigin && originText.trim().length >= 2) {
        const matches = await fetchPlaceSuggestions(originText, controller.signal);
        if (matches.length > 0) {
          resolvedOrigin = matches[0];
          setOrigin(resolvedOrigin);
        }
      }
      let resolvedDestination = destination;
      if (!resolvedDestination && destinationText.trim().length >= 2) {
        const matches = await fetchPlaceSuggestions(destinationText, controller.signal);
        if (matches.length > 0) {
          resolvedDestination = matches[0];
          setDestination(resolvedDestination);
        }
      }
      if (!resolvedOrigin || !resolvedDestination) {
        setError("Please enter a valid city or address for both origin and destination.");
        setLoading(false);
        setProgressStep(null);
        return;
      }

      const result = await planTrip(
        {
          origin: {
            lat: resolvedOrigin.lat,
            lon: resolvedOrigin.lon,
            label: resolvedOrigin.label,
          },
          destination: {
            lat: resolvedDestination.lat,
            lon: resolvedDestination.lon,
            label: resolvedDestination.label,
          },
          departure_time: departureTime,
          load_lb: Math.max(0, Math.min(MAX_LOAD_LB, loadLb)),
          interval_miles: intervalMiles,
        },
        (step) => setProgressStep(step),
        controller.signal
      );
      setPlan(result);
      setSelectedRouteId(result.recommendation.recommended_route_id);
      setHeatmapHour(0);
      setFormCollapsed(true);
      setResultsCollapsed(false);
      setSheetState(window.innerWidth <= 768 ? "peek" : "half");
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setError((err as Error).message);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
        setProgressStep(null);
      }
    }
  };

  const handleSheetPointerDown = (e: React.PointerEvent) => {
    dragStartYRef.current = e.clientY;
  };

  const handleSheetPointerUp = (e: React.PointerEvent) => {
    if (dragStartYRef.current === null) return;
    const dy = e.clientY - dragStartYRef.current;
    dragStartYRef.current = null;
    if (Math.abs(dy) < 12) {
      setSheetState((s) => (s === "peek" ? "half" : s === "half" ? "full" : "peek"));
    } else if (dy < -25) {
      setSheetState((s) => (s === "peek" ? "half" : "full"));
    } else if (dy > 25) {
      setSheetState((s) => (s === "full" ? "half" : "peek"));
    }
  };

  const activeIntervalLabel =
    INTERVAL_OPTIONS.find((o) => o.miles === intervalMiles)?.[
      distanceUnit === "km" ? "kmLabel" : "miLabel"
    ] ?? `${intervalMiles} mi`;

  const shortReason = plan
    ? formatShortRecommendation(
        plan.routes,
        plan.recommendation.recommended_route_id,
        plan.recommendation.all_routes_unsafe,
        distanceUnit
      )
    : "";

  return (
    <div className="map-app">
      {showIntro && (
        <div className="intro-pill" aria-hidden="true">
          <div className="intro-track">
            <svg width="180" height="24" viewBox="0 0 180 24" fill="none">
              <path
                d="M8 16 C 55 4, 125 20, 172 10"
                stroke="#93c5fd"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray="6 4"
              />
            </svg>
            <div className="intro-truck">
              <Truck size={18} />
            </div>
          </div>
          <span>Weather-Aware Truck Router</span>
        </div>
      )}

      <div className="fullscreen-map">
        <RouteMap
          origin={origin}
          destination={destination}
          plan={plan}
          selectedRouteId={selectedRouteId}
          distanceUnit={distanceUnit}
          heatmapHour={heatmapHour}
          isPlaying={isPlaying}
          showHeatmap={showHeatmap}
          onToggleHeatmap={() => setShowHeatmap((v) => !v)}
          onSelectRoute={setSelectedRouteId}
          onHourChange={(h) => {
            setIsPlaying(false);
            setHeatmapHour(h);
          }}
          onTogglePlay={() => setIsPlaying((p) => !p)}
        />
      </div>

      <PlanLoader
        loading={loading}
        progressStep={progressStep}
        error={error}
        plan={plan}
        origin={origin}
        destination={destination}
        intervalMiles={intervalMiles}
        distanceUnit={distanceUnit}
        onCancel={handleCancelPlan}
        onRetry={() => handleSubmit()}
      />

      <div className="floating-left">
        <section className="search-card" aria-label="Trip planner">
          {formCollapsed && plan ? (
            <div className="collapsed-bar">
              <div className="collapsed-summary">
                <Truck size={16} className="brand-icon" />
                <span className="collapsed-text">
                  {shortPlace(plan.origin.label)} → {shortPlace(plan.destination.label)} ·{" "}
                  {displayLoadValue.toLocaleString()} {loadUnit} · {activeIntervalLabel}
                </span>
              </div>
              <button
                type="button"
                className="edit-btn"
                onClick={() => setFormCollapsed(false)}
              >
                <Edit3 size={14} />
                Edit
              </button>
            </div>
          ) : (
            <form className="trip-form" onSubmit={handleSubmit}>
              <div className="search-header">
                <Truck size={18} className="brand-icon" />
                <h1>Weather-Aware Truck Router</h1>
              </div>

              <div className="od-row">
                <div className="od-connector" aria-hidden="true">
                  <span className="od-dot" />
                  <span className="od-line" />
                  <span className="od-pin" />
                </div>
                <div className="od-inputs">
                  <PlaceInput
                    id="origin-input"
                    ariaLabel="Origin city or address"
                    placeholder="Origin city or address"
                    value={origin}
                    onChange={setOrigin}
                    onTextChange={setOriginText}
                  />
                  <PlaceInput
                    id="destination-input"
                    ariaLabel="Destination city or address"
                    placeholder="Destination city or address"
                    value={destination}
                    onChange={setDestination}
                    onTextChange={setDestinationText}
                  />
                </div>
                <button
                  type="button"
                  className="swap-btn"
                  onClick={handleSwapPlaces}
                  aria-label="Swap origin and destination"
                  title="Swap origin and destination"
                >
                  <ArrowUpDown size={16} />
                </button>
              </div>

              <div className="compact-meta-row">
                <div className="meta-cell">
                  <label htmlFor="departure-input" className="meta-label">
                    Departure
                  </label>
                  <DateTimePicker
                    id="departure-input"
                    value={departureTime}
                    onChange={setDepartureTime}
                  />
                </div>

                <div className="meta-cell">
                  <div className="meta-label-row">
                    <span className="meta-label">Interval</span>
                    <div className="unit-toggle" role="group" aria-label="Distance unit">
                      <button
                        type="button"
                        className={`unit-btn ${distanceUnit === "mi" ? "active" : ""}`}
                        onClick={() => setDistanceUnit("mi")}
                      >
                        mi
                      </button>
                      <button
                        type="button"
                        className={`unit-btn ${distanceUnit === "km" ? "active" : ""}`}
                        onClick={() => setDistanceUnit("km")}
                      >
                        km
                      </button>
                    </div>
                  </div>
                  <div className="segmented">
                    {INTERVAL_OPTIONS.map((opt) => (
                      <button
                        key={opt.miles}
                        type="button"
                        className={`seg-btn ${intervalMiles === opt.miles ? "active" : ""}`}
                        onClick={() => setIntervalMiles(opt.miles)}
                      >
                        {distanceUnit === "km"
                          ? opt.kmLabel.replace(" km", "")
                          : opt.miLabel.replace(" mi", "")}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="load-slider-row">
                <div className="meta-label-row">
                  <label htmlFor="load-input" className="meta-label">
                    Cargo Load ({loadUnit})
                  </label>
                  <span className="gross-hint">Gross: {grossDisplay}</span>
                  <div className="unit-toggle" role="group" aria-label="Load weight unit">
                    <button
                      type="button"
                      className={`unit-btn ${loadUnit === "lb" ? "active" : ""}`}
                      onClick={() => handleLoadUnitToggle("lb")}
                    >
                      lb
                    </button>
                    <button
                      type="button"
                      className={`unit-btn ${loadUnit === "kg" ? "active" : ""}`}
                      onClick={() => handleLoadUnitToggle("kg")}
                    >
                      kg
                    </button>
                  </div>
                </div>
                <div className="load-controls">
                  <input
                    type="range"
                    min={0}
                    max={maxLoadInUnit}
                    step={loadUnit === "lb" ? 1000 : 500}
                    value={displayLoadValue}
                    onChange={(e) => handleLoadInputChange(Number(e.target.value))}
                    aria-label="Cargo load weight slider"
                    className="load-slider"
                  />
                  <input
                    id="load-input"
                    type="number"
                    min={0}
                    max={maxLoadInUnit}
                    step={loadUnit === "lb" ? 500 : 250}
                    value={displayLoadValue}
                    onChange={(e) => handleLoadInputChange(Number(e.target.value))}
                    className="text-input compact-input load-number"
                  />
                </div>
              </div>

              <button type="submit" className="submit-btn" disabled={loading}>
                {loading ? (
                  <>
                    <Loader2 size={16} className="spin" />
                    {progressStep ? STEP_LABELS[progressStep] : "Planning..."}
                  </>
                ) : (
                  <>
                    <Navigation size={16} />
                    Find Safest Route
                  </>
                )}
              </button>
            </form>
          )}

          {error && (
            <div className="banner error" role="alert">
              <AlertTriangle size={16} />
              <span>{error}</span>
            </div>
          )}
        </section>

        {loading && (
          <section className="results-sheet half" aria-label="Loading routes">
            <div className="results-header-bar">
              <span className="results-count-title">
                {progressStep ? STEP_LABELS[progressStep] : "Planning..."}
              </span>
              <div className="step-pills">
                {(["routes", "weather", "risk"] as const).map((s) => (
                  <span
                    key={s}
                    className={`step-pill ${progressStep === s ? "active" : ""}`}
                  >
                    {s}
                  </span>
                ))}
              </div>
            </div>
            <div className="results-scroll">
              {[0, 1, 2].map((i) => (
                <div key={i} className="skeleton-card">
                  <div className="skeleton-line lg" />
                  <div className="skeleton-line sm" />
                  <div className="skeleton-bar" />
                </div>
              ))}
            </div>
          </section>
        )}

        {!loading && plan && (
          <section
            className={`results-sheet ${sheetState} ${
              resultsCollapsed ? "desktop-collapsed" : ""
            }`}
            aria-label="Route comparison"
          >
            <div
              className="sheet-handle"
              role="button"
              tabIndex={0}
              aria-label="Drag or tap to resize route results"
              onPointerDown={handleSheetPointerDown}
              onPointerUp={handleSheetPointerUp}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  setSheetState((s) => (s === "peek" ? "half" : "peek"));
                }
              }}
            >
              <span className="sheet-grip" />
              <span className="sheet-title">
                {plan.routes.length} Route{plan.routes.length === 1 ? "" : "s"}
              </span>
            </div>

            <div className="results-header-bar">
              <div className="results-header-meta">
                <span className="results-count-title">
                  {plan.routes.length} Route{plan.routes.length === 1 ? "" : "s"}
                </span>
                {plan.data_sources && plan.data_sources.length > 0 && (
                  <div className="source-badges">
                    {plan.data_sources.map((src) => (
                      <span key={src} className="source-badge">
                        {src}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="collapse-results-btn"
                onClick={() => setResultsCollapsed((v) => !v)}
                aria-label={resultsCollapsed ? "Expand routes" : "Collapse routes"}
              >
                {resultsCollapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
              </button>
            </div>

            {!resultsCollapsed && (
              <div className="results-scroll">
                {plan.recommendation.all_routes_unsafe && (
                  <div className="banner danger">
                    <AlertTriangle size={16} />
                    <span>{shortReason}</span>
                  </div>
                )}

                {plan.routing_notice && (
                  <div className="banner info">
                    <Info size={16} />
                    <span>{plan.routing_notice}</span>
                  </div>
                )}

                <div className="route-cards-list">
                  {plan.routes.map((route) => (
                    <RouteCard
                      key={route.route_id}
                      route={route}
                      originShort={shortPlace(plan.origin.label)}
                      destinationShort={shortPlace(plan.destination.label)}
                      departureUtc={plan.departure_utc}
                      originTimeZone={plan.origin.timezone}
                      isRecommended={
                        route.route_id === plan.recommendation.recommended_route_id
                      }
                      shortReason={shortReason}
                      isSelected={route.route_id === selectedRouteId}
                      distanceUnit={distanceUnit}
                      onSelect={() => setSelectedRouteId(route.route_id)}
                    />
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

export default App;
