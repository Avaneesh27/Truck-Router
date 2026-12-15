import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPlaceholderArcs,
  createProjector,
  downsampleLine,
  pointsToSvgPath,
} from "./projection.ts";

test("projected points stay inside the padded box", () => {
  const coords: [number, number][] = [
    [-87.6244, 41.8755],
    [-95.0, 41.2],
    [-104.9848, 39.7392],
  ];
  const box = { width: 800, height: 500, padding: 48 };
  const proj = createProjector(coords, box);
  for (const [lon, lat] of coords) {
    const p = proj.project(lon, lat);
    assert.ok(p.x >= box.padding - 1e-6 && p.x <= box.width - box.padding + 1e-6);
    assert.ok(p.y >= box.padding - 1e-6 && p.y <= box.height - box.padding + 1e-6);
  }
});

test("aspect ratio is preserved with cos(midLat) scaling", () => {
  // At midLat = 60 deg N, cos(60) = 0.5, so 2 deg of lon equals 1 deg of lat in screen distance
  const coords: [number, number][] = [
    [0, 59.5],
    [2, 59.5],
    [0, 60.5],
  ];
  const proj = createProjector(coords, { width: 600, height: 600, padding: 50 });
  const p0 = proj.project(0, 59.5);
  const pLon = proj.project(2, 59.5);
  const pLat = proj.project(0, 60.5);
  const dx = Math.abs(pLon.x - p0.x);
  const dy = Math.abs(pLat.y - p0.y);
  assert.ok(Math.abs(dx - dy) < 1e-3, `Expected dx (${dx}) ≈ dy (${dy})`);
});

test("handles identical and collinear points without NaN", () => {
  const identical = createProjector(
    [
      [-87.6, 41.8],
      [-87.6, 41.8],
    ],
    { width: 400, height: 300, padding: 30 }
  );
  const pSame = identical.project(-87.6, 41.8);
  assert.ok(Number.isFinite(pSame.x) && Number.isFinite(pSame.y));

  const collinear = createProjector(
    [
      [-90, 40],
      [-85, 40],
      [-80, 40],
    ],
    { width: 400, height: 300, padding: 30 }
  );
  const p1 = collinear.project(-90, 40);
  const p2 = collinear.project(-80, 40);
  assert.ok(p2.x > p1.x);
  assert.equal(p1.y, p2.y);
});

test("downsampling keeps first and last points and caps length", () => {
  const pts = Array.from({ length: 500 }, (_, i) => ({ x: i, y: i * 2 }));
  const sampled = downsampleLine(pts, 150);
  assert.equal(sampled.length, 150);
  assert.deepEqual(sampled[0], pts[0]);
  assert.deepEqual(sampled[sampled.length - 1], pts[pts.length - 1]);
  assert.ok(pointsToSvgPath(sampled).startsWith("M 0.0 0.0"));
});

test("Chicago -> Denver puts origin right of destination (travels west)", () => {
  const chicago: [number, number] = [-87.6244, 41.8755];
  const denver: [number, number] = [-104.9848, 39.7392];
  const proj = createProjector([chicago, denver], { width: 800, height: 500, padding: 40 });
  const pChi = proj.project(chicago[0], chicago[1]);
  const pDen = proj.project(denver[0], denver[1]);
  assert.ok(pChi.x > pDen.x, `Chicago x (${pChi.x}) should be right of Denver x (${pDen.x})`);
  const arcs = buildPlaceholderArcs(pChi, pDen);
  assert.equal(arcs.length, 3);
});
