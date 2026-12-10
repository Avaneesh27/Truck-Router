import assert from "node:assert/strict";
import test from "node:test";
import {
  computeRiskShares,
  formatArrivalShort,
  formatDistance,
  formatPrecip,
  formatWind,
  inHrToDisplay,
  kgToLb,
  lbToKg,
  milesToDisplay,
  mphToDisplay,
} from "./units.ts";

test("lb <-> kg conversions round-trip cleanly", () => {
  assert.equal(lbToKg(20_000), 9072);
  assert.equal(kgToLb(9072), 20_000);
  assert.equal(lbToKg(80_000), 36287);
  assert.equal(kgToLb(0), 0);
});

test("distance, wind, and precipitation conversions", () => {
  assert.ok(Math.abs(milesToDisplay(100, "km") - 160.9344) < 1e-6);
  assert.equal(milesToDisplay(100, "mi"), 100);

  assert.ok(Math.abs(mphToDisplay(50, "km") - 80.4672) < 1e-6);
  assert.equal(mphToDisplay(50, "mi"), 50);

  assert.ok(Math.abs(inHrToDisplay(1.0, "km") - 25.4) < 1e-6);
  assert.equal(inHrToDisplay(1.0, "mi"), 1.0);
});

test("display formatters switch units correctly", () => {
  assert.equal(formatDistance(10, "mi"), "10.0 mi");
  assert.equal(formatDistance(10, "km"), "16.1 km");

  assert.equal(formatWind(25, "mi"), "25.0 mph");
  assert.equal(formatWind(25, "km"), "40.2 km/h");

  assert.equal(formatPrecip(0.5, "mi"), "0.50 in/hr");
  assert.equal(formatPrecip(0.5, "km"), "12.7 mm/hr");
});

test("computeRiskShares distributes half-neighbor miles across levels", () => {
  const shares = computeRiskShares([
    { mile_marker: 0, risk_level: 0 },
    { mile_marker: 25, risk_level: 1 },
    { mile_marker: 50, risk_level: 3 },
  ]);
  assert.equal(shares.length, 3);
  assert.equal(shares[0].miles, 12.5);
  assert.equal(shares[1].miles, 25);
  assert.equal(shares[2].miles, 12.5);
  const totalPct = shares.reduce((acc, s) => acc + s.percent, 0);
  assert.ok(Math.abs(totalPct - 100) < 1e-6);
});

test("formatArrivalShort formats in origin timezone", () => {
  const formatted = formatArrivalShort(
    "2026-12-11T00:00:00Z",
    12 * 3600 + 38 * 60,
    "America/Chicago"
  );
  assert.match(formatted, /^Fri, 11 Dec, 6:38 AM$/);
});

import { kgToLbExact, lbToKgExact } from "./units.ts";

test("toggling back and forth at 30,000 and 40,000 lb with exact state never crosses rules", () => {
  for (const boundaryLb of [30_000, 40_000]) {
    const kgExact = lbToKgExact(boundaryLb);
    const backToLb = kgToLbExact(kgExact);
    assert.equal(backToLb, boundaryLb);
    assert.ok(backToLb <= boundaryLb);
  }
});
