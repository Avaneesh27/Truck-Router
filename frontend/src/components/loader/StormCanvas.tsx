import { useEffect, useRef } from "react";
import { RISK_HEX, type RiskLevel } from "../../types";
import type { LoaderStage } from "./usePlanLoader";

export interface CanvasCheckpointDot {
  x: number;
  y: number;
  riskLevel: RiskLevel;
  revealAtMs: number;
}

interface StormCanvasProps {
  width: number;
  height: number;
  stage: LoaderStage;
  reducedMotion: boolean;
  pointerRatioX: number; // -1 to 1
  revealElapsedMs: number;
  canvasCheckpoints: CanvasCheckpointDot[];
}

interface Streak {
  x: number;
  y: number;
  len: number;
  speed: number;
  isSnow: boolean;
  alpha: number;
}

const MAX_STREAKS = 150;

function createStreaks(w: number, h: number): Streak[] {
  const streaks: Streak[] = [];
  for (let i = 0; i < MAX_STREAKS; i++) {
    const isSnow = i % 3 === 0;
    streaks.push({
      x: ((i * 73) % 997) / 997 * w,
      y: ((i * 191) % 991) / 991 * h,
      len: isSnow ? 3 + (i % 3) : 10 + (i % 12),
      speed: isSnow ? 75 + (i % 45) : 260 + (i % 140),
      isSnow,
      alpha: isSnow ? 0.25 + (i % 4) * 0.06 : 0.16 + (i % 5) * 0.05,
    });
  }
  return streaks;
}

export function StormCanvas({
  width,
  height,
  stage,
  reducedMotion,
  pointerRatioX,
  revealElapsedMs,
  canvasCheckpoints,
}: StormCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointerRef = useRef(pointerRatioX);
  const stageRef = useRef(stage);
  const revealMsRef = useRef(revealElapsedMs);
  const checkpointsRef = useRef(canvasCheckpoints);

  pointerRef.current = pointerRatioX;
  stageRef.current = stage;
  revealMsRef.current = revealElapsedMs;
  checkpointsRef.current = canvasCheckpoints;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0 || height <= 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (reducedMotion) {
      ctx.clearRect(0, 0, width, height);
      // Still draw static checkpoints on canvas if >150 checkpoints during reveal
      if ((stage === "reveal" || stage === "dissolve") && canvasCheckpoints.length > 0) {
        for (const cp of canvasCheckpoints) {
          ctx.beginPath();
          ctx.arc(cp.x, cp.y, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = RISK_HEX[cp.riskLevel];
          ctx.fill();
        }
      }
      return;
    }

    const streaks = createStreaks(width, height);
    let rafId = 0;
    let lastTs = performance.now();
    let lastLightningAt = -5000;
    let lightningAlpha = 0;

    const draw = (now: number) => {
      if (document.hidden) {
        rafId = 0;
        return;
      }

      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const curStage = stageRef.current;

      ctx.clearRect(0, 0, width, height);

      // Subtle lightning brightening (<=10% opacity, never more than once per 4s)
      if ((curStage === "weather" || curStage === "risk") && now - lastLightningAt >= 4200) {
        if (Math.sin(now * 0.0017) > 0.985) {
          lastLightningAt = now;
          lightningAlpha = 0.09;
        }
      }
      if (lightningAlpha > 0.002) {
        ctx.fillStyle = `rgba(226, 232, 240, ${lightningAlpha.toFixed(3)})`;
        ctx.fillRect(0, 0, width, height);
        lightningAlpha *= 0.86;
      }

      // Rain / snow streaks during weather, risk, reveal
      if (curStage === "weather" || curStage === "risk" || curStage === "reveal") {
        const intensity = curStage === "reveal" ? 0.35 : 1.0;
        const sway = Math.sin(now * 0.0008) * 0.14;
        const tilt = pointerRef.current * 0.38 + sway;
        const vxBase = Math.sin(tilt);
        const vyBase = Math.cos(tilt);

        ctx.lineCap = "round";
        for (let i = 0; i < streaks.length; i++) {
          const s = streaks[i];
          s.x += vxBase * s.speed * dt;
          s.y += vyBase * s.speed * dt;
          if (s.y > height + 16) {
            s.y = -12;
            s.x = ((s.x % width) + width) % width;
          }
          if (s.x > width + 16) s.x -= width + 24;
          if (s.x < -16) s.x += width + 24;

          ctx.strokeStyle = s.isSnow
            ? `rgba(226, 232, 240, ${(s.alpha * intensity).toFixed(3)})`
            : `rgba(147, 197, 253, ${(s.alpha * intensity).toFixed(3)})`;
          ctx.lineWidth = s.isSnow ? 2 : 1.1;
          ctx.beginPath();
          ctx.moveTo(s.x, s.y);
          ctx.lineTo(s.x - vxBase * s.len, s.y - vyBase * s.len);
          ctx.stroke();
        }
      }

      // Draw checkpoints on canvas when total exceeds ~150
      if ((curStage === "reveal" || curStage === "dissolve") && checkpointsRef.current.length > 0) {
        const elapsed = revealMsRef.current;
        for (const cp of checkpointsRef.current) {
          const flipped = elapsed >= cp.revealAtMs;
          ctx.beginPath();
          ctx.arc(cp.x, cp.y, flipped ? 3.5 : 2.2, 0, Math.PI * 2);
          ctx.fillStyle = flipped ? RISK_HEX[cp.riskLevel] : "#64748b";
          ctx.fill();
          if (flipped && elapsed - cp.revealAtMs < 320) {
            const p = (elapsed - cp.revealAtMs) / 320;
            ctx.beginPath();
            ctx.arc(cp.x, cp.y, 3.5 + p * 7, 0, Math.PI * 2);
            ctx.strokeStyle = RISK_HEX[cp.riskLevel];
            ctx.globalAlpha = 1 - p;
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
        }
      }

      if (curStage !== "error" && curStage !== "idle") {
        rafId = window.requestAnimationFrame(draw);
      } else {
        rafId = 0;
      }
    };

    const onVisibility = () => {
      if (!document.hidden && !rafId && stageRef.current !== "error" && stageRef.current !== "idle") {
        lastTs = performance.now();
        rafId = window.requestAnimationFrame(draw);
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    if (!document.hidden && stage !== "error" && stage !== "idle") {
      rafId = window.requestAnimationFrame(draw);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [width, height, stage, reducedMotion, canvasCheckpoints]);

  return (
    <canvas
      ref={canvasRef}
      className="storm-canvas"
      aria-hidden="true"
      style={{ width, height }}
    />
  );
}
