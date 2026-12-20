"""Company figures from BharatStock API -> a CSV with the column names prepare.py already reads.

  python bharat.py trial --scanner DIR     about 36 requests: 300 companies' headline figures, 30 companies' statements
  python bharat.py full  --scanner DIR     every company; stops at the daily budget and continues on the next run

The key comes from the BHARATSTOCK_API_KEY environment variable only. It is never printed or saved.
Everything fetched is kept in work/bharat/, so nothing is requested twice.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parent
BASE = os.environ.get("BHARATSTOCK_BASE", "https://bharatstockapi.com")
CACHE = ROOT / "work" / "bharat"
PAGE = 50
REFRESH_DAYS = 80          # statements are re-read about once a quarter, or sooner when EPS changes


class Stop(Exception):
    """Budget or quota used up: keep what we have and finish tidily."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):      # never carry the key to another address
        return None


class Api:
    def __init__(self, key: str, budget: int, pause: float = 0.3):
        self.key, self.left, self.used, self.pause = key, budget, 0, pause
        self.open = urllib.request.build_opener(_NoRedirect).open

    def get(self, path: str, **params):
        """JSON, or None if the company isn't known. Failed tries count towards the budget too."""
        url = BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
        for attempt in range(3):
            if self.left <= 0:
                raise Stop("this run's request budget is used up")
            self.left -= 1
            self.used += 1
            time.sleep(self.pause)
            req = urllib.request.Request(url, headers={"X-API-Key": self.key, "Accept": "application/json", "User-Agent": "fair-value/1.0"})
            try:
                with self.open(req, timeout=40) as r:
                    return json.load(r)
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    return None
                if e.code == 429:
                    raise Stop("the plan's daily limit is reached (it resets at 05:30 IST)")
                if e.code == 401:
                    sys.exit("BharatStock refused the key. Check the BHARATSTOCK_API_KEY secret.")
                if e.code in (403, 422):
                    sys.exit(f"BharatStock refused the request {path} (HTTP {e.code}).")
                if attempt == 2:
                    raise Stop(f"BharatStock answered HTTP {e.code}")
            except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
                if attempt == 2:
                    raise Stop(f"BharatStock couldn't be reached ({type(e).__name__})")
            time.sleep(self.pause * 5 * (attempt + 1))


def _load(name, default):
    p = CACHE / name
    return json.loads(p.read_text()) if p.exists() else default


def _save(name, obj):
    CACHE.mkdir(parents=True, exist_ok=True)
    p = CACHE / name
    p.with_suffix(".tmp").write_text(json.dumps(obj))
    p.with_suffix(".tmp").replace(p)


def n(x):
    return float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) else None


def rows_of(page):
    return page.get("data") or [] if isinstance(page, dict) else []


def screen(api, page):
    return api.get("/v1/screener", sort_by="market_cap", sort_order="desc", page=page, page_size=PAGE)


# ── what a company's yearly statements tell us ───────────────────────────
def _profit(r):
    v = n(r.get("net_profit_attributable_to_owners"))
    return v if v is not None else n(r.get("net_profit"))


def _cagr(new, old, years):
    return ((new / old) ** (1 / years) - 1) * 100 if new and old and new > 0 and old > 0 and years else None


def from_statements(rows: list, eps_now: float | None) -> dict:
    """Growth, cash and past multiples. Only ratios between figures of the same year or basis are used,
    so it doesn't matter whether the service reports crores, lakhs or rupees."""
    ys = {}
    for r in rows:
        m = re.search(r"(\d{4})-\d\d-\d\d", str(r.get("period_end_date") or ""))
        if r.get("period_type") == "annual" and m:
            ys.setdefault(int(m.group(1)), r)               # newest first, so the first one seen wins
    if not ys:
        return {}
    last = max(ys)
    top, out = ys[last], {}
    same = {y: r for y, r in ys.items() if r.get("consolidation_type") == top.get("consolidation_type")}
    if last - 3 in same:
        out["p3"] = _cagr(_profit(top), _profit(same[last - 3]), 3)
        out["s3"] = _cagr(n(top.get("revenue")), n(same[last - 3].get("revenue")), 3)
    cash = [(n(r.get("cash_flow_operating")), n(r.get("capex")), _profit(r)) for y, r in sorted(same.items())[-3:]]
    cash = [c for c in cash if c[0] is not None and c[2]]
    profit = sum(c[2] for c in cash)
    if cash and profit > 0:
        out["cfo"] = sum(c[0] for c in cash) / profit
        if len(cash) == 3 and all(c[1] is not None for c in cash) and eps_now and eps_now > 0:
            # free cash flow per share = its share of profit x today's earnings per share
            out["fcf_ps"] = (sum(c[0] - abs(c[1]) for c in cash) / profit) * eps_now
    eq = lambda r: n(r.get("equity_attributable_to_owners")) or n(r.get("total_equity"))
    recent = [same[y] for y in sorted(same)[-6:]]
    pes = [p for r in recent if (p := n(r.get("pe_ratio"))) and 0 < p < 300]
    if len(pes) >= 3:
        out["pe5"] = median(pes)
    pbs = [p * _profit(r) / eq(r) for r in recent if (p := n(r.get("pe_ratio"))) and 0 < p < 300 and (_profit(r) or 0) > 0 and (eq(r) or 0) > 0]
    if len(pbs) >= 3:
        out["pb5"] = median(pbs)
    roes = [_profit(r) / eq(r) * 100 for r in recent[-5:] if _profit(r) is not None and (eq(r) or 0) > 0]
    if len(roes) >= 3:
        out["roe5"] = sum(roes) / len(roes)
    out["format"], out["years"] = str(top.get("statement_format") or ""), len(same)
    return out


def lender_group(sector, industry, fmt):
    t = f"{industry or ''} {'' if industry else sector or ''}".lower()
    if fmt.lower() == "bank" or re.search(r"\bbanks?\b", t):
        return "Banks"
    if re.search(r"insurance", t) and "broker" not in t:
        return "Insurance"
    if re.search(r"asset management|broking|broker|exchange|depositor|rating|distributor|capital market", t):
        return None
    if fmt.lower() == "nbfc" or re.search(r"nbfc|non.banking|housing finance|microfinance|financial institution", t):
        return "Finance"
    return None


def table(screened: dict, statements: dict, details: dict, isins: dict) -> list[dict]:
    out = []
    for k, s in screened.items():
        price, cap, eps = n(s.get("price")), n(s.get("market_cap")), n(s.get("eps"))
        isin = isins.get(k) or (details.get(k) or {}).get("isin")
        if not price or not cap or not isin:
            continue
        f = from_statements((statements.get(k) or {}).get("rows", []), eps)
        d = details.get(k) or {}
        bv, sector, ind = n(s.get("book_value_per_share")), s.get("sector"), d.get("industry")
        shares = cap / price                                  # crore shares: the screener gives market cap in crores
        pe = n(s.get("pe_ratio")) or (price / eps if eps and eps > 0 else None)
        out.append({
            "Source": "BharatStock API", "Name": s.get("company_name"), "NSE Code": s["symbol"] if s.get("exchange") != "BSE" else "",
            "ISIN Code": isin, "Industry Group": lender_group(sector, ind, f.get("format", "")) or sector, "Industry": ind or sector,
            "Current Price": price, "Market Capitalization": cap, "EPS": eps, "Price to Earning": pe if pe and pe > 0 else None,
            "Price to book value": n(s.get("pb_ratio")) or (price / bv if bv and bv > 0 else None), "Return on equity": n(s.get("roe")),
            "Average return on equity 5Years": f.get("roe5"), "Profit growth 3Years": f.get("p3"), "Sales growth 3Years": f.get("s3"),
            "Cash from operations to net profit": f.get("cfo"),
            "Free cash flow 3years": f["fcf_ps"] * shares * 3 if f.get("fcf_ps") is not None else None,
            "Historical PE 5Years": f.get("pe5"), "Historical PBV 5Years": f.get("pb5"), "Years of statements": f.get("years")})
    return out


def isin_lookup(scanner: Path) -> dict:
    """'NSE:SYMBOL' / 'BSE:TICKER' -> ISIN, from the lists the scanner already keeps."""
    sys.path.insert(0, str(scanner))
    from scanner import bse, nse
    out = {"NSE:" + s: i for s, i in nse.current_isin(nse.load_isin_map()).items()}
    scrips = bse.load_scrips()
    if not scrips.empty:
        _, tick, by = bse.display_names(scrips)
        for k, i in by.items():
            if k in tick:
                out["BSE:" + str(tick[k])] = i
    return out


def main() -> int:
    import pandas as pd
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["trial", "full"])
    ap.add_argument("--scanner", default="../pump-dump-scanner")
    ap.add_argument("--budget", type=int, help="most requests this run (trial 36, full 480)")
    ap.add_argument("--min-mcap", type=float, default=0, help="full: skip statements of companies below this (Rs crore)")
    ap.add_argument("--out", default=str(ROOT / "work" / "bharat.csv"))
    a = ap.parse_args()
    key = os.environ.get("BHARATSTOCK_API_KEY", "").strip()
    if not key:
        sys.exit("Set BHARATSTOCK_API_KEY first (a repository secret on GitHub, or an environment variable on your computer).")
    api = Api(key, a.budget or (36 if a.mode == "trial" else 480), float(os.environ.get("BHARATSTOCK_PAUSE", "0.3")))
    today = date.today().isoformat()
    screened, statements, details = _load("screener.json", {}), _load("statements.json", {}), _load("details.json", {})
    k_of = lambda s: f"{s.get('exchange') or 'NSE'}:{s.get('symbol')}"
    isins = isin_lookup(Path(a.scanner).resolve())
    try:
        meta = _load("meta.json", {})
        if meta.get("day") != today or meta.get("mode") != a.mode:
            meta = {"day": today, "mode": a.mode, "pages": []}
        first = None
        if 1 not in meta["pages"]:
            first = screen(api, 1)
            meta["total"] = int(((first or {}).get("pagination") or {}).get("total_pages") or 1)
        total = meta["total"]
        # trial: pages spread from the largest companies to small ones, since small ones are where data goes wrong
        pages = list(range(1, total + 1)) if a.mode == "full" else sorted({1, 4, 12, 30, 45, 60} & set(range(1, total + 1)) | {1})
        for p in pages:
            if p in meta["pages"]:
                continue
            got = first if p == 1 and first else screen(api, p)
            for s in rows_of(got):
                screened[k_of(s)] = {**s, "page": p}
            meta["pages"].append(p)
            _save("screener.json", screened)
            _save("meta.json", meta)
        order = sorted(screened, key=lambda k: -(n(screened[k].get("market_cap")) or 0))
        if a.mode == "trial":
            by = {}
            for k in order:
                by.setdefault(screened[k].get("page"), []).append(k)
            order = [k for group in zip(*[v[::max(1, len(v) // 10)] for v in by.values()]) for k in group] if by else []
        else:
            order = [k for k in order if (n(screened[k].get("market_cap")) or 0) >= a.min_mcap]
        for k in order:
            ex, sym = k.split(":", 1)
            old, eps = statements.get(k), n(screened[k].get("eps"))
            stale = not old or (date.today() - date.fromisoformat(old["day"])).days > REFRESH_DAYS or (old.get("eps") != eps and old["day"] != today)
            path = "/v1/stocks/" + urllib.parse.quote(sym, safe="")
            if a.mode == "full" and k not in details:
                d = api.get(path, exchange=ex) or {}
                details[k] = {"industry": d.get("industry"), "isin": d.get("isin")}
                _save("details.json", details)
            if stale:
                got = api.get(path + "/financials", period_type="annual", page_size=10, exchange=ex)
                statements[k] = {"day": today, "eps": eps, "rows": rows_of(got)}
                _save("statements.json", statements)
        print("everything wanted has been fetched")
    except Stop as e:
        print(f"stopped early: {e}. Run it again tomorrow to continue.")
    rows = table(screened, statements, details, isins)
    if not rows:
        sys.exit("No companies could be read, so no file was written.")
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(rows).to_csv(a.out, index=False)
    print(f"{api.used} requests used; {len(screened)} companies screened, {len(statements)} with statements, {len(rows)} written to {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
