import { value, weights, implied, cautions, MODELS, ok } from "./model.js";
const $ = i => document.getElementById(i), app = $("app");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const inr = n => "₹" + (n < 100 ? (Math.round(n * 10) / 10) : Math.round(n)).toLocaleString("en-IN");
const pc = n => Math.round(n * 10) / 10 + "%", cr = n => "₹" + Math.round(n).toLocaleString("en-IN") + " Cr";
const day = d => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const NAME = { under: "Undervalued", fair: "Fairly valued", over: "Overvalued", none: "No verdict" };
const gapText = g => (g > 0 ? "+" : "") + Math.round(g * 100) + "%";
const key = s => "s-" + s.replace(/[^A-Za-z0-9]/g, "-");
const lvl = (k, g) => `<span class="lvl ${k}">${((k === "under" || k === "over") && Math.abs(g) <= 0.25 ? "slightly " : "") .toUpperCase() + NAME[k].toUpperCase()}</span>`;
let D, all = [], byKey = new Map(), f = { v: "", size: 1000, q: "", n: 50 };

const line = x => `<a class="row" href="#${key(x.s)}">${lvl(x.verdict, x.gap)}<span><b>${esc(x.n)}</b><small>${esc(x.s)} · ${esc(x.industry)}</small></span><span class="r">${inr(x.price)}<small>price</small></span><span class="r">${x.fv ? inr(x.fv) : "n/a"}<small>fair value</small></span><span class="g">${x.fv ? gapText(x.gap) : "–"}</span></a>`;

/* search */
function search(q) {
  q = q.trim().toUpperCase(); if (!q) return [];
  const sc = x => { const s = x.s.replace("BSE:", ""), n = x.n.toUpperCase(); return s === q ? 0 : n.startsWith(q) ? 1 : s.startsWith(q) ? 2 : n.includes(" " + q) ? 3 : n.includes(q) || x.i === q ? 4 : 9; };
  return all.map(x => [sc(x), x]).filter(a => a[0] < 9).sort((a, b) => a[0] - b[0] || b[1].mcap - a[1].mcap).slice(0, 8).map(a => a[1]);
}
function suggest(form, input, box) {
  let hit = [], at = -1;
  const show = () => { box.innerHTML = hit.map((x, i) => `<button type="button" data-k="${key(x.s)}" class="${i === at ? "on" : ""}">${esc(x.n)}<span>${esc(x.s)}</span></button>`).join("") || (input.value.trim() ? '<button type="button" disabled>No company found</button>' : ""); box.hidden = !box.innerHTML; };
  const open = k => { box.hidden = true; input.value = ""; input.blur(); go(k); };
  input.oninput = () => { hit = search(input.value); at = -1; show(); };
  input.onkeydown = e => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at = Math.max(0, Math.min(hit.length - 1, at + (e.key === "ArrowDown" ? 1 : -1))); show(); } if (e.key === "Escape") box.hidden = true; };
  form.onsubmit = e => { e.preventDefault(); if (!hit.length) hit = search(input.value); if (hit.length) open(key(hit[Math.max(0, at)].s)); else show(); };
  box.onmousedown = e => { const b = e.target.closest("[data-k]"); if (b) { e.preventDefault(); open(b.dataset.k); } };
  input.onblur = () => setTimeout(() => { box.hidden = true; }, 150);
}

/* pages */
function home() {
  const c = D.counts, n = all.length, best = all.filter(x => x.listed && x.verdict === "under").sort((a, b) => a.gap - b.gap), dear = all.filter(x => x.listed && x.verdict === "over").sort((a, b) => b.gap - a.gap);
  app.innerHTML = `<section class="hero"><div><h1>Is the price<br><em>a fair one?</em></h1>
  <p class="lede">Search any listed company to see what it looks worth. Several valuation models work it out from its earnings, book value, growth, past multiples and peers, then say why.</p>
  <form class="find" id="find"><input id="q" placeholder="Company name or symbol" aria-label="Company name or symbol" autocomplete="off"><button class="cta">Find value</button><div class="sug" id="sug" hidden></div></form></div>
  <div class="card"><span class="muted">${n.toLocaleString("en-IN")} NSE and BSE companies · prices of ${day(D.date)}</span>
  <div class="levelbar">${Object.keys(NAME).map(k => `<span class="${k}" style="width:${c[k] / n * 100}%"></span>`).join("")}</div>
  <div class="levelkeys">${Object.keys(NAME).map(k => `<a href="#all" data-v="${k}">${lvl(k, 1)}<b>${c[k].toLocaleString("en-IN")}</b></a>`).join("")}</div></div></section>
  <p class="note" style="margin-top:40px">${D.typical === null ? "" : `On these models, the typical large company trades ${Math.abs(D.typical * 100).toFixed(0)}% ${D.typical >= 0 ? "above" : "below"} its fair value, so compare companies with each other as well as with zero. `}Estimates only, not investment advice.</p>
  ${[["Furthest below fair value", "The models broadly agree on these, and none is rated high risk by the Pump & Dump Scanner.", best, "under"], ["Furthest above fair value", "Price well ahead of what the models support.", dear, "over"]].map(([h, p, l, v]) => `<section class="section"><div class="section-head"><div><h2>${h}</h2><p>${p} ${cr(D.settings.list_min_mcap_cr)} and larger.</p></div><a href="#all" data-v="${v}">See all →</a></div><div class="list">${l.slice(0, 10).map(line).join("") || '<p class="empty">None today.</p>'}</div></section>`).join("")}`;
  suggest($("find"), $("q"), $("sug"));
}
function stocks() {
  app.innerHTML = `<h1>All stocks</h1><div class="filters" style="margin-top:24px"><div class="frow"><span class="lbl">Verdict</span>${["", ...Object.keys(NAME)].map(k => `<button class="pill" data-fv="${k}">${k ? NAME[k] : "All"}</button>`).join("")}</div>
  <div class="frow"><span class="lbl">Size</span>${[[20000, "Large, 20,000 Cr+"], [1000, "1,000 Cr+"], [0, "Any size"]].map(([k, n]) => `<button class="pill" data-fs="${k}">${n}</button>`).join("")}</div>
  <div style="max-width:360px"><input id="fq" placeholder="Filter by name, symbol or industry" aria-label="Filter by name, symbol or industry"></div></div><div class="resultbar" id="rb"></div><div class="list" id="ls"></div><div class="more"><button id="mr">Show more</button></div>`;
  $("fq").value = f.q; $("fq").oninput = e => { f.q = e.target.value; f.n = 50; paint(); }; $("mr").onclick = () => { f.n += 100; paint(); };
  paint();
}
const filtered = () => { const q = f.q.trim().toUpperCase(); return all.filter(x => (!f.v || x.verdict === f.v) && x.mcap >= f.size && (!q || (x.n + " " + x.s + " " + x.industry).toUpperCase().includes(q))).sort((a, b) => f.v === "over" ? b.gap - a.gap : f.v === "none" ? b.mcap - a.mcap : (a.gap ?? 1e9) - (b.gap ?? 1e9)); };
function paint() {
  const L = filtered(); document.querySelectorAll("[data-fv]").forEach(b => b.classList.toggle("on", b.dataset.fv === f.v)); document.querySelectorAll("[data-fs]").forEach(b => b.classList.toggle("on", +b.dataset.fs === f.size));
  $("rb").textContent = `${L.length.toLocaleString("en-IN")} companies, ${f.v === "over" ? "highest price against fair value" : f.v === "none" ? "largest" : "lowest price against fair value"} first`; $("ls").innerHTML = L.slice(0, f.n).map(line).join("") || '<p class="empty">Nothing matches these filters.</p>'; $("mr").hidden = L.length <= f.n;
}

const FIG = [["price", "Market price", "₹"], ["eps", "Earnings per share", "₹, last 12 months"], ["bv", "Book value per share", "₹"], ["fcf", "Free cash flow per share", "₹, if known"], ["roe", "Return on equity", "%, usual level"], ["g", "Growth, next 5 years", "% a year"], ["pe", "Own past P/E", "times"], ["ppe", "Peer P/E", "times"], ["pb", "Own past P/B", "times, if known"], ["ppb", "Peer P/B", "times"], ["beta", "Beta", "kept between 0.7 and 1.6"], ["rf", "Government bond yield", "%, 10 year"], ["erp", "Extra return for shares", "% over bonds"], ["gt", "Growth after year 15", "% a year"]];
function stock(x0) {
  const fresh = () => ({ ...x0, rf: D.settings.bond_yield_pct, erp: D.settings.equity_premium_pct, gt: D.settings.terminal_growth_pct });
  let v = fresh(), w = weights(v), edited = false;
  app.innerHTML = `<a class="back" href="#all">← All stocks</a><div id="res"></div>
  <section class="section"><h2>The models, and how much each counts</h2><p class="muted">Change a weight if you trust one method more. Set it to 0 to leave it out.</p><div class="list" id="mds"></div></section>
  <section class="section"><h2>The figures behind it</h2><p class="muted">Company figures can be wrong or a quarter old. Compare the key ones with the latest results. Everything recalculates as you edit.</p><div class="ins" id="ins"></div><button id="undo">Undo my edits</button></section>`;
  const form = () => {
    $("mds").innerHTML = MODELS.filter(m => m.id in w).map(m => `<div class="md"><b>${m.name}</b><span class="mono" id="m-${m.id}"></span><p>${m.about}</p><div><label for="w-${m.id}">Weight</label><input id="w-${m.id}" data-w="${m.id}" type="number" min="0" max="100" step="5" value="${w[m.id]}"></div></div>`).join("");
    $("ins").innerHTML = FIG.filter(([k]) => v.fin ? k !== "fcf" : k !== "pb" && k !== "ppb").map(([k, n, u]) => `<label for="i-${k}">${n}<small>${u}</small><input id="i-${k}" data-k="${k}" type="number" step="any" value="${ok(v[k]) ? +v[k].toFixed(2) : ""}"></label>`).join("");
  };
  const draw = () => {
    const R = value(v, w), can = R.can, X0 = Math.max(v.price || 0, ...R.rows.map(r => Math.max(r.high || 0, r.base || 0)), 1) * 1.06, X = n => Math.min(100, n / X0 * 100);
    const pr = v.price > 0 ? `<s style="left:${X(v.price)}%"></s>` : "", bar = r => ok(r.base) ? `<i style="left:${X(r.low ?? r.base)}%;width:${Math.max(.5, X(r.high ?? r.base) - X(r.low ?? r.base))}%"></i><u style="left:${X(r.base)}%"></u>` : "";
    const im = implied(v), fin = v.fin, why = [], x1 = n => n.toFixed(1);
    if (can) {
      why.push(`${R.used.filter(r => r.base > v.price).length} of the ${R.used.length} models counted put its value above the market price.`);
      if (v.eps > 0) { const a = [v.pe && `${x1(v.pe)} in the past`, v.ppe && `${x1(v.ppe)} for similar-sized peers`].filter(Boolean); why.push(`It costs ${x1(v.price / v.eps)} times earnings${a.length ? ", against " + a.join(" and ") : ""}.`); }
      if (fin && v.bv > 0) why.push(`It costs ${x1(v.price / v.bv)} times book value${v.ppb ? `, against ${x1(v.ppb)} for similar-sized lenders` : ""}.`);
      if (ok(v.roe)) why.push(`It usually earns ${pc(v.roe)} on shareholders' money${v.p3 !== null && ok(v.p3) ? `, and profit has ${v.p3 >= 0 ? "grown" : "shrunk"} ${pc(Math.abs(v.p3))} a year over 3 years` : ""}.`);
      if (ok(R.low)) why.push(R.low >= v.price ? "Even the cautious case comes out above the price." : `In the cautious case it is worth ${pc((1 - R.low / v.price) * 100)} less than the price.`);
    }
    const W = cautions(v, R); if (R.odd.length) why.length = 0; if (["CRITICAL", "HIGH"].includes(v.risk)) W.unshift(`The Pump & Dump Scanner rates this stock ${v.risk.toLowerCase()} risk today.`);
    if (v.held && !edited) W.push("Today's inputs moved unusually, so yesterday's multiples are used.");
    $("res").innerHTML = `<section class="card verdict"><div><div class="title"><h1>${esc(v.n)}</h1><span class="muted">${esc(v.s)}</span></div><div style="margin-top:12px">${can ? lvl(R.verdict, R.gap) : lvl("none")}${edited ? ' <span class="badge">Your figures</span>' : ""}</div>
    <div class="meta"><span>Price ${inr(v.price || 0)}</span>${can ? `<span>${Math.abs(R.gap) < .01 ? "About level with" : pc(Math.abs(R.gap) * 100) + (R.gap < 0 ? " below" : " above")} fair value</span>` : "<span>Not enough usable figures for a verdict</span>"}<span>Market cap ${cr(v.mcap)}</span><span>${day(D.date)}</span><span>${esc(v.industry)}</span></div></div>
    <div class="vr" style="text-align:right"><div class="big">${can ? inr(R.base) : "–"}</div><span class="muted">${can ? `fair value · ${inr(R.low)} to ${inr(R.high)}` : "no fair value"}</span></div></section>
    <div class="cols"><section class="card"><h2>${can ? "Why" : "Why there's no verdict"}</h2><ul class="reasons">${why.map(t => `<li><span class="dot"></span><span>${esc(t)}</span></li>`).join("")}</ul><ul class="warn">${W.map(t => `<li>${esc(t)}</li>`).join("")}</ul></section>
    <section class="card"><h2>Value by model</h2><div class="vbars">${v.price > 0 ? `<div class="vb key"><span></span><div class="rt"><em style="left:${Math.min(78, Math.max(22, X(v.price)))}%">price ${inr(v.price)}</em></div><span></span></div>` : ""}${can ? `<div class="vb tot"><span>Blended value</span><div class="rt">${bar(R)}${pr}</div><span class="v">${inr(R.base)}</span></div>` : ""}${R.rows.map(r => `<div class="vb ${ok(r.base) && r.w > 0 ? "" : "off"}"><span>${r.name}${r.w > 0 ? "" : " (not counted)"}</span><div class="rt">${bar(r)}${pr}</div><span class="v">${ok(r.base) ? inr(r.base) : "n/a"}</span></div>`).join("")}</div><p class="legend">The dot is each model's value. The band runs from its cautious to its optimistic case.</p></section></div>
    <div class="cols" style="margin-top:40px"><section class="card"><h2>What today's price assumes</h2>${im === null ? '<p class="p">This needs positive earnings and return on equity.</p>' : !isFinite(im) ? `<p class="p">${im > 0 ? "No believable growth rate explains this price on earning power alone. Buyers are counting on the market continuing to pay a high multiple." : "Even shrinking profits would justify this price on earning power alone."}</p>` : `<p class="imp">${pc(im)}</p><p class="p">${fin ? `return on equity to start with, fading slowly. It usually earns ${ok(v.roe) ? pc(v.roe) : "an unknown amount"}.` : `${v.fcf > 0 ? "cash flow" : "profit"} growth a year for 5 years, on earning power alone. This page expects ${pc(v.g)}.`} Ask yourself which is more believable.</p>`}</section>
    <section class="card"><h2>If things go worse or better</h2><div class="sc">${[["Cautious", R.low], ["Base", R.base], ["Optimistic", R.high]].map(([a, b]) => `<div>${a}<b>${can && ok(b) ? inr(b) : "–"}</b>${can && ok(b) ? gapText(b / v.price - 1) + " vs price" : ""}</div>`).join("")}</div><p class="muted" style="font-size:13px">Cautious: growth and ROE 3 points lower, required return 1 point higher, multiples 15% lower. Optimistic is the reverse.</p></section></div>`;
    for (const r of R.rows) $("m-" + r.id).textContent = ok(r.base) ? inr(r.base) : "n/a";
  };
  form(); draw();
  $("ins").oninput = e => { const k = e.target.dataset.k; if (k) { v[k] = e.target.value === "" ? (["rf", "erp", "gt", "g"].includes(k) ? fresh()[k] : null) : +e.target.value; edited = true; draw(); } };
  $("mds").oninput = e => { const k = e.target.dataset.w; if (k) { w[k] = Math.max(0, +e.target.value || 0); edited = true; draw(); } };
  $("undo").onclick = () => { v = fresh(); w = weights(v); edited = false; form(); draw(); };
}
function how() {
  const S = D.settings;
  app.innerHTML = `<h1>How it works</h1><div class="prose"><p>Every weekday evening, after the Pump & Dump Scanner saves the day's prices, a job values every company again with fixed formulas. No person or AI picks the numbers on the day.</p>
  <section class="card"><h2>The verdict</h2><p>Undervalued means the price is more than 15% below the blended fair value, and overvalued more than 15% above it. Up to 25% either way, it says slightly. A verdict needs at least two models, one of them based on P/E or P/B.</p></section>
  <section class="card"><h2>The models</h2><dl class="gloss">${MODELS.map(m => `<dt>${m.name}</dt><dd>${m.about}</dd>`).join("")}</dl><p>Models based on market multiples carry about 70% of the weight and those based on earning power about 30%. Banks, NBFCs and insurers also use price to book.</p></section>
  <section class="card"><h2>What is assumed</h2><p><b>Growth:</b> halfway between the company's own 3-year record and ${S.economy_growth_pct}% for the economy, limited by what its return on equity can fund and to ${S.growth_cap_pct}% a year. It slides to ${S.terminal_growth_pct}% by year 15.</p><p><b>Required return:</b> the ${S.bond_yield_pct}% bond yield plus ${S.equity_premium_pct}% for shares, adjusted for how sharply the share moves with the market.</p><p><b>Past P/E:</b> the middle month-end value since February 2024, with past profit worked back from the 3-year growth rate. It is an estimate.</p><p><b>Peers:</b> up to ${S.max_peers} companies closest in size in the same industry.</p></section>
  <section class="card"><h2>What this can't tell you</h2><p>It suits steady, profitable companies. It works poorly for loss-making firms, new listings, holding companies, conglomerates, and cyclical businesses such as metals at a profit peak. It can't see news, management quality or one-off gains.</p></section></div>`;
}

function route() {
  const h = location.hash.slice(1) || "home", x = byKey.get(h);
  x ? stock(x) : h === "all" ? stocks() : h === "how" ? how() : home();
  document.querySelectorAll("nav a").forEach(a => a.classList.toggle("on", a.hash === "#" + (x ? "all" : ["all", "how"].includes(h) ? h : "home")));
}
function go(h) { if (location.hash === "#" + h) route(); else location.hash = h; }
addEventListener("hashchange", () => { route(); scrollTo(0, 0); });
app.addEventListener("click", e => {
  const a = e.target.closest("[data-v]"); if (a) { f = { v: a.dataset.v, size: 1000, q: "", n: 50 }; if (a.closest(".levelkeys")) f.size = 0; }
  const b = e.target.closest("[data-fv],[data-fs]"); if (b) { if ("fv" in b.dataset) f.v = b.dataset.fv; else f.size = +b.dataset.fs; f.n = 50; paint(); }
});
$("themeBtn").onclick = () => { const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; window.nsTheme ? window.nsTheme.set(t) : document.documentElement.dataset.theme = t; };
addEventListener("claude:export", e => { if ($("ls")) e.detail.setRows("#ls", filtered().map(x => ({ Company: x.n, Symbol: x.s, Industry: x.industry, Price: x.price, "Fair value": x.fv && Math.round(x.fv), Verdict: NAME[x.verdict] }))); });
try {
  D = await (await fetch("api/v1/values.json")).json();
  all = D.rows.map(r => { const o = {}; D.columns.forEach((c, i) => { o[c] = r[i]; }); o.gap = o.fv ? o.price / o.fv - 1 : null; return o; });
  for (const x of all) if (!byKey.has(key(x.s))) byKey.set(key(x.s), x);
  if (D.settings.credit) { const c = document.createElement("p"); c.textContent = "Company figures: data via " + D.settings.credit + "."; document.querySelector("footer").append(c); }
  suggest($("quick"), $("qq"), $("sug2"));
  route();
} catch (e) { console.error(e); $("loading") ? $("loading").textContent = "Today's values couldn't be loaded. Please reload the page." : 0; }
