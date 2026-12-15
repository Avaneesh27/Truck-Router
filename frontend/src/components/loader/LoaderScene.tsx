import { useMemo } from "react";
import { Truck } from "lucide-react";
import {
  RISK_HEX,
  RISK_META,
  type Checkpoint,
  type PlaceSuggestion,
  type RiskLevel,
  type TripPlanResponse,
} from "../../types";
import { formatDistance, formatShortRecommendation, type DistanceUnit } from "../../units";
import {
  buildPlaceholderArcs,
  createProjector,
  downsampleLine,
  pointsToSvgPath,
  sampleQuadBezier,
} from "./projection";
import { StormCanvas, type CanvasCheckpointDot } from "./StormCanvas";
import type { LoaderStage } from "./usePlanLoader";

interface LoaderSceneProps {
  width: number;
  height: number;
  stage: LoaderStage;
  reducedMotion: boolean;
  pointerRatioX: number;
  origin: PlaceSuggestion | null;
  destination: PlaceSuggestion | null;
  intervalMiles: 10 | 25 | 50;
  distanceUnit: DistanceUnit;
  plan: TripPlanResponse | null;
  revealElapsedMs: number;
}

const DEFAULT_ORIGIN: [number, number] = [-95.0, 39.0];
const DEFAULT_DEST: [number, number] = [-85.0, 39.0];

function shortLabel(place: PlaceSuggestion | null, fallback: string): string {
  if (!place) return fallback;
  return place.label.split(",")[0]?.trim() || fallback;
}

function worstCheckpointOf(checkpoints: Checkpoint[]): Checkpoint | null {
  if (checkpoints.length === 0) return null;
  let worst = checkpoints[0];
  for (const cp of checkpoints) {
    if (cp.risk_level > worst.risk_level) {
      worst = cp;
    }
  }
  return worst;
}

export function LoaderScene({
  width,
  height,
  stage,
  reducedMotion,
  pointerRatioX,
  origin,
  destination,
  intervalMiles,
  distanceUnit,
  plan,
  revealElapsedMs,
}: LoaderSceneProps) {
  const padding = width < 420 ? 34 : 56;
  const isRevealOrDissolve = stage === "reveal" || stage === "dissolve";
  const hasRealCoords = Boolean(origin && destination);

  // Project origin, destination, placeholder arcs, and real route geometries into one viewBox
  const projected = useMemo(() => {
    const oCoord: [number, number] = origin
      ? [origin.lon, origin.lat]
      : plan
        ? [plan.origin.lon, plan.origin.lat]
        : DEFAULT_ORIGIN;
    const dCoord: [number, number] = destination
      ? [destination.lon, destination.lat]
      : plan
        ? [plan.destination.lon, plan.destination.lat]
        : DEFAULT_DEST;

    const allCoords: [number, number][] = [oCoord, dCoord];
    if (isRevealOrDissolve && plan) {
      for (const r of plan.routes) {
        const sampled = downsampleLine(r.geometry.coordinates, 150);
        for (const c of sampled) allCoords.push(c);
      }
    }

    const projector = createProjector(allCoords, { width, height, padding });
    const pOrigin = projector.project(oCoord[0], oCoord[1]);
    const pDest = projector.project(dCoord[0], dCoord[1]);
    const arcs = buildPlaceholderArcs(pOrigin, pDest);

    // Probe dots along placeholder arcs based on intervalMiles (10=dense, 25=medium, 50=sparse, max 40/arc)
    const probesPerArc = intervalMiles === 10 ? 34 : intervalMiles === 25 ? 20 : 10;
    const probeDots = arcs.flatMap((arc, arcIdx) =>
      Array.from({ length: Math.min(40, probesPerArc) }, (_, i) => {
        const t = (i + 1) / (probesPerArc + 1);
        const pt = sampleQuadBezier(pOrigin, arc.control, pDest, t);
        return {
          x: pt.x,
          y: pt.y,
          delayMs: (i * 55 + arcIdx * 120) % 1200,
        };
      })
    );

    // Real routes + checkpoints when in reveal/dissolve
    const realRoutes =
      isRevealOrDissolve && plan
        ? plan.routes.map((r) => {
            const sampledRaw = downsampleLine(r.geometry.coordinates, 150);
            const pts = sampledRaw.map(([lon, lat]) => projector.project(lon, lat));
            const totalDist = Math.max(0.1, r.distance_miles);
            const cps = r.checkpoints.map((cp) => {
              const p = projector.project(cp.lon, cp.lat);
              return {
                ...cp,
                x: p.x,
                y: p.y,
                revealAtMs: (cp.mile_marker / totalDist) * 1200,
              };
            });
            const worst = worstCheckpointOf(r.checkpoints);
            const worstProj = worst ? projector.project(worst.lon, worst.lat) : null;
            return {
              route: r,
              pathD: pointsToSvgPath(pts),
              points: pts,
              checkpoints: cps,
              worst,
              worstProj,
            };
          })
        : [];

    const totalCheckpoints = realRoutes.reduce((acc, r) => acc + r.checkpoints.length, 0);
    const useCanvasCheckpoints = totalCheckpoints > 150;

    return {
      pOrigin,
      pDest,
      arcs,
      probeDots,
      realRoutes,
      totalCheckpoints,
      useCanvasCheckpoints,
    };
  }, [origin, destination, plan, width, height, padding, intervalMiles, isRevealOrDissolve]);

  const canvasCheckpoints: CanvasCheckpointDot[] = useMemo(() => {
    if (!isRevealOrDissolve || !projected.useCanvasCheckpoints) return [];
    return projected.realRoutes.flatMap((r) =>
      r.checkpoints.map((cp) => ({
        x: cp.x,
        y: cp.y,
        riskLevel: cp.risk_level,
        revealAtMs: cp.revealAtMs,
      }))
    );
  }, [isRevealOrDissolve, projected]);

  // Aggregate real checkpoint counts by RiskLevel for the reveal legend
  const riskCounts = useMemo(() => {
    const counts: Record<RiskLevel, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
    if (!plan) return counts;
    for (const r of plan.routes) {
      for (const cp of r.checkpoints) {
        counts[cp.risk_level] += 1;
      }
    }
    return counts;
  }, [plan]);

  const showWeatherElements = stage === "weather" || stage === "risk";
  const isError = stage === "error";
  const allUnsafe = Boolean(plan?.recommendation.all_routes_unsafe);
  const recId = plan?.recommendation.recommended_route_id ?? null;

  const revealWaveX = useMemo(() => {
    if (!isRevealOrDissolve) return 0;
    const t = Math.min(1, revealElapsedMs / 1200);
    return projected.pOrigin.x + (projected.pDest.x - projected.pOrigin.x) * t;
  }, [isRevealOrDissolve, revealElapsedMs, projected.pOrigin.x, projected.pDest.x]);

  // Reduced-motion static sketch + stage progress bar
  if (reducedMotion) {
    const stepNum = stage === "routes" ? 1 : stage === "weather" ? 2 : 3;
    return (
      <div className="loader-scene reduced" aria-hidden="true">
        <StormCanvas
          width={width}
          height={height}
          stage={stage}
          reducedMotion={reducedMotion}
          pointerRatioX={pointerRatioX}
          revealElapsedMs={revealElapsedMs}
          canvasCheckpoints={canvasCheckpoints}
        />
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="loader-svg">
          {!isRevealOrDissolve &&
            projected.arcs.map((arc, idx) => (
              <path
                key={idx}
                d={arc.d}
                fill="none"
                stroke="#3b82f6"
                strokeOpacity={0.5}
                strokeWidth={2.5}
                strokeDasharray="6 6"
              />
            ))}
          {isRevealOrDissolve &&
            projected.realRoutes.map((rr) => {
              const isRec = !allUnsafe && rr.route.route_id === recId;
              return (
                <path
                  key={rr.route.route_id}
                  d={rr.pathD}
                  fill="none"
                  stroke={isRec ? "#3b82f6" : "#64748b"}
                  strokeWidth={isRec ? 4 : 2.5}
                  strokeOpacity={isRec ? 1 : 0.5}
                />
              );
            })}
          <circle cx={projected.pOrigin.x} cy={projected.pOrigin.y} r={6} fill="#3b82f6" stroke="#fff" strokeWidth={2} />
          <circle cx={projected.pDest.x} cy={projected.pDest.y} r={6} fill="#ef4444" stroke="#fff" strokeWidth={2} />
        </svg>

        {!isRevealOrDissolve && !isError && (
          <div className="reduced-progress-box">
            <span className="reduced-progress-label">Stage {stepNum}/3</span>
            <div className="reduced-progress-track">
              <div className="reduced-progress-fill" style={{ width: `${(stepNum / 3) * 100}%` }} />
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="loader-scene" aria-hidden="true">
      <StormCanvas
        width={width}
        height={height}
        stage={stage}
        reducedMotion={reducedMotion}
        pointerRatioX={pointerRatioX}
        revealElapsedMs={revealElapsedMs}
        canvasCheckpoints={canvasCheckpoints}
      />
      {/* Radial-gradient storm blobs & rotating radar sweep (weather / risk stages) */}
      {showWeatherElements && (
        <div className="storm-atmosphere">
          <div className="radar-sweep" />
          <div className="storm-blob blob-a" />
          <div className="storm-blob blob-b" />
        </div>
      )}

      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="loader-svg">
        <defs>
          <linearGradient id="headlight-cone" x1="0%" y1="50%" x2="100%" y2="50%">
            <stop offset="0%" stopColor="#fde047" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#fde047" stopOpacity="0" />
          </linearGradient>
          <filter id="rec-glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Placeholder arcs (crossfade out during reveal) */}
        <g className={`placeholder-arcs ${isRevealOrDissolve ? "fading-out" : ""}`}>
          {projected.arcs.map((arc, idx) => (
            <path
              key={idx}
              d={arc.d}
              fill="none"
              className={`arc-path stage-${stage}`}
              stroke={stage === "risk" ? "#60a5fa" : "#3b82f6"}
              strokeWidth={stage === "risk" ? 3.5 : 2.5}
              strokeOpacity={isError ? 0.35 : 0.72}
              pathLength={100}
            />
          ))}

          {/* Probe dots spaced by chosen interval */}
          {showWeatherElements &&
            projected.probeDots.map((dot, i) => (
              <circle
                key={i}
                cx={dot.x}
                cy={dot.y}
                r={2.5}
                className="probe-dot"
                style={{ animationDelay: `${dot.delayMs}ms` }}
              />
            ))}

          {/* Animated trucks driving placeholder arcs with headlight cones */}
          {!isRevealOrDissolve &&
            projected.arcs.map((arc, idx) => {
              const midPt = sampleQuadBezier(projected.pOrigin, arc.control, projected.pDest, 0.5);
              return (
                <g
                  key={`truck-${idx}`}
                  className={`convoy-truck ${isError ? "stopped" : ""}`}
                  style={{
                    offsetPath: `path('${arc.d}')`,
                    animationDelay: `${idx * 240}ms`,
                  }}
                >
                  {!isError && <polygon points="6,-3 34,-11 34,11 6,3" fill="url(#headlight-cone)" />}
                  <circle r={11} fill="#0f172a" fillOpacity={0.85} stroke="#3b82f6" strokeWidth={1.5} />
                  <g transform="translate(-7, -7)">
                    <Truck size={14} color={isError ? "#f59e0b" : "#93c5fd"} />
                  </g>
                  {isError && (
                    <circle
                      cx={midPt ? -6 : -6}
                      cy={-7}
                      r={3.2}
                      className="hazard-blink"
                      fill="#f59e0b"
                    />
                  )}
                </g>
              );
            })}
        </g>

        {/* Real route geometries during reveal / dissolve */}
        {isRevealOrDissolve && (
          <g className="reveal-routes">
            {/* Scan wave */}
            <line
              x1={revealWaveX}
              y1={padding / 2}
              x2={revealWaveX}
              y2={height - padding / 2}
              stroke="#60a5fa"
              strokeWidth={2}
              strokeOpacity={0.45}
              strokeDasharray="4 4"
            />

            {projected.realRoutes.map((rr) => {
              const isRec = !allUnsafe && rr.route.route_id === recId;
              const dimmed = !allUnsafe && recId !== null && !isRec;
              return (
                <g key={rr.route.route_id}>
                  <path
                    d={rr.pathD}
                    fill="none"
                    className="real-route-path"
                    stroke={isRec ? "#3b82f6" : "#64748b"}
                    strokeWidth={isRec ? 5 : 3}
                    strokeOpacity={dimmed ? 0.35 : 0.95}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    filter={isRec ? "url(#rec-glow)" : undefined}
                    pathLength={100}
                  />

                  {/* Truck driving real route */}
                  <g
                    className="convoy-truck reveal-drive"
                    style={{ offsetPath: `path('${rr.pathD}')` }}
                  >
                    <circle r={10} fill="#0f172a" stroke={isRec ? "#60a5fa" : "#94a3b8"} strokeWidth={1.5} />
                    <g transform="translate(-6, -6)">
                      <Truck size={12} color="#e2e8f0" />
                    </g>
                  </g>

                  {/* SVG checkpoints (when total <= 150) */}
                  {!projected.useCanvasCheckpoints &&
                    rr.checkpoints.map((cp) => {
                      const flipped = revealElapsedMs >= cp.revealAtMs;
                      const color = flipped ? RISK_HEX[cp.risk_level] : "#64748b";
                      return (
                        <g key={`${rr.route.route_id}-${cp.index}`}>
                          {flipped && revealElapsedMs - cp.revealAtMs < 350 && (
                            <circle
                              cx={cp.x}
                              cy={cp.y}
                              r={9}
                              fill="none"
                              stroke={color}
                              strokeWidth={1.5}
                              className="cp-ring-pulse"
                            />
                          )}
                          <circle
                            cx={cp.x}
                            cy={cp.y}
                            r={flipped ? 4.2 : 2.6}
                            fill={color}
                            stroke="#0f172a"
                            strokeWidth={1}
                            opacity={dimmed ? 0.45 : 1}
                          />
                        </g>
                      );
                    })}

                  {/* Worst checkpoint text chip per route */}
                  {rr.worst && rr.worstProj && revealElapsedMs >= 700 && (
                    <g
                      transform={`translate(${rr.worstProj.x.toFixed(1)}, ${(
                        rr.worstProj.y - 14
                      ).toFixed(1)})`}
                    >
                      <rect
                        x={-36}
                        y={-12}
                        width={72}
                        height={18}
                        rx={9}
                        fill="#0f172a"
                        stroke={RISK_HEX[rr.worst.risk_level]}
                        strokeWidth={1.2}
                      />
                      <text
                        x={0}
                        y={0}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#f8fafc"
                        fontSize={10}
                        fontWeight={700}
                      >
                        {RISK_META[rr.worst.risk_level].label}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* Origin and Destination pins */}
        <g transform={`translate(${projected.pOrigin.x}, ${projected.pOrigin.y})`} className="pin-drop">
          <circle r={7} fill="#2563eb" stroke="#ffffff" strokeWidth={2} />
          <text y={-14} textAnchor="middle" fill="#e2e8f0" fontSize={11} fontWeight={700}>
            {hasRealCoords ? shortLabel(origin, "Origin") : "Origin"}
          </text>
        </g>
        <g transform={`translate(${projected.pDest.x}, ${projected.pDest.y})`} className="pin-drop">
          <circle r={7} fill="#dc2626" stroke="#ffffff" strokeWidth={2} />
          <text y={-14} textAnchor="middle" fill="#e2e8f0" fontSize={11} fontWeight={700}>
            {hasRealCoords ? shortLabel(destination, "Destination") : "Destination"}
          </text>
        </g>
      </svg>

      {/* Reveal summary & 5-level RISK_META legend with real counts */}
      {isRevealOrDissolve && plan && (
        <div className="reveal-hud">
          <div className="reveal-summary-row">
            {!allUnsafe && recId && (
              <span className="reveal-rec-tag">Recommended</span>
            )}
            <span className="reveal-summary-text">
              {plan.routes.length} route{plan.routes.length === 1 ? "" : "s"} ·{" "}
              {projected.totalCheckpoints} checkpoints
              {plan.routes[0] ? ` · ${formatDistance(plan.routes[0].distance_miles, distanceUnit)}` : ""}
            </span>
          </div>
          {allUnsafe && (
            <div className="reveal-unsafe-text">
              {formatShortRecommendation(
                plan.routes,
                plan.recommendation.recommended_route_id,
                true,
                distanceUnit
              )}
            </div>
          )}
          {plan.routing_notice && (
            <div className="reveal-notice-text">{plan.routing_notice}</div>
          )}
          <div className="reveal-legend-row">
            {([0, 1, 2, 3, 4] as RiskLevel[]).map((lvl) => (
              <span key={lvl} className="reveal-legend-chip">
                <span className="reveal-legend-dot" style={{ backgroundColor: RISK_HEX[lvl] }} />
                <span>
                  {RISK_META[lvl].label}: {riskCounts[lvl]}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
