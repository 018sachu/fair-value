# fair-value: notes for Claude
Part of nextsession.in with the scanner, brief and margins. README.md has the flow.
- Ask before every commit or push. Never set PUBLISH or commit company figures without being asked.
- All formulas live in `site/js/model.js`, shared by the nightly job and the page. Never copy a formula elsewhere.
- Don't change weights or `config.json` unless asked; they move every verdict. After a change run `node check.mjs`:
  if most large companies fall on one side, look for a modelling fault before accepting it.
- `site/css/style.css` and `site/js/theme.js` are copies of the scanner's: change them there first. Own styles go in `fair.css`.
- The CSP in `site/_headers` forbids inline scripts.
- Never say buy or sell. Keep the notice and keep the site out of search engines.
- `bharat.py` is the licensed source of company figures; Screener.in data is for private checking only and must never be published.
- Never print, log or commit the API key. Field names come from the official `bharatstock` package; the live service hasn't been tried yet.
- The repository is meant to be public: no company names with figures, fetched data, caches or artifacts in workflow runs or logs.
