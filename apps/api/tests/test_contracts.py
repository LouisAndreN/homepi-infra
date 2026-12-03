"""Contracts: validation, atomic save, admin routes only."""
import importlib
import os
import sys

import pytest

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(HERE, ".."))
import contracts  # noqa: E402

ELEC = {"enabled": True, "startDate": "2026-03-01", "standingChargePerDay": 31.2, "adjustPerKwh": -1.5,
        "tiers": [{"id": "t1", "label": "Tier 1", "from": 0, "to": 120, "ratePerKwh": 29.8},
                  {"id": "t2", "label": "Tier 2", "from": 120, "to": None, "ratePerKwh": 36.4}],
        "peakSchedule": [{"label": "Peak", "from": 9, "to": 23, "multiplier": 1.0}]}
WATER = {"enabled": True, "startDate": "2025-04-01", "amount": 6100, "everyMonths": 2, "billDate": "2026-11-20"}
OK = {"activeId": "c1", "list": [{"id": "c1", "name": "TEPCO", "currency": "JPY", "validFrom": "2024-01-01",
                                  "scope": {"type": "global"}, "utilities": {"electricity": ELEC, "water": WATER, "gas": {"enabled": False, "ratePerM3": 120}}}]}


def test_valid_keeps_from_and_drops_unknown_fields():
    out = contracts.ContractList(**OK).model_dump(by_alias=True)
    c = out["list"][0]
    assert c["utilities"]["electricity"]["tiers"][0]["from"] == 0 and c["utilities"]["electricity"]["tiers"][1]["to"] is None
    assert "validFrom" not in c and "scope" not in c and c["utilities"]["gas"]["enabled"] is False and "ratePerM3" not in c["utilities"]["gas"]
    assert c["utilities"]["water"]["billDate"] == "2026-11-20" and c["utilities"]["electricity"]["adjustPerKwh"] == -1.5


def test_old_water_rate_is_dropped():
    old = {"activeId": None, "list": [{"id": "default", "utilities": {"water": {"enabled": True, "ratePerM3": 300, "standingChargePerDay": 10}}}]}
    w = contracts.ContractList(**old).contracts[0].utilities.water
    assert w.amount == 0 and w.billDate == ""


@pytest.mark.parametrize("patch", [
    {"activeId": "nope"},
    {"list": [OK["list"][0], OK["list"][0]]},
    {"list": [{**OK["list"][0], "utilities": {"water": {**WATER, "billDate": "2026-13-01"}}}]},
    {"list": [{**OK["list"][0], "utilities": {"water": {**WATER, "everyMonths": 0}}}]},
    {"list": [{**OK["list"][0], "utilities": {"electricity": {**ELEC, "standingChargePerDay": -1}}}]},
    {"list": [{**OK["list"][0], "id": "../etc"}]},
])
def test_invalid(patch):
    with pytest.raises(Exception):
        contracts.ContractList(**{**OK, **patch})


def test_payment_and_gas():
    # v1.69.0: every category says how it is paid; a paper one carries its bills by month; gas defaults to paper
    gas = {"enabled": True, "provider": "Tokyo Gas", "startDate": "2026-04-01", "baseFeePerMonth": 1056,
           "payment": {"method": "paper", "bills": {"2026-10": 3200, "2026-11": 4100}}}
    elec = {**ELEC, "payment": {"method": "auto", "account": "SMBC"}}
    c = contracts.ContractList(**{**OK, "list": [{**OK["list"][0], "utilities": {"electricity": elec, "gas": gas},
                                                  "subscriptions": [{"id": "nhk", "name": "NHK", "amountPerMonth": 1100, "payment": {"method": "paper"}}]}]}).contracts[0]
    assert c.utilities.gas.payment.bills["2026-11"] == 4100 and c.utilities.electricity.payment.account == "SMBC"
    assert c.utilities.water.payment.method == "auto" and contracts.Gas().payment.method == "paper"
    assert c.subscriptions[0].payment.method == "paper"


@pytest.mark.parametrize("pay", [{"method": "cash"}, {"bills": {"2026-13": 1}}, {"bills": {"2026-11": -5}}, {"account": "x" * 61}])
def test_payment_invalid(pay):
    with pytest.raises(Exception):
        contracts.ContractList(**{**OK, "list": [{**OK["list"][0], "utilities": {"rent": {"enabled": True, "payment": pay}}}]})


def test_phone_and_base_fee():
    # v1.71.0
    c = contracts.ContractList(**{**OK, "list": [{**OK["list"][0], "utilities": {"electricity": {**ELEC, "baseFeePerMonth": 935},
        "phone": {"enabled": True, "provider": "ahamo", "baseFeePerMonth": 2970, "payment": {"bills": {"2026-11": 3410}}}}}]}).contracts[0]
    assert c.utilities.electricity.baseFeePerMonth == 935 and c.utilities.phone.payment.method == "auto"
    assert c.utilities.phone.payment.bills["2026-11"] == 3410 and contracts.Contract(id="x").utilities.electricity.baseFeePerMonth is None


def test_save_load_atomic(tmp_path):
    p = tmp_path / "contracts.json"
    contracts.save(contracts.ContractList(**OK), p)
    assert contracts.load(p)["list"][0]["utilities"]["water"]["amount"] == 6100
    assert contracts.load(tmp_path / "none.json")["list"] == []
    assert not list(tmp_path.glob(".*.tmp"))


def test_routes(monkeypatch, tmp_path):
    pytest.importorskip("httpx")
    from fastapi.testclient import TestClient
    monkeypatch.setenv("HOMEPI_API_SURFACE", "admin")
    import provisioning_api
    importlib.reload(provisioning_api)
    monkeypatch.setattr(provisioning_api.contracts, "STATE_FILE", tmp_path / "contracts.json")
    monkeypatch.setattr(provisioning_api, "audit", lambda *a, **k: None)
    c = TestClient(provisioning_api.app)
    assert c.get("/api/admin/contracts").json()["list"] == []
    assert c.put("/api/admin/contracts", json={**OK, "activeId": "x"}).status_code == 422
    assert c.put("/api/admin/contracts", json=OK).status_code == 200
    assert c.get("/api/admin/contracts").json()["list"][0]["utilities"]["electricity"]["tiers"][0]["from"] == 0


def test_device_surface_has_no_contracts(monkeypatch):
    pytest.importorskip("httpx")
    from fastapi.testclient import TestClient
    monkeypatch.setenv("HOMEPI_API_SURFACE", "device")
    import provisioning_api
    importlib.reload(provisioning_api)
    assert TestClient(provisioning_api.app).get("/api/admin/contracts").status_code == 404


INCOME = {"salary": {"enabled": True, "startDate": "2026-09-01", "payDay": {"mode": "day", "day": 25}, "amounts": {"2026-09": 310000}},
          "bonuses": {"enabled": True, "items": [{"id": "summer", "label": "Summer", "month": 6, "day": None}], "amounts": {"2026:summer": 400000}}}


def test_internet_and_income():
    data = {**OK, "list": [{**OK["list"][0], "utilities": {**OK["list"][0]["utilities"], "internet": {"enabled": True, "startDate": "2026-04-01", "amountPerMonth": 6200}}}], "income": INCOME}
    out = contracts.ContractList(**data).model_dump(by_alias=True)
    assert out["list"][0]["utilities"]["internet"]["amountPerMonth"] == 6200
    assert out["income"]["salary"]["amounts"] == {"2026-09": 310000} and out["income"]["bonuses"]["items"][0]["day"] is None
    assert contracts.ContractList(**OK).income is None   # not sent


def test_save_without_income_keeps_it(tmp_path):
    p = tmp_path / "contracts.json"
    contracts.save(contracts.ContractList(**{**OK, "income": INCOME}), p)
    contracts.save(contracts.ContractList(**OK), p)
    assert contracts.load(p)["income"]["salary"]["amounts"] == {"2026-09": 310000}


@pytest.mark.parametrize("income", [
    {"salary": {"amounts": {"2026-13": 1}}},
    {"salary": {"amounts": {"2026-09": -5}}},
    {"salary": {"amounts": {"2026-09": True}}},
    {"salary": {"payDay": {"mode": "weekly"}}},
    {"bonuses": {"amounts": {"2026:../x": 1}}},
    {"bonuses": {"items": [{"id": "a", "month": 6}, {"id": "a", "month": 12}]}},
    {"bonuses": {"items": [{"id": "a", "month": 13}]}},
    {"bonuses": {"items": [{"id": "a", "month": 1}, {"id": "b", "month": 6}, {"id": "c", "month": 12}]}},
    {"account": {"balance": 1, "asOf": "2026-02-30x"}},
])
def test_invalid_income(income):
    with pytest.raises(Exception):
        contracts.ContractList(**{**OK, "income": income})


def test_names_and_account():
    data = {**OK, "list": [{**OK["list"][0], "utilities": {"electricity": {**ELEC, "provider": "TEPCO", "plan": "Standard S"}, "water": WATER}}],
            "income": {**INCOME, "salary": {**INCOME["salary"], "company": "ACME"}, "account": {"balance": 1234567, "asOf": "2026-12-03"}}}
    out = contracts.ContractList(**data).model_dump(by_alias=True)
    assert out["list"][0]["utilities"]["electricity"]["provider"] == "TEPCO" and out["list"][0]["utilities"]["water"]["provider"] == ""
    assert out["income"]["account"] == {"balance": 1234567, "asOf": "2026-12-03"} and out["income"]["salary"]["company"] == "ACME"


def test_fixed_salary():
    inc = {"salary": {"enabled": True, "fixed": True, "fixedAmount": 300000}}
    out = contracts.ContractList(**{**OK, "income": inc}).model_dump(by_alias=True)
    assert out["income"]["salary"]["fixed"] is True and out["income"]["salary"]["fixedAmount"] == 300000
    with pytest.raises(Exception):
        contracts.ContractList(**{**OK, "income": {"salary": {"fixedAmount": -1}}})


def test_rent_and_subscriptions():
    c = {**OK["list"][0], "utilities": {**OK["list"][0]["utilities"], "rent": {"enabled": True, "provider": "Agency", "amountPerMonth": 93000}},
         "subscriptions": [{"id": "s1", "name": "Netflix", "amountPerMonth": 1490}]}
    out = contracts.ContractList(**{**OK, "list": [c]}).model_dump(by_alias=True)
    assert out["list"][0]["utilities"]["rent"]["amountPerMonth"] == 93000 and out["list"][0]["subscriptions"][0]["name"] == "Netflix"
    with pytest.raises(Exception):
        contracts.ContractList(**{**OK, "list": [{**c, "subscriptions": [{"id": "s1"}, {"id": "s1"}]}]})
