"""Compares BharatStock's figures with your own Screener.in export, for private checking only -> work/comparison.md and .csv"""
from __future__ import annotations
import argparse, json, subprocess, sys
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parent
LOOK = [("EPS", "eps", 10), ("Book value", "bv", 10), ("ROE", "roe", 15), ("3-year profit growth", "p3", 25), ("3-year sales growth", "s3", 25), ("Cash from operations / profit", "cfo", 25)]
POINTS = {"roe": 2.5, "p3": 4, "s3": 3, "cfo": 0.25}   # gaps this small don't matter, whatever the percentage


def figures(f):
    c = lambda n: pd.to_numeric(f[n], errors="coerce") if n in f else pd.Series(float("nan"), index=f.index)
    # worked back from price / multiple, so a different price date doesn't show up as a difference
    eps = (c("Current Price") / c("Price to Earning")).where(c("Price to Earning") > 0, c("EPS"))
    return pd.DataFrame({"isin": f["ISIN Code"], "name": f["Name"], "mcap": c("Market Capitalization"), "eps": eps, "bv": c("Current Price") / c("Price to book value"),
                         "roe": c("Return on equity"), "p3": c("Profit growth 3Years"), "s3": c("Sales growth 3Years"), "cfo": c("Cash from operations to net profit")}).drop_duplicates("isin")


def close(a, b, key, pct):
    d = (a - b).abs()
    return (d <= b.abs() * pct / 100) | (d <= POINTS.get(key, 0))


def verdicts(csv, scanner):
    """Fair values from one source, with the nightly job's own code."""
    subprocess.run([sys.executable, "prepare.py", "--scanner", scanner, "--fundamentals", csv, "--out", "work/cmp.json"], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    js = ('import{readFileSync}from"node:fs";import{value}from"./site/js/model.js";const d=JSON.parse(readFileSync("work/cmp.json")),S=d.settings;'
          'const P=process.argv[1]?JSON.parse(readFileSync(process.argv[1])):{};'
          'console.log(JSON.stringify(d.rows.map(r=>{const v={...r,...(P[r.i]||{}),rf:S.bond_yield_pct,erp:S.equity_premium_pct,gt:S.terminal_growth_pct},R=value(v);return{i:r.i,fv:R.can?R.base:null,verdict:R.verdict,peers:{ppe:v.ppe,ppb:v.ppb,fin:v.fin}}})))')
    return lambda peers="": {r["i"]: r for r in json.loads(subprocess.run(["node", "--input-type=module", "-e", js, *([peers] if peers else [])], cwd=ROOT, check=True, capture_output=True, text=True).stdout)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scanner", default="../pump-dump-scanner")
    ap.add_argument("--screener")
    ap.add_argument("--bharat", default="work/bharat.csv")
    ap.add_argument("--totals-only", action="store_true", help="no company names or figures anywhere: for runs other people can open")
    a = ap.parse_args()
    scr = a.screener or str(Path(a.scanner) / "inputs" / "fundamentals.csv")
    S, B = (figures(pd.read_csv(p, dtype={"ISIN Code": str})) for p in (scr, ROOT / a.bharat))
    m = B.merge(S, on="isin", suffixes=("_b", "_s"))
    if m.empty:
        sys.exit("No company appears in both files.")
    band = pd.cut(m["mcap_s"], [0, 1000, 20000, 1e12], labels=["Small", "Medium", "Large"])
    L = [f"# BharatStock against your Screener.in file", "", f"{len(m)} companies in both. " + ("Totals only; run it on your own computer to see which companies differ." if a.totals_only else "For private checking; don't publish this."), "",
         "| Figure | Companies with both | Close enough | Missing in BharatStock | Small | Medium | Large |", "|---|---|---|---|---|---|---|"]
    score = {}
    for label, k, pct in LOOK:
        have = m[f"{k}_b"].notna() & m[f"{k}_s"].notna()
        good = close(m[f"{k}_b"], m[f"{k}_s"], k, pct) & have
        m[f"{k}_ok"] = good.where(have)
        miss = (m[f"{k}_b"].isna() & m[f"{k}_s"].notna()).sum()
        cell = lambda w: f"{good[w].sum() / (have & w).sum():.0%}" if (have & w).sum() else "–"
        score[k] = good.sum() / have.sum() if have.sum() else None
        L.append(f"| {label} (within {pct}%) | {have.sum()} | {cell(have)} | {miss} | " + " | ".join(cell(band == b) for b in ("Small", "Medium", "Large")) + " |")
    # same peer multiples on both sides, so only the company's own figures can change the verdict
    vs = verdicts(scr, a.scanner)()
    pf = ROOT / "work" / "peers.json"
    pf.write_text(json.dumps({i: r["peers"] for i, r in vs.items()}))
    vb = verdicts(str(ROOT / a.bharat), a.scanner)(str(pf))
    both = [i for i in m["isin"] if vs.get(i, {}).get("fv") and vb.get(i, {}).get("fv")]
    same = sum(vs[i]["verdict"] == vb[i]["verdict"] for i in both)
    flip = sum({vs[i]["verdict"], vb[i]["verdict"]} == {"under", "over"} for i in both)
    m["fv_screener"], m["fv_bharat"] = (m["isin"].map(lambda i, v=v: v.get(i, {}).get("fv")) for v in (vs, vb))
    if both:
        L += ["", f"**Verdicts:** {same} of {len(both)} are the same ({same / len(both):.0%}); {flip} swing from undervalued to overvalued or back. "
              "The free plan has about a year of history, so growth is often missing there and some differences come from that."]
    worst = m[(m["eps_ok"] == False) | (m["bv_ok"] == False)].sort_values("mcap_s", ascending=False).head(25)  # noqa: E712
    if len(worst) and not a.totals_only:
        f = lambda x: "–" if pd.isna(x) else f"{x:,.2f}"
        L += ["", "## Largest companies where EPS or book value differs", "", "| Company | EPS BharatStock | EPS Screener | Book BharatStock | Book Screener |", "|---|---|---|---|---|"]
        L += [f"| {str(r.name_s).replace('|', ' ')} | {f(r.eps_b)} | {f(r.eps_s)} | {f(r.bv_b)} | {f(r.bv_s)} |" for r in worst.itertuples()]
    good = [score.get(k) for k in ("eps", "bv")]
    L += ["", "**Reading it:** " + ("EPS and book value agree for at least 90% of companies, so it looks safe to move on to a paid month." if all(x is not None and x >= .9 for x in good)
          else "EPS or book value agrees for fewer than 90% of companies. Look at which companies differ before paying: a consolidated/standalone mix or unadjusted splits are the usual causes.")]
    (ROOT / "work").mkdir(exist_ok=True)
    (ROOT / "work" / "comparison.md").write_text("\n".join(L) + "\n")
    if not a.totals_only:
        m.drop(columns=["name_b", "mcap_b"]).to_csv(ROOT / "work" / "comparison.csv", index=False)
    print("\n".join(L))


if __name__ == "__main__":
    main()
