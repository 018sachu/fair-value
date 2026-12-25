# Fair Value Finder
What every NSE and BSE company looks worth, recalculated each weekday evening. Fourth tool of nextsession.in.

```
pump-dump-scanner/store (prices, market cap, splits) ─┐
company figures (fundamentals.csv)  ──────────────────┼─► prepare.py ─► build.mjs ─► site/api/v1/values.json ─► site
config.json (bond yield, limits)  ────────────────────┘                    └── site/js/model.js (all formulas)
```
Nothing is downloaded from the exchanges here: the scanner has already done it.

## Run it
```bash
git clone https://github.com/018sachu/pump-dump-scanner ../pump-dump-scanner
pip install -r requirements.txt
python prepare.py --scanner ../pump-dump-scanner && node build.mjs
python -m http.server 8000 --directory site
```
Tests: `python -m pytest -q` and `node --test tests/*.mjs`. `node check.mjs` prints well-known companies and how the market splits.

## Company figures from BharatStock
`bharat.py` writes the same columns as a Screener.in export, so nothing else changes. Standard library only; the key is
read from `BHARATSTOCK_API_KEY` and never saved.

1. **Trial (free plan):** add the secret `BHARATSTOCK_API_KEY`, then Actions -> trial -> Run workflow. About 36 requests:
   headline figures for 300 companies of all sizes and statements for about 30. The report is on the run's page.
   It shows totals only, because anyone can open a run in a public repository. For the company-by-company list, run
   `bharat.py trial` and `compare.py` on your own computer. The free plan has about a year of history, so growth mostly can't be checked.
2. **Full load (paid plan):** `python bharat.py full --scanner ../pump-dump-scanner --budget 480`, repeated daily until it says
   everything is fetched; `--min-mcap 1000` does the larger companies first. Then use `work/bharat.csv` as the figures.
   Statements are re-read about every 80 days, or sooner when a company's EPS changes.

`compare.py` checks it against a Screener.in file. That report is for private use. The nightly job isn't switched to
BharatStock yet: do that after the trial, together with the paid plan.

## Upkeep
- Monthly: `bond_yield_pct` in `config.json`.
- After each results season: new company figures.

## Checks before publishing
Per-share figures are restated after a split or bonus. A fair value that jumps over 25% while the company figures are
unchanged keeps yesterday's multiples. The job stops if far fewer companies than the day before can be valued.

## Before going live
1. Company figures from a source whose licence allows public display (a Screener.in export does not).
2. Ask NSE Data & Analytics about showing closing prices.
3. Advice on whether SEBI's Research Analyst rules apply.
Then set the repository variable `PUBLISH` to `true` and add `fairvalue.nextsession.in` in Cloudflare Pages.
