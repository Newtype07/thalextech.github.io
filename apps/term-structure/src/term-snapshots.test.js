import test from "node:test";
import assert from "node:assert/strict";
import { buildTermSnapshots, SNAPSHOT_RESOLUTIONS } from "./term-snapshots.js";

const HOUR = 3600;
const end = 500000 * HOUR;
const expiries = [end + 86400, end + 864000, end + 2592000];
const point = (ts, expiry, iv = 0.5) => ({ ts, expiry, iv });

for (const { value, count, step } of SNAPSHOT_RESOLUTIONS) {
  test(`${value} selects ${count} simultaneous curves exactly ${step / HOUR} hours apart`, () => {
    const history = Array.from({ length: 24 * 29 }, (_, hour) =>
      expiries.map(expiry => point(end - hour * HOUR, expiry)),
    ).flat();
    const result = buildTermSnapshots(history, expiries, end + 1200, value);
    assert.equal(result.length, count);
    assert.equal(result.at(-1).ts, end, "latest completed hour anchors the schedule");
    assert.equal(result[0].ts, end - (count - 1) * step);
    result.forEach((snapshot, i) => {
      if (i) assert.equal(snapshot.ts - result[i - 1].ts, step);
      assert.deepEqual(snapshot.points.map(p => p.expiry), expiries);
      assert.ok(snapshot.points.every(p => p.ts === snapshot.ts));
    });
  });
}

test("missing hours and maturities stay explicit without borrowing another close", () => {
  const history = [
    point(end, expiries[0]),
    point(end, expiries[2]),
    point(end - HOUR, expiries[1]),
    point(end - 900, expiries[1]),
    point(end + HOUR, expiries[1]),
    point(end, end + 999999),
    point(end, expiries[1], NaN),
  ];
  const result = buildTermSnapshots(history, expiries, end, "daily");
  assert.equal(result.length, 2);
  assert.deepEqual(result.at(-1).points.map(p => p?.expiry ?? null), [expiries[0], null, expiries[2]]);
  assert.deepEqual(result[0].points.map(p => p?.expiry ?? null), [null, expiries[1], null]);
  assert.deepEqual(buildTermSnapshots(history, expiries, null), []);
});

test("snapshot selection retains valid zero forward vol and never mutates the source", () => {
  const original = Object.freeze(point(end, expiries[0], 0));
  const history = Object.freeze([original]);
  const result = buildTermSnapshots(history, expiries, end);
  assert.equal(result[0].points[0], original);
  assert.equal(result[0].points[0].iv, 0);
  assert.throws(() => buildTermSnapshots(history, expiries, end, "invalid"), /Unknown snapshot resolution/);
});

test("monthly context spans four weeks with only the requested stages highlighted", () => {
  const history = Array.from({ length: 29 }, (_, day) => point(end - day * 86400, expiries[0]));
  const snapshots = buildTermSnapshots(history, expiries, end, "monthly");
  assert.equal(snapshots.length, 29);
  assert.deepEqual(snapshots.filter(snapshot => snapshot.highlightLabel)
    .map(snapshot => [snapshot.ageIndex, snapshot.highlightLabel]), [
    [28, "4w ago"], [14, "2w ago"], [7, "1w ago"], [1, "1d ago"], [0, "today"],
  ]);
  const missingStages = buildTermSnapshots(history.filter(point => point.ts !== end && point.ts !== end - 7 * 86400), expiries, end, "monthly");
  assert.deepEqual(missingStages.filter(snapshot => snapshot.highlightLabel)
    .map(snapshot => snapshot.highlightLabel), ["4w ago", "2w ago", "1d ago"]);
});

test("shorter windows label their stages in hours and days", () => {
  const history = Array.from({ length: 7 * 24 }, (_, hour) => point(end - hour * HOUR, expiries[0]));
  for (const [resolution, labels] of [
    ["daily", ["18h ago", "12h ago", "6h ago", "today"]],
    ["weekly", ["6d ago", "3d ago", "1d ago", "today"]],
  ]) {
    assert.deepEqual(buildTermSnapshots(history, expiries, end, resolution)
      .filter(snapshot => snapshot.highlightLabel).map(snapshot => snapshot.highlightLabel), labels);
  }
});

test("weekly history fills between the highlighted days with actual hourly closes", () => {
  const history = Array.from({ length: 8 * 24 }, (_, hour) => point(end - hour * HOUR, expiries[0]));
  const snapshots = buildTermSnapshots(history, expiries, end, "weekly");
  assert.equal(snapshots.length, 168);
  assert.equal(snapshots.filter(snapshot => !snapshot.highlightLabel).length, 164);
  assert.equal(snapshots[0].ts, end - 167 * HOUR);
  assert.ok(snapshots.some(snapshot => snapshot.ts === end - 25 * HOUR && !snapshot.highlightLabel));
});
