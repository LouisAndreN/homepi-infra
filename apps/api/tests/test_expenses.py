"""Imported expenses: merge without duplicates, pending card purchases replaced by final ones, admin surface only."""
import importlib
import os
import sys

import pytest

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(HERE, ".."))
import expenses  # noqa: E402


def it(id, date="2026-12-01", amount=1000, source="smbc_card", kind="purchase", **k):
    return {"id": id, "source": source, "kind": kind, "date": date, "shop": "Shop", "amount": amount, **k}


def put(p, *items, balance=None):
    return expenses.merge(expenses.Import(items=list(items), balance=balance), p)


def test_same_file_twice_adds_nothing(tmp_path):
    p = tmp_path / "e.json"
    assert expenses.load(p) == {"items": [], "balance": None}
    assert put(p, it("card-a"), it("card-b", "2026-12-03"))["added"] == 2
    assert put(p, it("card-a"), it("card-b", "2026-12-03")) == {"added": 0, "received": 2, "total": 2}
    assert [x["id"] for x in expenses.load(p)["items"]] == ["card-b", "card-a"]   # newest first
    assert oct(p.stat().st_mode & 0o777) == "0o600" and list(tmp_path.iterdir()) == [p]


def test_final_statement_replaces_pending(tmp_path):
    p = tmp_path / "e.json"
    put(p, it("card-usd-1", "2026-12-01", 1500, pending=True), it("card-x", "2026-12-20", 700, pending=True))
    put(p, it("card-usd-2", "2026-12-01", 1530), it("card-z", "2026-12-15"))
    assert sorted(x["id"] for x in expenses.load(p)["items"]) == ["card-usd-2", "card-x", "card-z"]
    # the old pending file imported again brings nothing back, and never undoes a final item
    put(p, it("card-usd-1", "2026-12-01", 1500, pending=True), it("card-z", "2026-12-15", pending=True))
    assert not any(x["pending"] for x in expenses.load(p)["items"] if x["id"] != "card-x") and len(expenses.load(p)["items"]) == 3


def test_newest_balance_kept(tmp_path):
    p = tmp_path / "e.json"
    put(p, balance={"date": "2026-12-20", "amount": 500000})
    put(p, balance={"date": "2026-11-20", "amount": 1})
    assert expenses.load(p)["balance"] == {"date": "2026-12-20", "amount": 500000}
    expenses.clear(p)
    assert expenses.load(p)["items"] == [] and not p.exists()
    expenses.clear(p)


@pytest.mark.parametrize("bad", [
    {"date": "2026-02-30"}, {"date": "20261201"}, {"date": "2026-W01-1"}, {"date": "1999-12-31"}, {"source": "other"}, {"kind": "x"},
    {"id": "../etc/x"}, {"amount": 10**10}, {"amount": 1.5}, {"shop": "x" * 121},
])
def test_invalid(bad):
    with pytest.raises(Exception):
        expenses.Import(items=[{**it("card-a"), **bad}])


def test_limits(tmp_path, monkeypatch):
    with pytest.raises(Exception):
        expenses.Import(items=[it(f"card-{i}") for i in range(2001)])
    monkeypatch.setattr(expenses, "MAX_ITEMS", 1)
    p = tmp_path / "e.json"
    with pytest.raises(ValueError):
        put(p, it("card-a"), it("card-b"))
    assert not p.exists()


def test_control_characters_and_unknown_fields_dropped():
    x = expenses.Import(items=[{**it("card-a"), "shop": " A\x00\nB ", "card_number": "4980"}]).items[0].model_dump()
    assert x["shop"] == "AB" and "card_number" not in x


def _client(monkeypatch, surface, path):
    pytest.importorskip("httpx")
    from fastapi.testclient import TestClient
    monkeypatch.setenv("HOMEPI_API_SURFACE", surface)
    import provisioning_api
    importlib.reload(provisioning_api)
    monkeypatch.setattr(expenses, "STATE_FILE", path)
    log = []
    monkeypatch.setattr(provisioning_api, "audit", lambda *a: log.append(a))
    return TestClient(provisioning_api.app), log


def test_routes(monkeypatch, tmp_path):
    c, log = _client(monkeypatch, "admin", tmp_path / "e.json")
    assert c.post("/api/admin/expenses", json={"items": [{**it("card-a"), "shop": "Secret shop", "amount": 98765}]}).json()["added"] == 1
    assert c.get("/api/admin/expenses").json()["items"][0]["shop"] == "Secret shop"
    assert "Secret" not in str(log) and "98765" not in str(log)
    assert c.post("/api/admin/expenses", json={"items": [{"id": "x"}]}).status_code == 422
    assert c.delete("/api/admin/expenses").status_code == 200 and c.get("/api/admin/expenses").json()["items"] == []


@pytest.mark.parametrize("method", ["GET", "POST", "DELETE"])
def test_not_on_the_device_surface(monkeypatch, tmp_path, method):
    c, _ = _client(monkeypatch, "device", tmp_path / "e.json")
    assert c.request(method, "/api/admin/expenses", json={"items": []} if method == "POST" else None).status_code == 404
