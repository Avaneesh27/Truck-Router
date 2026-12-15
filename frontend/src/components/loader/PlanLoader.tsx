import { useEffect, useState } from "react";
import type { PlanProgressStep } from "../../api";
import type { PlaceSuggestion, TripPlanResponse } from "../../types";
import type { DistanceUnit } from "../../units";
import { LoaderScene } from "./LoaderScene";
import { usePlanLoader } from "./usePlanLoader";
import "./PlanLoader.css";

interface PlanLoaderProps {
  loading: boolean;
  progressStep: PlanProgressStep | null;
  error: string | null;
  plan: TripPlanResponse | null;
  origin: PlaceSuggestion | null;
  destination: PlaceSuggestion | null;
  intervalMiles: 10 | 25 | 50;
  distanceUnit: DistanceUnit;
  onCancel: () => void;
  onRetry: () => void;
}

export function PlanLoader({
  loading,
  progressStep,
  error,
  plan,
  origin,
  destination,
  intervalMiles,
  distanceUnit,
  onCancel,
  onRetry,
}: PlanLoaderProps) {
  const {
    mounted,
    stage,
    reducedMotion,
    showCancel,
    showTakingLonger,
    revealElapsedMs,
    freeRect,
    skipReveal,
    dismissError,
  } = usePlanLoader({ loading, progressStep, error, plan });

  const [pointerRatioX, setPointerRatioX] = useState(0);

  // Allow Enter or Escape to skip reveal
  useEffect(() => {
    if (!mounted || stage !== "reveal") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === "Escape") {
        skipReveal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mounted, stage, skipReveal]);

  if (!mounted || stage === "idle") {
    return null;
  }

  let liveText = "";
  if (stage === "routes") {
    liveText = "Finding routes";
  } else if (stage === "weather") {
    liveText = "Checking weather along the routes";
  } else if (stage === "risk") {
    liveText = "Scoring risk";
  } else if (stage === "reveal" && plan) {
    const rec = plan.routes.find(
      (r) => r.route_id === plan.recommendation.recommended_route_id
    );
    liveText = plan.recommendation.all_routes_unsafe
      ? `${plan.routes.length} routes found.`
      : `${plan.routes.length} routes found. Recommended: ${rec?.name ?? "Route 1"}`;
  } else if (stage === "error" && error) {
    liveText = error;
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const norm = ((e.clientX - freeRect.left) / Math.max(1, freeRect.width)) * 2 - 1;
    setPointerRatioX(Math.max(-1, Math.min(1, norm)));
  };

  return (
    <div
      className={`plan-loader-overlay ${stage === "dissolve" ? "dissolving" : ""} ${
        reducedMotion ? "reduced-motion" : ""
      }`}
      onPointerMove={handlePointerMove}
      onClick={() => {
        if (stage === "reveal") skipReveal();
      }}
    >
      <div className="sr-only" aria-live="polite">
        {liveText}
      </div>

      <div
        className="plan-loader-stage-box"
        style={{
          left: freeRect.left,
          top: freeRect.top,
          width: freeRect.width,
          height: freeRect.height,
        }}
      >
        <LoaderScene
          width={freeRect.width}
          height={freeRect.height}
          stage={stage}
          reducedMotion={reducedMotion}
          pointerRatioX={pointerRatioX}
          origin={origin}
          destination={destination}
          intervalMiles={intervalMiles}
          distanceUnit={distanceUnit}
          plan={plan}
          revealElapsedMs={revealElapsedMs}
        />

        {/* Status / Cancel / Slow / Error controls */}
        {stage !== "reveal" && stage !== "dissolve" && stage !== "error" && (
          <div className="loader-status-bar">
            <span className="loader-stage-text">{liveText}</span>
            {showTakingLonger && (
              <span className="loader-slow-text">Taking longer than usual</span>
            )}
            {showCancel && (
              <div className="loader-cancel-row">
                <button
                  type="button"
                  className="loader-btn secondary"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancel();
                  }}
                >
                  Cancel
                </button>
                <span className="loader-cancel-note">
                  Stops waiting; does not stop the server.
                </span>
              </div>
            )}
          </div>
        )}

        {stage === "reveal" && (
          <button
            type="button"
            className="loader-skip-btn"
            onClick={(e) => {
              e.stopPropagation();
              skipReveal();
            }}
          >
            Skip
          </button>
        )}

        {stage === "error" && (
          <div className="loader-error-card" role="alert">
            <p className="loader-error-msg">{error}</p>
            <div className="loader-error-actions">
              <button
                type="button"
                className="loader-btn primary"
                onClick={(e) => {
                  e.stopPropagation();
                  onRetry();
                }}
              >
                Try again
              </button>
              <button
                type="button"
                className="loader-btn secondary"
                onClick={(e) => {
                  e.stopPropagation();
                  dismissError();
                }}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
