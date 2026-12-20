// work/inputs.json -> site/api/v1/values.json. Keeps yesterday's value when today's looks wrong.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { value, listed, cautions } from "./site/js/model.js";

const inp = JSON.parse(readFileSync("work/inputs.json", "utf8")), S = inp.settings;
const prevFile = process.env.PREVIOUS || "work/previous.json";
const prev = new Map();
if (existsSync(prevFile)) { const p = JSON.parse(readFileSync(prevFile, "utf8")); for (const r of p.rows) prev.set(r[0], Object.fromEntries(p.columns.map((c, i) => [c, r[i]]))); }

const FIG = ["eps", "bv", "roe", "g", "fcf", "pay"];
const COLS = ["s", "n", "i", "industry", "fin", "hold", "price", "mcap", "eps", "bv", "roe", "g", "gf", "p3", "cfo", "fcf", "pay", "pe", "pes", "pb", "ppe", "ppb", "beta", "split", "risk", "fv", "low", "high", "verdict", "listed", "held"];
const round = x => typeof x === "number" ? +x.toPrecision(6) : x ?? null;
const counts = { under: 0, fair: 0, over: 0, none: 0 };
let held = 0;
const rows = inp.rows.map(r => {
  let v = { ...r, rf: S.bond_yield_pct, erp: S.equity_premium_pct, gt: S.terminal_growth_pct }, R = value(v);
  const p = prev.get(r.s);
  v.held = false;
  // same company figures but a big jump: a price-history or peer glitch, so keep yesterday's multiples
  if (p && R.can && p.fv && !r.split && FIG.every(k => (p[k] ?? null) === round(r[k])) && Math.abs(R.base / p.fv - 1) > S.jump_pct / 100) {
    v = { ...v, pe: p.pe, ppe: p.ppe, pb: p.pb, ppb: p.ppb, beta: p.beta, held: true }; R = value(v); held++;
  }
  counts[R.verdict]++;
  Object.assign(v, { fv: R.can ? R.base : null, low: R.can ? R.low : null, high: R.can ? R.high : null, verdict: R.verdict, listed: listed(v, R, S.list_min_mcap_cr) });
  return COLS.map(c => round(v[c]));
});
// context for the page: how the typical large company looks on the same models
const gi = COLS.indexOf("price"), fi = COLS.indexOf("fv"), mi = COLS.indexOf("mcap");
const ratios = rows.filter(r => r[mi] > 20000 && r[fi]).map(r => r[gi] / r[fi]).sort((a, b) => a - b);
const typical = ratios.length ? +(ratios[ratios.length >> 1] - 1).toFixed(3) : null;
// refuse to publish a broken day
const valued = rows.length - counts.none, before = [...prev.values()].filter(p => p.verdict !== "none").length;
if (rows.length < 1000 || (before && valued < before * 0.8)) { console.error(`stopped: only ${valued} of ${rows.length} valued (previous day ${before})`); process.exit(1); }
mkdirSync("site/api/v1", { recursive: true });
const out = JSON.stringify({ date: inp.date, settings: S, counts, typical, columns: COLS, rows });
writeFileSync("site/api/v1/values.json", out);
console.log(inp.date, counts, `held ${held}, in ranking ${rows.filter(r => r[COLS.indexOf("listed")]).length}, ${(out.length / 1e6).toFixed(2)} MB`);
