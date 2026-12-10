import assert from "node:assert/strict";
import test from "node:test";
import {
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
