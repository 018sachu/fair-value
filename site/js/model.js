// Every valuation formula, used by both build.mjs (nightly) and app.js (the page), so they can't disagree.
export const ok = x => typeof x === "number" && isFinite(x);
const pos = x => ok(x) && x > 0;

/** Required yearly return: bond yield + beta x equity premium. */
export const required = v => (v.rf + Math.min(1.6, Math.max(0.7, ok(v.beta) ? v.beta : 1)) * v.erp) / 100;
/** Growth holds for 5 years, then slides to the long-run rate by year 15. */
const YEARS = 15;
const growth = (v, g, y) => { const t = v.gt / 100; return y <= 5 ? g / 100 : g / 100 + (t - g / 100) * (y - 5) / (YEARS - 5); };

export function dcf(v, g = v.g) {
  const r = required(v), t = v.gt / 100;
  if (!pos(v.fcf) || !ok(g) || r - t < 0.01) return null;
  let c = v.fcf, s = 0;
  for (let y = 1; y <= YEARS; y++) { c *= 1 + growth(v, g, y); s += c / (1 + r) ** y; }
  return s + c * (1 + t) / (r - t) / (1 + r) ** YEARS;
}
export function ddm(v, g = v.g) {
  const r = required(v), t = v.gt / 100;
  if (!pos(v.eps) || !pos(v.roe) || !ok(g) || r - t < 0.01) return null;
  const q = v.roe / 100, pay = (x, e) => Math.min(0.95, Math.max(0.1, 1 - Math.max(0, x) / e));
  let e = v.eps, s = 0;
  for (let y = 1; y <= YEARS; y++) { const x = growth(v, g, y); e *= 1 + x; s += e * pay(x, q) / (1 + r) ** y; }
  return s + e * (1 + t) * pay(t, Math.max(r, (q + r) / 2)) / (r - t) / (1 + r) ** YEARS;
}
export function residual(v, roe = v.roe) {
  const r = required(v);
  if (!pos(v.bv) || !pos(roe)) return null;
  const q = roe / 100, pay = ok(v.pay) ? Math.min(1, Math.max(0, v.pay / 100)) : 0.25;
  let b = v.bv, s = b, x = 0;
  for (let y = 1; y <= YEARS; y++) {
    const e = r + (q - r) * (1 - 0.5 * (y - 1) / (YEARS - 1));
    x = b * (e - r); s += x / (1 + r) ** y; b *= 1 + Math.min(e * (1 - pay), 0.2);
  }
  return Math.max(0, s + x * 0.6 / (1 + r - 0.6) / (1 + r) ** YEARS);
}
const times = (a, b) => pos(a) && pos(b) ? a * b : null;

export const MODELS = [
  { id: "dcf", name: "Discounted cash flow", fn: v => dcf(v), about: "Adds up the cash the business could produce for each share, in today's rupees." },
  { id: "ddm", name: "Dividend capacity", fn: v => ddm(v), about: "Values the profit left for shareholders after keeping back enough to fund growth." },
  { id: "ri", name: "Residual income", fn: v => residual(v), about: "Starts from book value and adds profit above the return shareholders require. Tends to come out low for companies that need few assets." },
  { id: "pe", name: "Own past P/E", fn: v => times(v.eps, v.pe), about: "What the share would cost at the P/E it has usually traded on. Misleading if its growth has permanently changed." },
  { id: "ppe", name: "Peer P/E", fn: v => times(v.eps, v.ppe), about: "What the share would cost at the middle P/E of companies in its industry." },
  { id: "pb", name: "Own past P/B", fn: v => times(v.bv, v.pb), about: "What the share would cost at its usual price to book value." },
  { id: "ppb", name: "Peer P/B", fn: v => times(v.bv, v.ppb), about: "What the share would cost at the middle price to book of other lenders." },
  { id: "gr", name: "Graham number", fn: v => pos(v.eps) && pos(v.bv) ? Math.sqrt(22.5 * v.eps * v.bv) : null, about: "A strict old rule based only on earnings and book value. A cautious reference, not counted by default." },
];
const MULTIPLES = ["pe", "ppe", "pb", "ppb"];

// Market-based models (P/E, P/B) carry about 70%, earning-power models about 30%.
export function weights(v) {
  if (v.fin) return { ddm: 15, ri: 10, pe: 25, ppe: 25, pb: 10, ppb: 15, gr: 0 };
  return pos(v.fcf) ? { dcf: 25, ri: 5, pe: 35, ppe: 35, gr: 0 } : { ddm: 25, ri: 5, pe: 35, ppe: 35, gr: 0 };
}
const shift = (v, k) => {
  const m = x => ok(x) ? x * (1 + 0.15 * k) : x;
  return { ...v, g: v.g + 3 * k, roe: ok(v.roe) ? v.roe + 3 * k : v.roe, rf: v.rf - k, pe: m(v.pe), ppe: m(v.ppe), pb: m(v.pb), ppb: m(v.ppb) };
};

/** Figures that can't be right: earnings or book value out of all proportion to the price, or to each other.
 *  Usually stale results (before a collapse), a share count mix-up or a one-off gain. No verdict is given. */
export function implausible(v) {
  const why = [];
  if (pos(v.price) && pos(v.eps) && v.price / v.eps < 5) why.push(`a P/E of ${(v.price / v.eps).toFixed(1)}, meaning it would earn back its whole price in under 5 years`);
  if (pos(v.price) && pos(v.bv) && v.price / v.bv < 0.2) why.push(`a book value ${(v.bv / v.price).toFixed(0)} times the price`);
  if (pos(v.eps) && pos(v.bv) && pos(v.roe)) { const z = v.eps / v.bv * 100 / v.roe; if (z > 3 || z < 0.33) why.push("earnings, book value and return on equity that don't fit together"); }
  return why;
}

/** All models, the blend, and the cautious / optimistic cases. A verdict needs 2+ models including a P/E or P/B one. */
export function value(v, w = weights(v)) {
  const lo = shift(v, -1), hi = shift(v, 1);
  const rows = MODELS.filter(m => m.id in w).map(m => ({ id: m.id, name: m.name, about: m.about, w: w[m.id], base: m.fn(v), low: m.fn(lo), high: m.fn(hi) }));
  const used = rows.filter(r => ok(r.base) && r.w > 0);
  const blend = k => { const u = used.filter(r => ok(r[k])), t = u.reduce((a, r) => a + r.w, 0); return t ? u.reduce((a, r) => a + r[k] * r.w, 0) / t : null; };
  const base = blend("base"), vals = used.map(r => r.base);
  const odd = implausible(v);
  if (pos(base) && pos(v.price) && base > 3 * v.price) odd.push(`a fair value more than 3 times the price, which real companies rarely reach`);
  const can = !odd.length && pos(base) && pos(v.price) && used.length >= 2 && used.some(r => MULTIPLES.includes(r.id));
  return { odd, rows, used, base, low: blend("low"), high: blend("high"), can, spread: vals.length ? Math.max(...vals) / Math.min(...vals) : null, verdict: can ? verdict(v.price, base) : "none", gap: can ? v.price / base - 1 : null };
}
export const verdict = (p, b) => p < b * 0.85 ? "under" : p > b * 1.15 ? "over" : "fair";

/** What today's price takes for granted: growth, or return on equity for lenders. */
export function implied(v) {
  const f = v.fin ? x => residual(v, x) : pos(v.fcf) ? x => dcf(v, x) : x => ddm(v, x);
  let [a, b] = v.fin ? [0.5, 60] : [-25, 60];
  if (!pos(v.price) || f(b) === null) return null;
  const d = x => (f(x) ?? 0) - v.price;
  if (!v.fin && !pos(v.fcf)) b = Math.min(60, v.roe || 0) ;
  if (d(a) > 0) return -Infinity;
  if (d(b) < 0) return Infinity;
  for (let i = 0; i < 50; i++) { const m = (a + b) / 2; d(m) < 0 ? a = m : b = m; }
  return (a + b) / 2;
}

/** Reasons to trust a result less. */
export function cautions(v, R) {
  const c = [];
  if (R.odd?.length) c.push(`The company figures look wrong: ${R.odd.join("; ")}. They may be old, or include a one-off gain, so no verdict is given.`);
  if (v.hold) c.push("This is a holding or investment company. Its worth lies in what it owns, which these models don't see.");
  if (R.can && R.spread > 2.5) c.push(`The models disagree widely: the highest is ${R.spread.toFixed(1)} times the lowest.`);
  if (R.can && R.verdict !== "fair" && R.low < v.price && R.high > v.price) c.push("The price sits inside the cautious to optimistic range, so modest changes could alter the verdict.");
  if (!pos(v.eps)) c.push("No steady positive earnings, so the earnings-based models are left out.");
  if (pos(v.eps) && pos(v.bv) && pos(v.roe)) { const z = v.eps / v.bv * 100 / v.roe; if (z > 1.8 || z < 0.55) c.push("This year's profit is out of line with its usual return on equity, so it may be a peak, a low or a one-off."); }
  if (ok(v.p3) && v.p3 > 40) c.push("Profit has grown unusually fast. If that fades, earnings-based values will prove too high.");
  if (!v.fin && ok(v.cfo) && v.cfo < 0.4) c.push("Little of the reported profit is arriving as cash.");
  if (v.gf === false) c.push("Past growth isn't available, so a low default is used.");
  if (v.split) c.push("The share count has changed since the company figures were taken, so per-share figures were restated.");
  if (ok(v.mcap) && v.mcap < 100) c.push("A very small company. Figures are less reliable and the price is easily moved.");
  return c;
}
/** Good enough for the home-page ranking. */
export const listed = (v, R, minCr) => R.can && !v.hold && v.mcap >= minCr && R.used.length >= 3 && R.spread <= 2.5 && v.gf !== false &&
  !(pos(v.eps) && pos(v.bv) && pos(v.roe) && (v.eps / v.bv * 100 / v.roe > 1.8 || v.eps / v.bv * 100 / v.roe < 0.55)) &&
  !(ok(v.p3) && v.p3 > 40) && !(!v.fin && ok(v.cfo) && v.cfo < 0.4) && !["CRITICAL", "HIGH"].includes(v.risk);
