import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, Navigation, Truck } from "lucide-react";
import { fetchPlaceSuggestions, planTrip } from "./api";
import { PlaceInput } from "./components/PlaceInput";
import { RouteCard } from "./components/RouteCard";
import { RouteMap } from "./components/RouteMap";
import type { PlaceSuggestion, TripPlanResponse } from "./types";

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
  const [loadLb, setLoadLb] = useState<number>(25000);
  const [intervalMiles, setIntervalMiles] = useState<10 | 25 | 50>(25);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<TripPlanResponse | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [heatmapHour, setHeatmapHour] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setHeatmapHour((prev) => (prev >= 48 ? 0 : prev + 1));
    }, 250);
    return () => window.clearInterval(id);
  }, [isPlaying]);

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
        setError("Could not find a matching origin or destination. Please enter a valid city or address.");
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
        load_lb: loadLb,
        interval_miles: intervalMiles,
      });
      setPlan(result);
      setSelectedRouteId(result.recommendation.recommended_route_id);
      setHeatmapHour(0);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <header className="app-header">
          <div className="brand">
            <Truck size={22} />
            <div>
              <h1>Weather-Aware Truck Router</h1>
              <p>Safest route by arrival weather, load &amp; travel time</p>
            </div>
          </div>
        </header>

        <form className="trip-form" onSubmit={handleSubmit}>
          <PlaceInput
            id="origin-input"
            label="Origin"
            placeholder="e.g. Chicago, IL"
            value={origin}
            onChange={setOrigin}
            onTextChange={setOriginText}
          />
          <PlaceInput
            id="destination-input"
            label="Destination"
            placeholder="e.g. Denver, CO"
            value={destination}
            onChange={setDestination}
            onTextChange={setDestinationText}
          />

          <div className="field-row">
            <div className="field-group">
              <label htmlFor="departure-input" className="field-label">
                Departure (Origin Local Time)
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
              <label className="field-label">Checkpoint Interval</label>
              <div className="segmented">
                {([10, 25, 50] as const).map((val) => (
                  <button
                    key={val}
                    type="button"
                    className={`seg-btn ${intervalMiles === val ? "active" : ""}`}
                    onClick={() => setIntervalMiles(val)}
                  >
                    {val} mi
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="field-group">
            <div className="label-split">
              <label htmlFor="load-input" className="field-label">
                Cargo Load Weight (lb)
              </label>
              <span className="gross-hint">
                Gross: {(loadLb + 35000).toLocaleString()} lb
              </span>
            </div>
            <div className="load-controls">
              <input
                type="range"
                min={0}
                max={80000}
                step={1000}
                value={loadLb}
                onChange={(e) => setLoadLb(Number(e.target.value))}
                aria-label="Cargo load weight slider"
                className="load-slider"
              />
              <input
                id="load-input"
                type="number"
                min={0}
                max={80000}
                step={500}
                value={loadLb}
                onChange={(e) =>
                  setLoadLb(Math.max(0, Math.min(80000, Number(e.target.value) || 0)))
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

        {!plan && !loading && !error && (
          <div className="empty-state">
            <p>
              Enter an origin, destination, departure time, and cargo weight to compare up
              to three routes with checkpoint weather risk and a 48-hour corridor heatmap.
            </p>
          </div>
        )}

        {plan && (
          <section className="results-section" aria-label="Route comparison">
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
                  onSelect={() => setSelectedRouteId(route.route_id)}
                />
              ))}
            </div>
          </section>
        )}
      </aside>

      <main className="map-pane">
        <RouteMap
          plan={plan}
          selectedRouteId={selectedRouteId}
          heatmapHour={heatmapHour}
          isPlaying={isPlaying}
          onHourChange={(h) => {
            setIsPlaying(false);
            setHeatmapHour(h);
          }}
          onTogglePlay={() => setIsPlaying((p) => !p)}
        />
      </main>
    </div>
  );
}

export default App;
