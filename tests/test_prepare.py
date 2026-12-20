import sys
from pathlib import Path
import numpy as np, pandas as pd
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from prepare import growth_rule, past_pe, peer_median
C = {"economy_growth_pct": 10, "growth_cap_pct": 18}

def test_growth_is_pulled_to_the_economy_and_capped():
    assert growth_rule(8, 8, 30, C) == (9.0, True)
    assert growth_rule(300, 100, 50, C) == (18, True)
    assert growth_rule(20, 20, 10, C) == (9.0, True)      # can't outgrow what ROE funds
    assert growth_rule(None, None, 20, C) == (5.0, False)
    assert growth_rule(-80, -80, 5, C)[0] == 0

def test_past_pe_undoes_profit_growth():
    d = pd.date_range("2024-02-01", "2026-12-18", freq="D")
    yrs = (d[-1] - d).days / 365.25
    m = pd.Series(20 * 100 / 1.1 ** yrs, index=d)          # always traded at 20 times profit
    assert abs(past_pe(m, 100, 10) - 20) < 0.1
    assert past_pe(m, -5, 10) is None and past_pe(m[-90:], 100, 10) is None

def test_peers_are_the_closest_in_size_and_exclude_the_company():
    df = pd.DataFrame({"industry": ["b"] * 7, "group": ["B"] * 7, "mcap": [1e6, 9e5, 8e5, 7e5, 10, 11, 12], "cpe": [99, 20, 20, 20, 5, 5, 5.]})
    assert peer_median(df, "cpe", 3, 3)[0] == 20
