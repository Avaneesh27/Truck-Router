import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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
  kgToLb,
  lbToKg,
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

export function App() {
  const [origin, setOrigin] = useState<PlaceSuggestion | null>(null);
  const [destination, setDestination] = useState<PlaceSuggestion | null>(null);
  const [originText, setOriginText] = useState("");
  const [destinationText, setDestinationText] = useState("");
  const [departureTime, setDepartureTime] = useState<string>(defaultDepartureLocal);

  const [loadUnit, setLoadUnit] = useState<LoadUnit>("lb");
  const [loadValue, setLoadValue] = useState<number>(25000);
  const [distanceUnit, setDistanceUnit] = useState<DistanceUnit>("mi");
  const [intervalMiles, setIntervalMiles] = useState<10 | 25 | 50>(25);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<TripPlanResponse | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [heatmapHour, setHeatmapHour] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [sheetExpanded, setSheetExpanded] = useState(true);

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setHeatmapHour((prev) => (prev >= 48 ? 0 : prev + 1));
    }, 250);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  const maxLoadInUnit = loadUnit === "lb" ? MAX_LOAD_LB : lbToKg(MAX_LOAD_LB);
  const loadInLb = loadUnit === "lb" ? loadValue : kgToLb(loadValue);
  const grossDisplay =
    loadUnit === "lb"
      ? `${(loadInLb + 35000).toLocaleString()} lb`
      : `${lbToKg(loadInLb + 35000).toLocaleString()} kg`;

  const handleLoadUnitToggle = (nextUnit: LoadUnit) => {
    if (nextUnit === loadUnit) return;
    setLoadValue((prev) => (nextUnit === "kg" ? lbToKg(prev) : kgToLb(prev)));
    setLoadUnit(nextUnit);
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
        load_lb: Math.max(0, Math.min(MAX_LOAD_LB, loadInLb)),
        interval_miles: intervalMiles,
      });
      setPlan(result);
      setSelectedRouteId(result.recommendation.recommended_route_id);
      setHeatmapHour(0);
      setSheetExpanded(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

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
          <header className="app-header">
            <div className="brand">
              <Truck size={20} />
              <div>
                <h1>Weather-Aware Truck Router</h1>
                <p>Safest route by arrival weather, load &amp; travel time</p>
              </div>
            </div>
          </header>

          <form className="trip-form" onSubmit={handleSubmit}>
            <PlaceInput
              id="origin-input"
              label="Origin (city or address)"
              placeholder="e.g. Chicago, IL or Nagpur"
              value={origin}
              onChange={setOrigin}
              onTextChange={setOriginText}
            />
            <PlaceInput
              id="destination-input"
              label="Destination (city or address)"
              placeholder="e.g. Denver, CO or Mumbai"
              value={destination}
              onChange={setDestination}
              onTextChange={setDestinationText}
            />

            <div className="field-row">
              <div className="field-group">
                <label htmlFor="departure-input" className="field-label">
                  Departure (Origin TZ)
                </label>
                <input
                  id="departure-input"
                  type="datetime-local"
                  className="text-input"
                  value={departureTime}
                  onChange={(e) => setDepartureTime(e.target.value)}
                  required
                />
              </div>

              <div className="field-group">
                <div className="label-split">
                  <span className="field-label">Interval</span>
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
                      {distanceUnit === "km" ? opt.kmLabel : opt.miLabel}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="field-group">
              <div className="label-split">
                <div className="label-with-unit">
                  <label htmlFor="load-input" className="field-label">
                    Cargo Load ({loadUnit})
                  </label>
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
                <span className="gross-hint">Gross: {grossDisplay}</span>
              </div>
              <div className="load-controls">
                <input
                  type="range"
                  min={0}
                  max={maxLoadInUnit}
                  step={loadUnit === "lb" ? 1000 : 500}
                  value={loadValue}
                  onChange={(e) => setLoadValue(Number(e.target.value))}
                  aria-label="Cargo load weight slider"
                  className="load-slider"
                />
                <input
                  id="load-input"
                  type="number"
                  min={0}
                  max={maxLoadInUnit}
                  step={loadUnit === "lb" ? 500 : 250}
                  value={loadValue}
                  onChange={(e) =>
                    setLoadValue(
                      Math.max(0, Math.min(maxLoadInUnit, Number(e.target.value) || 0))
                    )
                  }
                  className="text-input load-number"
                />
              </div>
            </div>

            <button type="submit" className="submit-btn" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 size={17} className="spin" />
                  Evaluating Routes &amp; Weather...
                </>
              ) : (
                <>
                  <Navigation size={17} />
                  Find Safest Route
                </>
              )}
            </button>
          </form>

          {error && (
            <div className="banner error" role="alert">
              <AlertTriangle size={18} />
              <span>{error}</span>
            </div>
          )}
        </section>

        {plan && (
          <section
            className={`results-sheet ${sheetExpanded ? "expanded" : "collapsed"}`}
            aria-label="Route comparison"
          >
            <button
              type="button"
              className="sheet-handle"
              onClick={() => setSheetExpanded((v) => !v)}
              aria-label={sheetExpanded ? "Collapse routes" : "Expand routes"}
            >
              <span className="sheet-grip" />
              <span className="sheet-title">
                {plan.routes.length} Route{plan.routes.length === 1 ? "" : "s"} Found
                {sheetExpanded ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
              </span>
            </button>

            <div className="results-scroll">
              <div
                className={`banner ${
                  plan.recommendation.all_routes_unsafe ? "danger" : "success"
                }`}
              >
                {plan.recommendation.all_routes_unsafe ? (
                  <AlertTriangle size={18} />
                ) : (
                  <CheckCircle2 size={18} />
                )}
                <span>{plan.recommendation.reason}</span>
              </div>

              {plan.routing_notice && (
                <div className="banner info">
                  <Info size={18} />
                  <span>{plan.routing_notice}</span>
                </div>
              )}

              <div className="route-cards-list">
                {plan.routes.map((route, idx) => (
                  <RouteCard
                    key={route.route_id}
                    route={route}
                    rank={idx + 1}
                    isRecommended={
                      route.route_id === plan.recommendation.recommended_route_id
                    }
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
