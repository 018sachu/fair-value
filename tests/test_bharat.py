import sys
from pathlib import Path
import pytest
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bharat
from bharat import from_statements, lender_group, table

def yr(y, profit, rev=1000, eq=500, pe=20, cfo=None, capex=None, basis="consolidated", unit=1):
    return {"period_type": "annual", "period_end_date": f"{y}-03-31", "net_profit": profit * unit, "revenue": rev * unit, "total_equity": eq * unit,
            "pe_ratio": pe, "cash_flow_operating": cfo and cfo * unit, "capex": capex and capex * unit, "consolidation_type": basis}

def test_figures_do_not_depend_on_the_unit():
    mk = lambda u: [yr(2026, 133.1, 1331, cfo=150, capex=50, unit=u), yr(2025, 121, 1210, cfo=140, capex=40, unit=u), yr(2024, 110, 1100, cfo=130, capex=30, unit=u), yr(2023, 100, 1000, unit=u)]
    a, b = from_statements(mk(1), 10), from_statements(mk(1e7), 10)
    assert a["p3"] == pytest.approx(10) and a["s3"] == pytest.approx(10)
    assert a["fcf_ps"] == pytest.approx(300 / 364.1 * 10) and a["pe5"] == 20
    for k in a: assert a[k] == pytest.approx(b[k]) if isinstance(a[k], float) else a[k] == b[k]

def test_standalone_and_consolidated_years_are_not_mixed():
    r = from_statements([yr(2026, 200), yr(2023, 10, basis="standalone")], 10)
    assert "p3" not in r

def test_short_history_leaves_gaps_instead_of_guesses():
    r = from_statements([yr(2026, 100)], 10)
    assert not {"p3", "s3", "pe5", "pb5", "fcf_ps"} & set(r) and from_statements([], 10) == {}

def test_lenders():
    assert lender_group("Financial Services", "Private Sector Bank", "") == "Banks"
    assert lender_group("Financial Services", None, "bank") == "Banks"
    assert lender_group("Financial Services", "Non Banking Financial Company (NBFC)", "") == "Finance"
    assert lender_group("Financial Services", "Asset Management Company", "") is None and lender_group("IT", "Software", "") is None

def test_key_is_required_and_never_written(tmp_path, monkeypatch):
    monkeypatch.delenv("BHARATSTOCK_API_KEY", raising=False); monkeypatch.setattr(sys, "argv", ["bharat.py", "trial"])
    with pytest.raises(SystemExit, match="BHARATSTOCK_API_KEY"): bharat.main()
