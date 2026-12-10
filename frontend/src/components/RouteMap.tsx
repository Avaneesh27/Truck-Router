import { useEffect, useMemo, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { Pause, Play } from "lucide-react";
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
  onSelectRoute: (routeId: string) => void;
  onHourChange: (hour: number) => void;
  onTogglePlay: () => void;
}

const BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/positron";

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

  const forecastTimeLabel = useMemo(() => {
    if (!plan) return "";
    const base = new Date(plan.departure_utc);
    const target = new Date(base.getTime() + heatmapHour * 3600 * 1000);
    return target.toLocaleString(undefined, {
      timeZone: plan.origin.timezone,
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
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
      map.addSource("heatmap-src", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "weather-heatmap-circles",
        type: "circle",
        source: "heatmap-src",
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            3,
            18,
            6,
            30,
            9,
            46,
          ],
          "circle-blur": 1,
          "circle-opacity": 0.42,
          "circle-color": buildHeatmapColorExpr(0),
        },
      });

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
          "circle-radius": [
            "case",
            ["==", ["get", "is_highlighted"], true],
            7,
            4.5,
          ],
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
          "circle-stroke-width": 1.8,
          "circle-opacity": [
            "case",
            ["==", ["get", "is_highlighted"], true],
            1.0,
            0.55,
          ],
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
      ? { top: 64, bottom: 110, left: 430, right: 64 }
      : { top: 210, bottom: 210, left: 40, right: 40 };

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

  // Update GeoJSON sources when plan or selected route changes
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

      const cpFeatures = plan.routes.flatMap((r) =>
        r.checkpoints.map((cp) => ({
          type: "Feature" as const,
          geometry: {
            type: "Point" as const,
            coordinates: [cp.lon, cp.lat] as [number, number],
          },
          properties: {
            route_id: r.route_id,
            route_name: r.name,
            is_highlighted: r.route_id === activeId,
            mile_marker: cp.mile_marker,
            eta_local: cp.eta_local,
            wind_mph: cp.wind_mph,
            gusts_mph: cp.gusts_mph,
            rain_in_hr: cp.rain_in_hr,
            snow_in_hr: cp.snow_in_hr,
            risk_level: cp.risk_level,
            risk_label: cp.risk_label,
            rule: cp.rule,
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
          ? { top: 64, bottom: 115, left: 430, right: 64 }
          : { top: 220, bottom: 230, left: 36, right: 36 };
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

  return (
    <div className="map-wrapper">
      <div ref={mapContainerRef} className="map-canvas" />

      <div className="legend-pill" aria-label="Risk level legend">
        {([0, 1, 2, 3, 4] as RiskLevel[]).map((lvl) => (
          <span key={lvl} className="legend-item">
            <span className="legend-dot" style={{ backgroundColor: RISK_HEX[lvl] }} />
            <span>{RISK_META[lvl].label}</span>
          </span>
        ))}
      </div>

      {plan && (
        <div className="slider-bar">
          <button
            type="button"
            className="play-btn"
            onClick={onTogglePlay}
            aria-label={isPlaying ? "Pause forecast animation" : "Play forecast animation"}
          >
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <div className="slider-meta">
            <div className="slider-labels">
              <strong>Corridor Weather Forecast</strong>
              <span>
                +{heatmapHour}h ({forecastTimeLabel} {plan.origin.timezone})
              </span>
            </div>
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
          </div>
        </div>
      )}
    </div>
  );
}
