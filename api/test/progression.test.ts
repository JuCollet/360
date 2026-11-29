import { test } from "node:test";
import assert from "node:assert/strict";
import { fusionner, lireProgression, vide } from "../src/progression.ts";

const p = (x: Partial<ReturnType<typeof vide>>) => ({ ...vide(), ...x });

test("garde le meilleur score et, à égalité, la validation la plus ancienne", () => {
  const a = p({ valides: { "1": { score: 4, date: "2026-12-02T00:00:00.000Z" }, "2": { score: 5, date: "2026-12-05T00:00:00.000Z" } } });
  const b = p({ valides: { "1": { score: 5, date: "2026-12-03T00:00:00.000Z" }, "2": { score: 5, date: "2026-12-01T00:00:00.000Z" } } });
  const r = fusionner(a, b);
  assert.deepEqual(r.valides["1"], { score: 5, date: "2026-12-03T00:00:00.000Z" });
  assert.deepEqual(r.valides["2"], { score: 5, date: "2026-12-01T00:00:00.000Z" });
});

test("garde la première ouverture et le dernier cours le plus récent", () => {
  const a = p({ ouverts: { "3": "2026-12-04T00:00:00.000Z" }, dernier: 3, dernierLe: "2026-12-04T00:00:00.000Z" });
  const b = p({ ouverts: { "3": "2026-12-02T00:00:00.000Z" }, dernier: 7, dernierLe: "2026-12-06T00:00:00.000Z" });
  const r = fusionner(a, b);
  assert.equal(r.ouverts["3"], "2026-12-02T00:00:00.000Z");
  assert.equal(r.dernier, 7);
});

test("la fusion est commutative et idempotente", () => {
  const a = p({ valides: { "1": { score: 4, date: "2026-12-02T00:00:00.000Z" } }, dernier: 1, dernierLe: "2026-12-02T00:00:00.000Z" });
  const b = p({ ouverts: { "9": "2026-12-01T00:00:00.000Z" }, dernier: 9, dernierLe: "2026-12-01T00:00:00.000Z" });
  assert.deepEqual(fusionner(a, b), fusionner(b, a));
  assert.deepEqual(fusionner(fusionner(a, b), b), fusionner(a, b));
});

test("refuse les scores, numéros et dates invalides", () => {
  assert.throws(() => lireProgression({ valides: { "1": { score: 6, date: "2026-12-01" } } }));
  assert.throws(() => lireProgression({ valides: { abc: { score: 4, date: "2026-12-01" } } }));
  assert.throws(() => lireProgression({ ouverts: { "1": "pas une date" } }));
  assert.throws(() => lireProgression("texte"));
});

test("normalise une progression valide", () => {
  const r = lireProgression({ valides: { "062": { score: 4, date: "2026-12-01" } }, dernier: 62 });
  assert.deepEqual(Object.keys(r.valides), ["62"]);
  assert.equal(r.dernier, 62);
});
