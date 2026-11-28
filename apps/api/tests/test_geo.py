"""Local address resolver: normalisation, matching, state file, admin routes (nothing stored but the choice)."""
import importlib
import json
import os
import sys

import pytest

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(HERE, ".."))
import geo  # noqa: E402

HEAD = '"都道府県コード","都道府県名","都道府県名カナ","都道府県名ローマ字","市区町村コード","市区町村名","市区町村名カナ","市区町村名ローマ字","大字町丁目名","大字町丁目名カナ","大字町丁目名ローマ字","小字・通称名","緯度","経度"'
ROWS = [
    ("東京都", "千代田区", "丸の内一丁目", "", 35.68156, 139.767201), ("東京都", "千代田区", "丸の内二丁目", "", 35.680022, 139.763447),
    ("東京都", "千代田区", "丸の内三丁目", "", 35.676952, 139.763476), ("東京都", "府中市", "宮西町一丁目", "", 35.6696, 139.4774),
    ("広島県", "府中市", "府中町", "", 34.5683, 133.2366), ("北海道", "石狩郡当別町", "字上当別", "", 43.240378, 141.473262),
    ("北海道", "札幌市中央区", "旭ケ丘一丁目", "", 43.04223, 141.319722), ("愛知県", "名古屋市中区", "栄三丁目", "", 35.1645, 136.9056),
    ("愛知県", "名古屋市北区", "清水一丁目", "", 35.1958, 136.9113),
    ("北海道", "旭川市", "東鷹栖一線", "十一号", 43.817276, 142.416526), ("北海道", "旭川市", "東鷹栖一線", "十五号", 43.833203, 142.431978),
]


@pytest.fixture(scope="module")
def index(tmp_path_factory):
    d = tmp_path_factory.mktemp("geo")
    csv_path = d / "latest.csv"
    csv_path.write_text(HEAD + "\n" + "\n".join(f'"x","{p}","","","x","{c}","","","{t}","","","{a}",{la},{lo}' for p, c, t, a, la, lo in ROWS) + "\n", encoding="utf-8")
    assert geo.build(csv_path, d / "towns.sqlite") == 10   # the two 小字 rows of 東鷹栖一線 are one neighbourhood
    return d / "towns.sqlite"


def test_norm():
    assert geo.kanji_to_int("一") == 1 and geo.kanji_to_int("十二") == 12 and geo.kanji_to_int("二十") == 20 and geo.kanji_to_int("x") is None
    assert geo.norm("丸の内一丁目") == geo.norm("丸の内１丁目") == "丸の内1丁目"
    assert geo.norm("旭ヶ丘") == "旭ケ丘" and geo.norm("１−９−１") == "1-9-1"


@pytest.mark.parametrize("address,label", [
    ("東京都千代田区丸の内1-9-1", "東京都千代田区丸の内一丁目"),
    ("〒100-0005 東京都千代田区丸の内１丁目９−１", "東京都千代田区丸の内一丁目"),
    ("千代田区丸の内二丁目", "東京都千代田区丸の内二丁目"),
    ("当別町上当別", "北海道石狩郡当別町字上当別"),
    ("札幌市中央区旭ヶ丘1-2", "北海道札幌市中央区旭ケ丘一丁目"),
    ("名古屋市中区栄3-1", "愛知県名古屋市中区栄三丁目"),
])
def test_resolve_best(index, address, label):
    assert geo.resolve(address, index)[0]["label"] == label


def test_resolve_choices(index):
    assert [c["label"] for c in geo.resolve("東京都千代田区丸の内", index)] == [f"東京都千代田区丸の内{k}丁目" for k in "一二三"]
    assert [c["label"] for c in geo.resolve("府中市宮西町", index)] == ["東京都府中市宮西町一丁目"]       # not Hiroshima's centre
    assert {c["label"] for c in geo.resolve("府中市", index)} == {"東京都府中市", "広島県府中市"}      # ambiguous: both centres
    assert {c["label"] for c in geo.resolve("名古屋市", index)} == {"愛知県名古屋市中区", "愛知県名古屋市北区"}
    assert geo.resolve("xyz", index) == []


def test_points_rounded_and_candidate(index):
    c = geo.resolve("東京都千代田区丸の内1", index)[0]
    assert (c["lat"], c["lon"]) == (35.68, 139.77)
    assert geo.candidate(c["id"], index)["label"] == c["label"]
    city = geo.resolve("府中市", index)[0]
    assert city["level"] == "city" and city["id"] < 0 and geo.candidate(city["id"], index)["label"] == city["label"]
    assert geo.candidate(999999, index) is None


def test_no_index(tmp_path):
    with pytest.raises(FileNotFoundError):
        geo.resolve("東京都", tmp_path / "missing.sqlite")


def test_home_state(tmp_path):
    p = tmp_path / "home.json"
    saved = geo.save_home({"label": "東京都千代田区丸の内一丁目", "level": "town", "lat": 35.68, "lon": 139.77}, p)
    assert geo.load_home(p) == saved and set(saved) == {"schema", "label", "level", "lat", "lon", "source", "set_at"}
    assert oct(p.stat().st_mode & 0o777) == "0o640"
    geo.clear_home(p); assert geo.load_home(p) is None


def test_nearest_stations(tmp_path):
    st = tmp_path / "state.json"
    st.write_text(json.dumps({"table": {"44132": {"lat": [35, 41.5], "lon": [139, 45.0], "kjName": "東京"},
                                         "46106": {"lat": [35, 26.0], "lon": [139, 39.0], "kjName": "far"}}}))
    s = geo.nearest_stations(35.68, 139.77, state_path=st)
    assert [x["name"] for x in s] == ["東京", "far"] and s[0]["km"] < 3
    assert geo.nearest_stations(35.68, 139.77, state_path=tmp_path / "none.json") == []


def test_routes(monkeypatch, tmp_path, index):
    pytest.importorskip("httpx")
    from fastapi.testclient import TestClient
    monkeypatch.setenv("HOMEPI_API_SURFACE", "admin")
    import provisioning_api
    importlib.reload(provisioning_api)
    monkeypatch.setattr(geo, "INDEX", index)
    monkeypatch.setattr(geo, "HOME_FILE", tmp_path / "home.json")
    monkeypatch.setattr(geo, "WEATHER_STATE", tmp_path / "none.json")
    audits = []
    monkeypatch.setattr(provisioning_api, "audit", lambda *a: audits.append(a))
    c = TestClient(provisioning_api.app)
    assert c.get("/api/admin/location").json() == {"home": None, "index_installed": True}
    r = c.post("/api/admin/location/resolve", json={"address": "東京都千代田区丸の内1-9-1 ビル5F"})
    cand = r.json()["candidates"][0]
    assert r.status_code == 200 and cand["label"] == "東京都千代田区丸の内一丁目"
    assert not (tmp_path / "home.json").exists()                            # resolving stores nothing
    r = c.put("/api/admin/location", json={"id": cand["id"]})
    assert r.status_code == 200 and r.json()["home"]["label"] == cand["label"]
    saved = (tmp_path / "home.json").read_text()
    assert "9-1" not in saved and "ビル" not in saved                         # the address itself is not kept
    assert all("丸の内" not in " ".join(map(str, a)) for a in audits)       # nor in the audit log
    assert c.put("/api/admin/location", json={"id": 999999}).status_code == 404
    assert c.post("/api/admin/location/resolve", json={"address": "x"}).status_code == 422
    assert c.delete("/api/admin/location").json()["home"] is None and not (tmp_path / "home.json").exists()
    monkeypatch.setattr(geo, "INDEX", tmp_path / "missing.sqlite")
    assert c.post("/api/admin/location/resolve", json={"address": "東京都"}).status_code == 503
