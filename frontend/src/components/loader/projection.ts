export interface ProjectedPoint {
  x: number;
  y: number;
}

export interface ProjectionBox {
  width: number;
  height: number;
  padding: number;
}

export interface EquirectangularProjector {
  project: (lon: number, lat: number) => ProjectedPoint;
}

const MIN_EXTENT_DEG = 0.25;

/**
 * Create a pure equirectangular projector that preserves aspect ratio using
 * cos(midLat) longitude scaling and fits all input [lon, lat] coordinates
 * inside the padded viewBox.
 */
export function createProjector(
  coords: readonly [number, number][],
  box: ProjectionBox
): EquirectangularProjector {
  if (coords.length === 0) {
    return {
      project: () => ({ x: box.width / 2, y: box.height / 2 }),
    };
  }

  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  for (const [lon, lat] of coords) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  const midLat = (minLat + maxLat) / 2;
  const cosLat = Math.max(0.15, Math.cos((midLat * Math.PI) / 180));

  let spanX = (maxLon - minLon) * cosLat;
  let spanY = maxLat - minLat;

  if (spanX < MIN_EXTENT_DEG) spanX = MIN_EXTENT_DEG;
  if (spanY < MIN_EXTENT_DEG) spanY = MIN_EXTENT_DEG;

  const innerW = Math.max(1, box.width - 2 * box.padding);
  const innerH = Math.max(1, box.height - 2 * box.padding);
  const scale = Math.min(innerW / spanX, innerH / spanY);

  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;
  const cx = box.width / 2;
  const cy = box.height / 2;

  return {
    project: (lon: number, lat: number): ProjectedPoint => ({
      x: cx + (lon - centerLon) * cosLat * scale,
      y: cy - (lat - centerLat) * scale,
    }),
  };
}

/**
 * Uniformly downsample a polyline to at most maxPoints while always preserving
 * the exact first and last points.
 */
export function downsampleLine<T>(points: readonly T[], maxPoints = 150): T[] {
  if (points.length <= maxPoints) return [...points];
  if (maxPoints <= 2) {
    return points.length >= 2 ? [points[0], points[points.length - 1]] : [...points];
  }
  const out: T[] = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints - 1; i++) {
    out.push(points[Math.round(i * step)]);
  }
  out.push(points[points.length - 1]);
  return out;
}

export function pointsToSvgPath(points: readonly ProjectedPoint[]): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (const pt of rest) {
    d += ` L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
  }
  return d;
}

/**
 * Build three decorative quadratic Bezier arc paths between origin and destination
 * (north-curving, direct/slight, south-curving) for the pre-result routes stage.
 */
export function buildPlaceholderArcs(
  origin: ProjectedPoint,
  dest: ProjectedPoint
): { d: string; control: ProjectedPoint }[] {
  const mx = (origin.x + dest.x) / 2;
  const my = (origin.y + dest.y) / 2;
  const dx = dest.x - origin.x;
  const dy = dest.y - origin.y;
  const dist = Math.hypot(dx, dy) || 1;
  // Unit perpendicular vector
  const nx = -dy / dist;
  const ny = dx / dist;
  const spread = Math.max(28, Math.min(90, dist * 0.22));

  return [-1, 0.15, 1].map((factor) => {
    const ctrl = {
      x: mx + nx * spread * factor,
      y: my + ny * spread * factor,
    };
    const d = `M ${origin.x.toFixed(1)} ${origin.y.toFixed(1)} Q ${ctrl.x.toFixed(
      1
    )} ${ctrl.y.toFixed(1)} ${dest.x.toFixed(1)} ${dest.y.toFixed(1)}`;
    return { d, control: ctrl };
  });
}

export function sampleQuadBezier(
  p0: ProjectedPoint,
  p1: ProjectedPoint,
  p2: ProjectedPoint,
  t: number
): ProjectedPoint {
  const mt = 1 - t;
  return {
    x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
    y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
  };
}
