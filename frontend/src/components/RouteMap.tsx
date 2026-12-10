import { useEffect, useMemo, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Pause, Play } from "lucide-react";
import { RISK_HEX, RISK_META, type RiskLevel, type TripPlanResponse } from "../types";

interface RouteMapProps {
  plan: TripPlanResponse | null;
  selectedRouteId: string | null;
  heatmapHour: number;
  isPlaying: boolean;
  onHourChange: (hour: number) => void;
  onTogglePlay: () => void;
}

const BASEMAP_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}@2x.png"],
      tileSize: 256,
      attribution: "&copy; OpenStreetMap contributors &copy; CARTO",
    },
  },
  layers: [
    {
      id: "osm-tiles",
      type: "raster",
      source: "osm",
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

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

export function RouteMap({
  plan,
  selectedRouteId,
  heatmapHour,
  isPlaying,
  onHourChange,
  onTogglePlay,
}: RouteMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const mapReadyRef = useRef(false);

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
          "line-width": 4,
          "line-opacity": 0.65,
          "line-dasharray": [2, 1.5],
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
          "line-width": 8,
          "line-opacity": 0.9,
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
          "line-width": 5,
          "line-opacity": 0.95,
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

        const html = `
          <div class="cp-popup">
            <div class="cp-popup-header">
              <strong>Mile ${Number(p.mile_marker).toFixed(1)}</strong>
              <span class="cp-badge" style="color:${meta.color};background:${meta.bg};border:1px solid ${meta.border};">
                ${lvl} ${escapeHtml(String(p.risk_label))}
              </span>
            </div>
            <div class="cp-meta">${escapeHtml(String(p.route_name))}</div>
            <div class="cp-grid">
              <div><span>Local ETA</span><strong>${escapeHtml(String(p.eta_local))}</strong></div>
              <div><span>Wind</span><strong>${Number(p.wind_mph).toFixed(1)} mph</strong></div>
              <div><span>Gusts</span><strong>${Number(p.gusts_mph).toFixed(1)} mph</strong></div>
              <div><span>Rain</span><strong>${Number(p.rain_in_hr).toFixed(2)} in/hr</strong></div>
              <div><span>Snow</span><strong>${Number(p.snow_in_hr).toFixed(2)} in/hr</strong></div>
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
      popupRef.current?.remove();
      map.remove();
      mapRef.current = null;
      mapReadyRef.current = false;
    };
  }, []);

  // Update GeoJSON sources when plan or selected route changes (never recreating the map/layers)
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
        map.fitBounds(bounds, { padding: { top: 48, bottom: 130, left: 48, right: 48 }, duration: 500 });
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
