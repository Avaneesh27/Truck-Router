import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpDown,
  Edit3,
  Info,
  Loader2,
  Navigation,
  Truck,
} from "lucide-react";
import { fetchPlaceSuggestions, planTrip } from "./api";
import { PlaceInput } from "./components/PlaceInput";
import { RouteCard } from "./components/RouteCard";
import { RouteMap } from "./components/RouteMap";
import type { PlaceSuggestion, TripPlanResponse } from "./types";
import {
  INTERVAL_OPTIONS,
  MAX_LOAD_LB,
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

  const [formCollapsed, setFormCollapsed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<TripPlanResponse | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [heatmapHour, setHeatmapHour] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(true);

  // Mobile draggable bottom sheet state: 'peek' | 'half' | 'full'
  const [sheetState, setSheetState] = useState<"peek" | "half" | "full">("half");
  const dragStartYRef = useRef<number | null>(null);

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setIsPlaying(false);
    try {
      let resolvedOrigin = origin;
      if (!resolvedOrigin && originText.trim().length >= 2) {
        const matches = await fetchPlaceSuggestions(originText);
        if (matches.length > 0) {
          resolvedOrigin = matches[0];
          setOrigin(resolvedOrigin);
        }
      }
      let resolvedDestination = destination;
      if (!resolvedDestination && destinationText.trim().length >= 2) {
        const matches = await fetchPlaceSuggestions(destinationText);
        if (matches.length > 0) {
          resolvedDestination = matches[0];
          setDestination(resolvedDestination);
        }
      }
      if (!resolvedOrigin || !resolvedDestination) {
        setError("Please enter a valid city or address for both origin and destination.");
        setLoading(false);
        return;
      }

      const result = await planTrip({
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
      });
      setPlan(result);
      setSelectedRouteId(result.recommendation.recommended_route_id);
      setHeatmapHour(0);
      setFormCollapsed(true);
      setSheetState(window.innerWidth <= 768 ? "peek" : "half");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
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

  return (
    <div className="map-app">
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
                  <input
                    id="departure-input"
                    type="datetime-local"
                    className="text-input compact-input"
                    value={departureTime}
                    onChange={(e) => setDepartureTime(e.target.value)}
                    required
                  />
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

              <button type="submit" className="submit-btn" disabled={loading}>
                {loading ? (
                  <>
                    <Loader2 size={16} className="spin" />
                    Planning Route...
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
            className={`results-sheet ${sheetState}`}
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

            <div className="results-scroll">
              {plan.recommendation.all_routes_unsafe && (
                <div className="banner danger">
                  <AlertTriangle size={16} />
                  <span>{plan.recommendation.reason}</span>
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
                    departureUtc={plan.departure_utc}
                    originTimeZone={plan.origin.timezone}
                    isRecommended={
                      route.route_id === plan.recommendation.recommended_route_id
                    }
                    recommendationReason={plan.recommendation.reason}
                    isSelected={route.route_id === selectedRouteId}
                    distanceUnit={distanceUnit}
                    onSelect={() => setSelectedRouteId(route.route_id)}
                  />
                ))}
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

export default App;
