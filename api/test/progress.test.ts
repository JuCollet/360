import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeProgress, parseProgress, emptyProgress, type Progress } from "../src/progress.ts";

const progress = (x: Partial<Progress>): Progress => ({ ...emptyProgress(), ...x });

test("keeps the best score and, on a tie, the earliest completion", () => {
  const a = progress({ completed: { "1": { score: 4, at: "2026-12-02T00:00:00.000Z" }, "2": { score: 5, at: "2026-12-05T00:00:00.000Z" } } });
  const b = progress({ completed: { "1": { score: 5, at: "2026-12-03T00:00:00.000Z" }, "2": { score: 5, at: "2026-12-01T00:00:00.000Z" } } });
  const r = mergeProgress(a, b);
  assert.deepEqual(r.completed["1"], { score: 5, at: "2026-12-03T00:00:00.000Z" });
  assert.deepEqual(r.completed["2"], { score: 5, at: "2026-12-01T00:00:00.000Z" });
});

test("keeps the first opening and the most recent last course", () => {
  const a = progress({ opened: { "3": "2026-12-04T00:00:00.000Z" }, last: 3, lastAt: "2026-12-04T00:00:00.000Z" });
  const b = progress({ opened: { "3": "2026-12-02T00:00:00.000Z" }, last: 7, lastAt: "2026-12-06T00:00:00.000Z" });
  const r = mergeProgress(a, b);
  assert.equal(r.opened["3"], "2026-12-02T00:00:00.000Z");
  assert.equal(r.last, 7);
});

test("merging is commutative and idempotent", () => {
  const a = progress({ completed: { "1": { score: 4, at: "2026-12-02T00:00:00.000Z" } }, last: 1, lastAt: "2026-12-02T00:00:00.000Z" });
  const b = progress({ opened: { "9": "2026-12-01T00:00:00.000Z" }, last: 9, lastAt: "2026-12-01T00:00:00.000Z" });
  assert.deepEqual(mergeProgress(a, b), mergeProgress(b, a));
  assert.deepEqual(mergeProgress(mergeProgress(a, b), b), mergeProgress(a, b));
});

test("rejects invalid scores, course numbers and dates", () => {
  assert.throws(() => parseProgress({ completed: { "1": { score: 6, at: "2026-12-01" } } }));
  assert.throws(() => parseProgress({ completed: { abc: { score: 4, at: "2026-12-01" } } }));
  assert.throws(() => parseProgress({ opened: { "1": "not a date" } }));
  assert.throws(() => parseProgress("text"));
});

test("normalizes valid progress", () => {
  const r = parseProgress({ completed: { "062": { score: 4, at: "2026-12-01" } }, last: 62 });
  assert.deepEqual(Object.keys(r.completed), ["62"]);
  assert.equal(r.last, 62);
});

test("accepts book-scoped keys and keeps 360 keys bare", () => {
  const r = parseProgress({
    completed: { "12": { score: 4, at: "2026-12-01" }, "java:05": { score: 5, at: "2026-12-02" } },
    opened: { "spring-boot:1": "2026-12-03" },
  });
  assert.deepEqual(Object.keys(r.completed).sort(), ["12", "java:5"]);
  assert.deepEqual(Object.keys(r.opened), ["spring-boot:1"]);
  assert.throws(() => parseProgress({ opened: { "360:12": "2026-12-01" } }));
  assert.throws(() => parseProgress({ opened: { "Java:1": "2026-12-01" } }));
  assert.throws(() => parseProgress({ opened: { "java:0": "2026-12-01" } }));
});
