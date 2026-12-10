import { useEffect, useMemo, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { Layers, Pause, Play } from "lucide-react";
import {
  RISK_HEX,
  RISK_META,
  type PlaceSuggestion,
  type RiskLevel,
  type TripPlanResponse,
} from "../types";
import {
  formatDistance,
  formatPrecip,
  formatWind,
  type DistanceUnit,
} from "../units";

maplibregl.setWorkerUrl(workerUrl);

interface RouteMapProps {
  origin: PlaceSuggestion | null;
  destination: PlaceSuggestion | null;
  plan: TripPlanResponse | null;
  selectedRouteId: string | null;
  distanceUnit: DistanceUnit;
  heatmapHour: number;
  isPlaying: boolean;
  showHeatmap: boolean;
  onToggleHeatmap: () => void;
  onSelectRoute: (routeId: string) => void;
  onHourChange: (hour: number) => void;
  onTogglePlay: () => void;
}

const BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/positron";
const SLIDER_TICKS = [0, 12, 24, 36, 48] as const;

function buildHeatmapColorExpr(hour: number): maplibregl.ExpressionSpecification {
  return [
    "match",
    ["get", `h${hour}`],
    0,
    RISK_HEX[0],
    1,
    RISK_HEX[1],
    2,
    RISK_HEX[2],
    3,
    RISK_HEX[3],
    4,
    RISK_HEX[4],
    "rgba(0,0,0,0)",
  ];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function createRedPinElement(roleLabel: string): HTMLDivElement {
  const wrapper = document.createElement("div");
  wrapper.className = "red-pin-marker";
  wrapper.setAttribute("aria-label", roleLabel);
  wrapper.innerHTML = `
    <div class="red-pin-drop">
      <svg width="28" height="38" viewBox="0 0 28 38" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M14 0C6.268 0 0 6.268 0 14C0 24.5 14 38 14 38C14 38 28 24.5 28 14C28 6.268 21.732 0 14 0Z" fill="#dc2626"/>
        <path d="M14 1C6.82 1 1 6.82 1 14C1 23.4 12.6 35.4 14 36.8C15.4 35.4 27 23.4 27 14C27 6.82 21.18 1 14 1Z" stroke="#991b1b" stroke-width="1.2"/>
        <circle cx="14" cy="14" r="5.5" fill="#ffffff"/>
      </svg>
    </div>
  `;
  return wrapper;
}

export function RouteMap({
  origin,
  destination,
  plan,
  selectedRouteId,
  distanceUnit,
  heatmapHour,
  isPlaying,
  showHeatmap,
  onToggleHeatmap,
  onSelectRoute,
  onHourChange,
  onTogglePlay,
}: RouteMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const originMarkerRef = useRef<maplibregl.Marker | null>(null);
  const destMarkerRef = useRef<maplibregl.Marker | null>(null);
  const mapReadyRef = useRef(false);
  const distanceUnitRef = useRef<DistanceUnit>(distanceUnit);
  const onSelectRouteRef = useRef(onSelectRoute);

  distanceUnitRef.current = distanceUnit;
  onSelectRouteRef.current = onSelectRoute;

  const sliderSourceLabel = plan?.heatmap.hour_sources?.[heatmapHour] ?? "";

  const forecastTimeLabel = useMemo(() => {
    if (!plan) return "";
    const base = new Date(plan.departure_utc);
    const target = new Date(base.getTime() + heatmapHour * 3600 * 1000);
    return target.toLocaleString("en-GB", {
      timeZone: plan.origin.timezone,
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  }, [plan, heatmapHour]);

  // Initialize MapLibre once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: BASEMAP_STYLE,
      center: [-96.0, 39.5],
      zoom: 3.8,
    });
    map.addControl(new maplibregl.NavigationControl(), "top-right");

    map.on("load", () => {
      // Place heatmap below roads and labels
      const styleLayers = map.getStyle().layers ?? [];
      const firstRoadOrLabel = styleLayers.find(
        (l) =>
          l.type === "symbol" ||
          /road|highway|street|bridge|tunnel|rail|transportation/i.test(l.id)
      );

      map.addSource("heatmap-src", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer(
        {
          id: "weather-heatmap-circles",
          type: "circle",
          source: "heatmap-src",
          paint: {
            "circle-radius": [
              "interpolate",
              ["exponential", 2],
              ["zoom"],
              3,
              24,
              5,
              48,
              7,
              88,
              9,
              140,
            ],
            "circle-blur": 1.15,
            "circle-opacity": 0.30,
            "circle-color": buildHeatmapColorExpr(0),
          },
        },
        firstRoadOrLabel?.id
      );

      map.addSource("routes-src", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "routes-alt",
        type: "line",
        source: "routes-src",
        filter: ["==", ["get", "is_highlighted"], false],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#64748b",
          "line-width": 4.5,
          "line-opacity": 0.72,
        },
      });
      map.addLayer({
        id: "routes-main-casing",
        type: "line",
        source: "routes-src",
        filter: ["==", ["get", "is_highlighted"], true],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#ffffff",
          "line-width": 9,
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "routes-main",
        type: "line",
        source: "routes-src",
        filter: ["==", ["get", "is_highlighted"], true],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#2563eb",
          "line-width": 6,
          "line-opacity": 0.98,
        },
      });

      map.addSource("checkpoints-src", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "checkpoints-layer",
        type: "circle",
        source: "checkpoints-src",
        paint: {
          "circle-radius": 5.5,
          "circle-color": [
            "match",
            ["get", "risk_level"],
            0,
            RISK_HEX[0],
            1,
            RISK_HEX[1],
            2,
            RISK_HEX[2],
            3,
            RISK_HEX[3],
            4,
            RISK_HEX[4],
            "#64748b",
          ],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.6,
          "circle-opacity": 1.0,
        },
      });

      map.on("mouseenter", "routes-alt", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "routes-alt", () => {
        map.getCanvas().style.cursor = "";
      });
      map.on("click", "routes-alt", (e: maplibregl.MapLayerMouseEvent) => {
        const feat = e.features?.[0];
        const rid = feat?.properties?.route_id;
        if (typeof rid === "string") {
          onSelectRouteRef.current(rid);
        }
      });

      map.on("mouseenter", "checkpoints-layer", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "checkpoints-layer", () => {
        map.getCanvas().style.cursor = "";
      });

      map.on("click", "checkpoints-layer", (e: maplibregl.MapLayerMouseEvent) => {
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== "Point") return;
        const p = feat.properties ?? {};
        const coords = feat.geometry.coordinates as [number, number];
        const lvl = Number(p.risk_level) as RiskLevel;
        const meta = RISK_META[lvl] ?? RISK_META[0];
        const unit = distanceUnitRef.current;

        const html = `
          <div class="cp-popup">
            <div class="cp-popup-header">
              <strong>${escapeHtml(formatDistance(Number(p.mile_marker), unit))}</strong>
              <span class="cp-badge" style="color:${meta.color};background:${meta.bg};border:1px solid ${meta.border};">
                ${lvl} ${escapeHtml(String(p.risk_label))}
              </span>
            </div>
            <div class="cp-meta">${escapeHtml(String(p.route_name))}</div>
            <div class="cp-grid">
              <div><span>Local ETA</span><strong>${escapeHtml(String(p.eta_local))}</strong></div>
              <div><span>Wind</span><strong>${escapeHtml(formatWind(Number(p.wind_mph), unit))}</strong></div>
              <div><span>Gusts</span><strong>${escapeHtml(formatWind(Number(p.gusts_mph), unit))}</strong></div>
              <div><span>Rain</span><strong>${escapeHtml(formatPrecip(Number(p.rain_in_hr), unit))}</strong></div>
              <div><span>Snow</span><strong>${escapeHtml(formatPrecip(Number(p.snow_in_hr), unit))}</strong></div>
            </div>
            <div class="cp-rule">Rule: ${escapeHtml(String(p.rule))}</div>
            <div class="cp-source">Source: ${escapeHtml(String(p.source_label || "Forecast"))}</div>
          </div>
        `;

        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ offset: 12 })
          .setLngLat(coords)
          .setHTML(html)
          .addTo(map);
      });

      mapReadyRef.current = true;
    });

    mapRef.current = map;
    return () => {
      originMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      popupRef.current?.remove();
      map.remove();
      mapRef.current = null;
      mapReadyRef.current = false;
    };
  }, []);

  // Drop animated red pins and pan/fit map when origin or destination is selected
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    originMarkerRef.current?.remove();
    originMarkerRef.current = null;
    if (origin) {
      originMarkerRef.current = new maplibregl.Marker({
        element: createRedPinElement(`Origin: ${origin.label}`),
        anchor: "bottom",
      })
        .setLngLat([origin.lon, origin.lat])
        .addTo(map);
    }

    destMarkerRef.current?.remove();
    destMarkerRef.current = null;
    if (destination) {
      destMarkerRef.current = new maplibregl.Marker({
        element: createRedPinElement(`Destination: ${destination.label}`),
        anchor: "bottom",
      })
        .setLngLat([destination.lon, destination.lat])
        .addTo(map);
    }

    const isDesktop = window.innerWidth > 768;
    const padding = isDesktop
      ? { top: 72, bottom: 110, left: 420, right: 64 }
      : { top: 200, bottom: 210, left: 40, right: 40 };

    if (origin && destination) {
      const bounds = new maplibregl.LngLatBounds()
        .extend([origin.lon, origin.lat])
        .extend([destination.lon, destination.lat]);
      map.fitBounds(bounds, { padding, maxZoom: 11, duration: 700 });
    } else if (origin) {
      map.flyTo({ center: [origin.lon, origin.lat], zoom: 9, duration: 650 });
    } else if (destination) {
      map.flyTo({ center: [destination.lon, destination.lat], zoom: 9, duration: 650 });
    }
  }, [origin, destination]);

  // Update GeoJSON sources when plan or selected route changes (checkpoints on selected route only)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applyData = () => {
      const heatmapSrc = map.getSource("heatmap-src") as maplibregl.GeoJSONSource | undefined;
      const routesSrc = map.getSource("routes-src") as maplibregl.GeoJSONSource | undefined;
      const cpSrc = map.getSource("checkpoints-src") as maplibregl.GeoJSONSource | undefined;
      if (!heatmapSrc || !routesSrc || !cpSrc) return;

      if (!plan) {
        heatmapSrc.setData({ type: "FeatureCollection", features: [] });
        routesSrc.setData({ type: "FeatureCollection", features: [] });
        cpSrc.setData({ type: "FeatureCollection", features: [] });
        return;
      }

      const activeId = selectedRouteId ?? plan.recommendation.recommended_route_id;

      heatmapSrc.setData(plan.heatmap);

      routesSrc.setData({
        type: "FeatureCollection",
        features: plan.routes.map((r) => ({
          type: "Feature",
          geometry: r.geometry,
          properties: {
            route_id: r.route_id,
            is_highlighted: r.route_id === activeId,
          },
        })),
      });

      const selectedRoute = plan.routes.find((r) => r.route_id === activeId);
      const cpFeatures = (selectedRoute ? [selectedRoute] : []).flatMap((r) =>
        r.checkpoints.map((cp) => ({
          type: "Feature" as const,
          geometry: {
            type: "Point" as const,
            coordinates: [cp.lon, cp.lat] as [number, number],
          },
          properties: {
            route_id: r.route_id,
            route_name: r.name,
            mile_marker: cp.mile_marker,
            eta_local: cp.eta_local,
            wind_mph: cp.wind_mph,
            gusts_mph: cp.gusts_mph,
            rain_in_hr: cp.rain_in_hr,
            snow_in_hr: cp.snow_in_hr,
            risk_level: cp.risk_level,
            risk_label: cp.risk_label,
            rule: cp.rule,
            source_label: cp.source_label,
          },
        }))
      );
      cpSrc.setData({ type: "FeatureCollection", features: cpFeatures });
    };

    if (mapReadyRef.current) {
      applyData();
    } else {
      map.once("load", applyData);
    }
  }, [plan, selectedRouteId]);

  // Fit bounds when a new plan arrives
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !plan || plan.routes.length === 0) return;

    const fit = () => {
      const bounds = new maplibregl.LngLatBounds();
      for (const r of plan.routes) {
        for (const coord of r.geometry.coordinates) {
          bounds.extend(coord);
        }
      }
      if (!bounds.isEmpty()) {
        const isDesktop = window.innerWidth > 768;
        const padding = isDesktop
          ? { top: 72, bottom: 115, left: 420, right: 64 }
          : { top: 180, bottom: 260, left: 32, right: 32 };
        map.fitBounds(bounds, { padding, duration: 550 });
      }
    };

    if (mapReadyRef.current) fit();
    else map.once("load", fit);
  }, [plan]);

  // Update ONLY the paint expression when the 0-48h slider moves
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReadyRef.current) return;
    if (map.getLayer("weather-heatmap-circles")) {
      map.setPaintProperty("weather-heatmap-circles", "circle-color", buildHeatmapColorExpr(heatmapHour));
    }
  }, [heatmapHour]);

  // Toggle heatmap visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReadyRef.current) return;
    if (map.getLayer("weather-heatmap-circles")) {
      map.setLayoutProperty(
        "weather-heatmap-circles",
        "visibility",
        showHeatmap ? "visible" : "none"
      );
    }
  }, [showHeatmap]);

  return (
    <div className="map-wrapper">
      <div ref={mapContainerRef} className="map-canvas" />

      <div className="top-right-bar">
        <div className="legend-pill" aria-label="Risk level legend">
          {([0, 1, 2, 3, 4] as RiskLevel[]).map((lvl) => (
            <span key={lvl} className="legend-item">
              <span className="legend-dot" style={{ backgroundColor: RISK_HEX[lvl] }} />
              <span>{RISK_META[lvl].label}</span>
            </span>
          ))}
        </div>

        {plan && (
          <button
            type="button"
            className={`heatmap-toggle-btn ${showHeatmap ? "active" : ""}`}
            onClick={onToggleHeatmap}
            aria-pressed={showHeatmap}
          >
            <Layers size={14} />
            Heatmap: {showHeatmap ? "On" : "Off"}
          </button>
        )}
      </div>

      {plan && (
        <div className="slider-bar">
          <button
            type="button"
            className="play-btn"
            onClick={onTogglePlay}
            aria-label={isPlaying ? "Pause forecast animation" : "Play forecast animation"}
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <div className="slider-meta">
            <div className="slider-labels">
              <span className="slider-offset">+{heatmapHour} h</span>
              <span className="slider-datetime">{forecastTimeLabel}</span>
            </div>
            {sliderSourceLabel && (
              <div className="slider-source-label">{sliderSourceLabel}</div>
            )}
            <input
              type="range"
              min={0}
              max={48}
              step={1}
              value={heatmapHour}
              onChange={(e) => onHourChange(Number(e.target.value))}
              aria-label="Forecast hour slider (0 to 48 hours after departure)"
              className="hour-slider"
            />
            <div className="slider-ticks" aria-hidden="true">
              {SLIDER_TICKS.map((t) => (
                <span key={t}>+{t}h</span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
