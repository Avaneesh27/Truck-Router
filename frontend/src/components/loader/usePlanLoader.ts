import { useCallback, useEffect, useRef, useState } from "react";
import type { PlanProgressStep } from "../../api";
import type { TripPlanResponse } from "../../types";

export type LoaderStage =
  | "idle"
  | "routes"
  | "weather"
  | "risk"
  | "reveal"
  | "dissolve"
  | "error";

export interface FreeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface UsePlanLoaderArgs {
  loading: boolean;
  progressStep: PlanProgressStep | null;
  error: string | null;
  plan: TripPlanResponse | null;
}

export interface PlanLoaderState {
  mounted: boolean;
  stage: LoaderStage;
  reducedMotion: boolean;
  showCancel: boolean;
  showTakingLonger: boolean;
  revealElapsedMs: number;
  freeRect: FreeRect;
  skipReveal: () => void;
  dismissError: () => void;
}

const MOUNT_DELAY_MS = 350;
const CANCEL_DELAY_MS = 4000;
const SLOW_DELAY_MS = 10000;
const REVEAL_DURATION_MS = 1800;
const REVEAL_REDUCED_MS = 200;
const DISSOLVE_DURATION_MS = 450;
const DISSOLVE_REDUCED_MS = 180;

function computeFreeRect(): FreeRect {
  if (typeof window === "undefined") {
    return { left: 0, top: 0, width: 800, height: 600 };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const searchEl = document.querySelector(".search-card");
  const sheetEl = document.querySelector(".results-sheet");
  const leftStackEl = document.querySelector(".floating-left");

  if (vw > 768) {
    const leftEdge = leftStackEl
      ? Math.round(leftStackEl.getBoundingClientRect().right + 16)
      : 412;
    return {
      left: leftEdge,
      top: 16,
      width: Math.max(240, vw - leftEdge - 16),
      height: Math.max(240, vh - 32),
    };
  }

  const topEdge = searchEl ? Math.round(searchEl.getBoundingClientRect().bottom + 8) : 220;
  const bottomEdge = sheetEl ? Math.round(sheetEl.getBoundingClientRect().top - 8) : vh - 16;
  return {
    left: 8,
    top: topEdge,
    width: Math.max(200, vw - 16),
    height: Math.max(120, bottomEdge - topEdge),
  };
}

export function usePlanLoader({
  loading,
  progressStep,
  error,
  plan,
}: UsePlanLoaderArgs): PlanLoaderState {
  const [mounted, setMounted] = useState(false);
  const [stage, setStage] = useState<LoaderStage>("idle");
  const [showCancel, setShowCancel] = useState(false);
  const [showTakingLonger, setShowTakingLonger] = useState(false);
  const [revealElapsedMs, setRevealElapsedMs] = useState(0);
  const [freeRect, setFreeRect] = useState<FreeRect>(computeFreeRect);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  const prevLoadingRef = useRef(false);
  const prevPlanRef = useRef<TripPlanResponse | null>(plan);
  const mountedRef = useRef(false);
  mountedRef.current = mounted;

  // Listen to prefers-reduced-motion changes
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    setReducedMotion(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  // Measure free rectangle via ResizeObserver
  useEffect(() => {
    if (!mounted) return;
    const update = () => setFreeRect(computeFreeRect());
    update();

    const ro = new ResizeObserver(update);
    const floating = document.querySelector(".floating-left");
    const search = document.querySelector(".search-card");
    const sheet = document.querySelector(".results-sheet");
    if (floating) ro.observe(floating);
    if (search) ro.observe(search);
    if (sheet) ro.observe(sheet);
    window.addEventListener("resize", update);

    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [mounted, stage]);

  // Mount delay (350 ms), Cancel (4 s), Taking longer (10 s)
  useEffect(() => {
    if (!loading) return;
    setShowCancel(false);
    setShowTakingLonger(false);
    setRevealElapsedMs(0);

    const mountTimer = window.setTimeout(() => {
      setMounted(true);
    }, MOUNT_DELAY_MS);
    const cancelTimer = window.setTimeout(() => {
      setShowCancel(true);
    }, CANCEL_DELAY_MS);
    const slowTimer = window.setTimeout(() => {
      setShowTakingLonger(true);
    }, SLOW_DELAY_MS);

    return () => {
      window.clearTimeout(mountTimer);
      window.clearTimeout(cancelTimer);
      window.clearTimeout(slowTimer);
    };
  }, [loading]);

  // Sync loading progressStep -> stage
  useEffect(() => {
    if (loading) {
      setStage(progressStep ?? "routes");
    }
  }, [loading, progressStep]);

  // Handle loading true -> false transition (reveal, error, or fast-response skip)
  useEffect(() => {
    const wasLoading = prevLoadingRef.current;
    prevLoadingRef.current = loading;

    if (wasLoading && !loading) {
      if (!mountedRef.current) {
        // Fast response or early validation error before 350 ms: never flash scene
        prevPlanRef.current = plan;
        setStage("idle");
        return;
      }

      if (error) {
        setStage("error");
        return;
      }

      if (plan && plan !== prevPlanRef.current) {
        prevPlanRef.current = plan;
        setStage("reveal");
        return;
      }

      // Aborted/cancelled cleanly
      setMounted(false);
      setStage("idle");
    } else if (!loading) {
      prevPlanRef.current = plan;
    }
  }, [loading, error, plan]);

  // Drive reveal -> dissolve -> idle timers & revealElapsedMs
  useEffect(() => {
    if (stage !== "reveal") return;

    const revealMs = reducedMotion ? REVEAL_REDUCED_MS : REVEAL_DURATION_MS;
    const start = performance.now();
    let rafId = 0;

    if (!reducedMotion) {
      const tick = (now: number) => {
        setRevealElapsedMs(now - start);
        if (now - start < revealMs) {
          rafId = window.requestAnimationFrame(tick);
        }
      };
      rafId = window.requestAnimationFrame(tick);
    } else {
      setRevealElapsedMs(revealMs);
    }

    const dissolveTimer = window.setTimeout(() => {
      setStage("dissolve");
    }, revealMs);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.clearTimeout(dissolveTimer);
    };
  }, [stage, reducedMotion]);

  useEffect(() => {
    if (stage !== "dissolve") return;
    const dissolveMs = reducedMotion ? DISSOLVE_REDUCED_MS : DISSOLVE_DURATION_MS;
    const t = window.setTimeout(() => {
      setMounted(false);
      setStage("idle");
    }, dissolveMs);
    return () => window.clearTimeout(t);
  }, [stage, reducedMotion]);

  const skipReveal = useCallback(() => {
    if (stage === "reveal") {
      setStage("dissolve");
    }
  }, [stage]);

  const dismissError = useCallback(() => {
    setMounted(false);
    setStage("idle");
  }, []);

  return {
    mounted,
    stage,
    reducedMotion,
    showCancel,
    showTakingLonger,
    revealElapsedMs,
    freeRect,
    skipReveal,
    dismissError,
  };
}
