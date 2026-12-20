"""Prices and market caps (pump-dump-scanner's store) + company figures (a CSV) -> work/inputs.json.

No valuation happens here: site/js/model.js holds every formula, for both the nightly job and the page.
Usage: python prepare.py --scanner ../pump-dump-scanner [--fundamentals path.csv]
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent
LENDERS = {"Banks", "Finance", "Insurance"}
HOLDCOS = {"Holding Company", "Investment Company"}


def num(v):
    return None if v is None or pd.isna(v) or not np.isfinite(v) else round(float(v), 4)


def growth_rule(p3, s3, roe, cfg):
    """Yearly profit growth for 5 years: halfway between the company's own record and the economy's growth
    (extreme records rarely last), no more than its ROE can fund, and between 0 and the cap.
    Returns (growth, whether a record was found)."""
    past = [min(max(x, -10), 30) for x in (p3, s3) if x is not None]
    g = (float(np.mean(past)) + cfg["economy_growth_pct"]) / 2 if past else cfg["economy_growth_pct"] / 2
    if roe is not None and roe > 0:
        g = min(g, roe * 0.9)
    return round(min(max(g, 0.0), cfg["growth_cap_pct"]), 2), bool(past)


def past_pe(mcap: pd.Series, profit: float | None, p3: float | None):
    """Median of month-end market cap / profit. Past profit is worked back from today's with the 3-year growth rate."""
    m = mcap.dropna()
    if profit is None or profit <= 0 or p3 is None or not -20 <= p3 <= 40 or m.empty:
        return None
    m = m.resample("ME").last().dropna()
    if len(m) < 18:
        return None
    years = np.asarray((m.index[-1] - m.index).days) / 365.25
    return float(np.median(m.to_numpy() / (profit / (1 + p3 / 100) ** years)))


def peer_median(df: pd.DataFrame, col: str, least: int, most: int) -> pd.Series:
    """Median multiple of the companies closest in size in the same industry, or in the wider group if
    the industry has too few. A large bank is compared with large banks, not with every small lender."""
    out = pd.Series(np.nan, index=df.index)
    size = np.log(df["mcap"].clip(lower=1))
    good = df[df[col] > 0]
    for by in ("group", "industry"):                      # industry last, so it wins where it has enough
        pools = {k: g.index.to_numpy() for k, g in good.groupby(by)}
        for i in df.index:
            pool = pools.get(df.at[i, by])
            if pool is None:
                continue
            pool = pool[pool != i]
            if len(pool) < least:
                continue
            near = pool[np.argsort(np.abs(size[pool].to_numpy() - size[i]))[:most]]
            out[i] = float(np.median(df.loc[near, col]))
    return out


def betas(close: pd.DataFrame, mcap: pd.Series) -> pd.Series:
    """2-year weekly beta against the 500 largest companies, pulled a third of the way towards 1."""
    wk = np.log(close.resample("W-FRI").last()).diff().iloc[-104:]
    wk = wk.clip(-0.35, 0.35)
    big = mcap.nlargest(500).index.intersection(wk.columns)
    w = mcap[big] / mcap[big].sum()
    mkt = (wk[big] * w).sum(axis=1)
    ok = wk.count() >= 60
    b = wk.loc[:, ok].apply(lambda s: s.cov(mkt) / mkt[s.notna()].var())
    return (0.67 * b + 0.33).round(2)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--scanner", default="../pump-dump-scanner")
    ap.add_argument("--fundamentals")
    ap.add_argument("--out", default="work/inputs.json")
    a = ap.parse_args()
    src = Path(a.scanner).resolve()
    sys.path.insert(0, str(src))
    from scanner import bse, nse
    from scanner import fundamentals as fx
    from scanner.analysis import adjust_prices, one_row_per_day

    cfg = json.loads((ROOT / "config.json").read_text())
    end = nse.stored_days()[-1]
    panel = nse.load_days(max(date(2024, 2, 1), end - timedelta(days=5 * 365)), end)
    imap = nse.load_isin_map()
    aliases, _ = nse.symbol_aliases(imap)
    panel["symbol"] = panel["symbol"].replace(aliases)
    panel = one_row_per_day(panel)
    corp = nse.load_corp_actions()
    corp["symbol"] = corp["symbol"].replace(aliases)
    acts = {s: list(zip(g["ex_date"], g["factor"], g["purpose"])) for s, g in corp.groupby("symbol")}
    adj = pd.concat([adjust_prices(g, acts.get(s))[["symbol", "date", "adj_close"]] for s, g in panel.groupby("symbol")])
    closes = adj.pivot(index="date", columns="symbol", values="adj_close")
    mcaps = panel.pivot(index="date", columns="symbol", values="mcap_cr")
    last = panel.sort_values("date").groupby("symbol").last()
    isin_of = nse.current_isin(imap)
    sym_by_isin = {i: s for s, i in isin_of.items() if s in last.index}
    beta = betas(closes, last["mcap_cr"].dropna())

    # BSE-only stocks: latest price only (their market-cap history isn't published)
    blast, bsym = pd.DataFrame(), {}
    if bse.stored_days():
        bp = nse.load_days(end - timedelta(days=30), end, bse.BSE_DAILY)
        blast = bp.sort_values("date").groupby("symbol").last()
        _, tick, isin_by = bse.display_names(bse.load_scrips())
        bsym = {i: (k, "BSE:" + tick.get(k, k.split(":")[-1])) for k, i in isin_by.items() if k in blast.index}

    risk = {}
    files = sorted((src / "store" / "scores").glob("*.csv.gz"))
    if files:
        r = pd.read_csv(files[-1], dtype={"symbol": str}, keep_default_na=False)
        risk = dict(zip(r["symbol"], r["level"]))
    eq = fx.load_equity_list()
    names = {**nse.load_names(), **dict(zip(eq["symbol"], eq["name"]))}

    f = pd.read_csv(a.fundamentals or src / "inputs" / "fundamentals.csv", dtype={"ISIN Code": str, "NSE Code": str})
    val = lambda r, c: num(pd.to_numeric(r.get(c), errors="coerce")) if c in f.columns else None
    rows = []
    for _, r in f.drop_duplicates("ISIN Code").iterrows():
        isin = r["ISIN Code"]
        code = str(r.get("NSE Code") or "").strip().upper()
        sym = sym_by_isin.get(isin) or (code if code in last.index else None)
        if sym:
            q, shown = last.loc[sym], sym
        elif isin in bsym:
            k, shown = bsym[isin]
            q = blast.loc[k]
        else:
            continue
        if (pd.Timestamp(end) - q["date"]).days > cfg["stale_days"]:
            continue
        cp, mc, price = val(r, "Current Price"), val(r, "Market Capitalization"), num(q["close"])
        if not cp or not mc or not price:
            continue
        pe, pb = val(r, "Price to Earning"), val(r, "Price to book value")
        mnow = num(q["mcap_cr"])
        # a split or bonus after the figures were exported changes the share count: restate the per-share figures
        split = (mc / cp) / (mnow / price) if mnow else 1.0
        restated = not 0.87 <= split <= 1.15
        k = split if restated else 1.0
        eps = cp / pe * k if pe and pe > 0 else (val(r, "EPS") or 0) * k if val(r, "EPS") is not None else None
        if not (pe and pe > 0) and eps and eps > 0:
            eps = None                                     # earnings shown but no P/E: usually a one-off, so not used
        roe1, roe5 = val(r, "Return on equity"), val(r, "Average return on equity 5Years")
        roe = None if roe1 is None else roe1 if roe5 is None else (roe1 + roe5) / 2
        p3, s3 = val(r, "Profit growth 3Years"), val(r, "Sales growth 3Years")
        g, g_found = growth_rule(p3, s3, roe, cfg)
        profit = mc / pe if pe and pe > 0 else None
        fcf3, shares = val(r, "Free cash flow 3years"), mc / cp
        own = val(r, "Historical PE 5Years")
        own_src = "5-year figure"
        if not own and sym and not (p3 is None):
            own, own_src = past_pe(mcaps[sym], profit, p3), "worked out"
        grp, ind = str(r.get("Industry Group") or ""), str(r.get("Industry") or "")
        rows.append(dict(
            s=shown, n=names.get(sym) if sym else str(r["Name"]), i=isin, group=grp, industry=ind,
            fin=grp in LENDERS, hold=ind in HOLDCOS, price=price, date=str(q["date"].date()),
            mcap=round(mnow or mc * price / cp, 1), eps=num(eps), bv=num(cp / pb * k) if pb and pb > 0 else None,
            roe=num(roe), g=g, gf=g_found, p3=p3, cfo=val(r, "Cash from operations to net profit"),
            fcf=num(fcf3 / 3 / shares * k) if fcf3 is not None and grp not in LENDERS else None,
            pay=val(r, "Average dividend payout 3years") or val(r, "Dividend Payout Ratio"),
            pe=num(min(own, cfg["pe_cap"])) if own else None, pes=own_src if own else None,
            pb=num(min(pb5, cfg["pb_cap"])) if (pb5 := val(r, "Historical PBV 5Years")) and pb5 > 0 and grp in LENDERS else None, ipe=val(r, "Industry PE"), beta=num(beta.get(sym)) if sym else None, split=restated, risk=risk.get(shown)))
    df = pd.DataFrame(rows).drop_duplicates("s").reset_index(drop=True)
    df["cpe"], df["cpb"] = df["price"] / df["eps"].where(df["eps"] > 0), df["price"] / df["bv"].where(df["bv"] > 0)
    df["ppe"] = peer_median(df, "cpe", cfg["min_peers"], cfg["max_peers"]).fillna(df["ipe"].where(df["ipe"] > 0)).clip(upper=cfg["pe_cap"])
    df["ppb"] = peer_median(df[df["fin"]], "cpb", cfg["min_peers"], cfg["max_peers"]).clip(upper=cfg["pb_cap"]).reindex(df.index)
    df = df.drop(columns=["cpe", "cpb", "ipe"]).sort_values("mcap", ascending=False)
    recs = [{k: (None if isinstance(v, float) and not np.isfinite(v) else round(v, 3) if isinstance(v, float) else v)
             for k, v in r.items()} for r in df.to_dict("records")]
    (ROOT / "work").mkdir(exist_ok=True)
    settings = {k: v for k, v in cfg.items() if not k.startswith("_")}
    if "Source" in f.columns:                             # shown in the page footer, as the licence asks
        settings["credit"] = str(f["Source"].dropna().iloc[0])
    out = dict(date=str(end), settings=settings, rows=recs)
    (ROOT / a.out).write_text(json.dumps(out, ensure_ascii=False, allow_nan=False))
    print(f"{len(recs)} companies, prices to {end}; past P/E for {df['pe'].notna().sum()}, peer P/E for {df['ppe'].notna().sum()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
