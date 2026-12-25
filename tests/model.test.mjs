import test from "node:test"; import assert from "node:assert/strict";
import { value, dcf, implied, cautions, listed } from "../site/js/model.js";
const base = { price: 100, eps: 5, bv: 30, roe: 16, g: 8, pe: 20, ppe: 22, beta: 1, rf: 7.2, erp: 5, gt: 6, mcap: 5000, fcf: 5 };
test("a flat-growth cash flow equals the perpetuity formula", () => {
  const v = { ...base, g: 6 }; assert.ok(Math.abs(dcf(v) - 5 * 1.06 / (0.122 - 0.06)) < 1e-6); });
test("cautious < base < optimistic", () => { const R = value(base); assert.ok(R.can && R.low < R.base && R.base < R.high); });
test("implied growth reproduces the price", () => { const g = implied(base); assert.ok(Math.abs(dcf(base, g) - 100) < 0.01); });
test("no verdict without a market multiple or for losses", () => {
  assert.equal(value({ ...base, pe: null, ppe: null }).verdict, "none");
  assert.equal(value({ ...base, eps: -3, fcf: null }).verdict, "none"); });
test("risky or odd companies stay out of the ranking", () => {
  const ok = { ...base, bv: 40, roe: 18, p3: 10, cfo: 1, gf: true }, R = value(ok); assert.ok(listed(ok, R, 1000));
  for (const bad of [{ risk: "HIGH" }, { hold: true }, { mcap: 10 }, { p3: 90 }, { cfo: 0.1 }]) { const v = { ...ok, ...bad }; assert.ok(!listed(v, value(v), 1000)); assert.ok(bad.risk || cautions(v, value(v)).length); } });
test("impossible figures get no verdict", () => {
  for (const bad of [{ eps: 25 }, { bv: 900 }, { roe: 2 }]) assert.equal(value({ ...base, ...bad }).verdict, "none"); });
