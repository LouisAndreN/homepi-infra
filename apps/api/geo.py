"""Home location from an address, resolved on the Pi only (docs/runbooks/weather.md).

The local resolver works like the local DNS resolver: the Pi holds the national list of neighbourhoods
(町丁目, Geolonia japanese-addresses, CC BY 4.0: about 190,000 entries with a representative point,
downloaded once by the provisioning_api role, the same file for everyone) and matches the address here.
The address typed in the dashboard is never written anywhere (no file, no log, no audit text): only the
chosen neighbourhood and its point, rounded to 0.01° (about 1 km), are saved. That is enough for the
weather: AMeDAS stations are about 17 km apart.

  python3 geo.py --build latest.csv towns.sqlite   build the index (provisioning_api role)

State: /var/lib/homepi/location/home.json, written by the API (homepi-api), read by the weather collector
(group telegraf, setgid directory created by the telegraf role).
"""
import csv, json, math, os, re, sqlite3, sys, unicodedata
from datetime import datetime, timezone
from pathlib import Path

# v2 (v1.8.0): with the municipality code (JMA forecast area). A new name, so the role builds it fresh.
INDEX = Path(os.environ.get("HOMEPI_GEO_INDEX", "/var/lib/homepi/geo/towns-v2.sqlite"))
HOME_FILE = Path(os.environ.get("HOMEPI_LOCATION_FILE", "/var/lib/homepi/location/home.json"))
WEATHER_STATE = Path(os.environ.get("HOMEPI_WEATHER_STATE", "/var/lib/homepi/weather/state.json"))
MAX_ADDRESS = 120
KD = "〇一二三四五六七八九"


# ── Normalisation ──────────────────────────────────────────────────────────────────────────────────
def kanji_to_int(s):
    """一 .. 九十九 (and 〇-style digit strings such as 二〇) -> int; None if not a numeral"""
    if not s or any(c not in KD + "十" for c in s):
        return None
    if "十" not in s:
        return int("".join(str(KD.index(c)) for c in s))
    a, _, b = s.partition("十")
    return (KD.index(a) if a else 1) * 10 + (KD.index(b) if b else 0)


def norm(s):
    """Canonical form for matching: NFKC (full-width digits and letters), no spaces, ヶ/ヵ -> ケ, dashes
    unified, and the 丁目 number in arabic digits (一丁目 and 1丁目 match)."""
    s = unicodedata.normalize("NFKC", s or "")
    s = re.sub(r"\s+", "", s)
    s = s.replace("ヶ", "ケ").replace("ヵ", "ケ").replace("ｹ", "ケ")
    s = re.sub(r"[‐‑‒–—―−ー－]", "-", s) if re.search(r"\d[‐‑‒–—―−ー－]", s) else s
    s = re.sub(r"([〇一二三四五六七八九十]+)丁目", lambda m: f"{kanji_to_int(m.group(1))}丁目" if kanji_to_int(m.group(1)) is not None else m.group(0), s)
    return s


def strip_aza(town):
    """Users often leave out 大字 / 字: match with and without it"""
    return re.sub(r"^(大字|字)", "", town)


def short_city(city):
    """石狩郡当別町 -> 当別町 (users often leave out the district)"""
    return re.sub(r"^.+?郡", "", city)


# ── Index ──────────────────────────────────────────────────────────────────────────────────────────
def build(csv_path, db_path):
    """One row per neighbourhood (pref, city, town); its point is the row without 小字 when there is one,
    else the mean of its 小字 rows."""
    towns = {}
    with open(csv_path, encoding="utf-8", newline="") as f:
        r = csv.reader(f)
        head = next(r)
        col = {k: head.index(k) for k in ("都道府県名", "市区町村コード", "市区町村名", "大字町丁目名", "小字・通称名", "緯度", "経度")}
        for row in r:
            try:
                lat, lon = float(row[col["緯度"]]), float(row[col["経度"]])
            except ValueError:
                continue
            key = (row[col["都道府県名"]], row[col["市区町村名"]], row[col["大字町丁目名"]])
            e = towns.setdefault(key, {"main": None, "sub": [], "code": row[col["市区町村コード"]]})
            if row[col["小字・通称名"]]:
                e["sub"].append((lat, lon))
            elif e["main"] is None:
                e["main"] = (lat, lon)
    tmp = Path(str(db_path) + ".tmp")
    tmp.unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    db.executescript("""
      CREATE TABLE towns (id INTEGER PRIMARY KEY, pref TEXT, city TEXT, town TEXT,
                          ncity TEXT, nscity TEXT, ntown TEXT, nstown TEXT, lat REAL, lon REAL, code TEXT);
      CREATE INDEX towns_ncity ON towns(ncity); CREATE INDEX towns_nscity ON towns(nscity);""")
    rows = []
    for (pref, city, town), e in sorted(towns.items()):
        lat, lon = e["main"] or (sum(p[0] for p in e["sub"]) / len(e["sub"]), sum(p[1] for p in e["sub"]) / len(e["sub"]))
        rows.append((pref, city, town, norm(city), norm(short_city(city)), norm(town), norm(strip_aza(town)), lat, lon, e["code"]))
    db.executemany("INSERT INTO towns (pref, city, town, ncity, nscity, ntown, nstown, lat, lon, code) VALUES (?,?,?,?,?,?,?,?,?,?)", rows)
    db.commit(); db.close()
    os.replace(tmp, db_path)
    return len(rows)


def connect(db_path=None):
    p = Path(db_path or INDEX)
    if not p.exists():
        return None
    return sqlite3.connect(f"file:{p}?mode=ro", uri=True)


# ── Resolution ─────────────────────────────────────────────────────────────────────────────────────
def _cand(row, level="town"):
    rid, pref, city, town, lat, lon, code = row
    return {"id": rid, "level": level, "label": f"{pref}{city}{town if level == 'town' else ''}", "pref": pref, "city": city,
            "town": town if level == "town" else None, "lat": round(lat, 2), "lon": round(lon, 2), "city_code": code}


def resolve(address, db_path=None, limit=10):
    """Address -> up to `limit` candidate neighbourhoods, best first. Nothing is stored or logged."""
    db = connect(db_path)
    if db is None:
        raise FileNotFoundError("address index not installed")
    try:
        s = norm(address)[:MAX_ADDRESS]
        s = re.sub(r"^〒?\d{3}-?\d{4}", "", s)
        prefs = [p for (p,) in db.execute("SELECT DISTINCT pref FROM towns")]
        pref = next((p for p in sorted(prefs, key=len, reverse=True) if s.startswith(p)), None)
        if pref:
            s = s[len(pref):]
        where, args = ("pref = ?", [pref]) if pref else ("1", [])
        cities = db.execute(f"SELECT DISTINCT pref, city, ncity, nscity FROM towns WHERE {where}", args).fetchall()
        matches = []
        for p, city, nc, nsc in cities:
            for name in {nc, nsc}:
                if name and s.startswith(name):
                    matches.append((len(name), p, city, s[len(name):]))
        if not matches:
            # Only part of a city name typed (名古屋市 -> its wards): offer their centres
            part = [(p, city) for p, city, nc, nsc in cities if s and (nc.startswith(s) or nsc.startswith(s))]
            return [c for c in (candidate(-_first_id(db, p, city), db_path) for p, city in part[:limit]) if c]
        best = max(m[0] for m in matches)
        towns_out, cities_out = [], []
        for _, p, city, rest in [m for m in matches if m[0] == best]:
            towns = db.execute("SELECT id, pref, city, town, lat, lon, code, ntown, nstown FROM towns WHERE pref = ? AND city = ?", (p, city)).fetchall()
            # 丸の内1-9-1 -> 丸の内1丁目
            rests = {rest, re.sub(r"^(\D+?)(\d+)(?:-|番|$).*", r"\1\2丁目", rest)}
            hits = []
            for t in towns:
                for name in (t[7], t[8]):
                    if name and any(r.startswith(name) for r in rests):
                        hits.append((len(name), t))
            if hits:
                top = max(h[0] for h in hits)
                towns_out += [t for n, t in hits if n == top]
                continue
            # No neighbourhood matched in full: the ones that start with what was typed (all 丁目 of a 町)
            stem = re.match(r"^\D+", rest)
            pre = [t for t in towns if stem and (t[8].startswith(stem.group(0)) or t[7].startswith(stem.group(0)))]
            if pre:
                towns_out += pre
            else:   # the city only: its centre (mean of its neighbourhoods)
                cities_out.append((p, city, towns))
        # A neighbourhood anywhere beats a city centre elsewhere (府中市宮西町: Tokyo, not Hiroshima's centre)
        if towns_out:
            out = sorted({t[0]: t for t in towns_out}.values(), key=lambda t: (t[1], t[2], t[7]))
            return [_cand(t[:7]) for t in out][:limit]
        out = []
        for p, city, towns in cities_out:
            lat = sum(t[4] for t in towns) / len(towns); lon = sum(t[5] for t in towns) / len(towns)
            out.append(_cand((-towns[0][0], p, city, None, lat, lon, towns[0][6]), level="city"))
        return out[:limit]
    finally:
        db.close()


def _first_id(db, pref, city):
    return db.execute("SELECT min(id) FROM towns WHERE pref = ? AND city = ?", (pref, city)).fetchone()[0]


def candidate(cid, db_path=None):
    """A candidate by id (from resolve): positive = neighbourhood, negative = a city centre."""
    db = connect(db_path)
    if db is None:
        raise FileNotFoundError("address index not installed")
    try:
        if cid > 0:
            row = db.execute("SELECT id, pref, city, town, lat, lon, code FROM towns WHERE id = ?", (cid,)).fetchone()
            return _cand(row) if row else None
        ref = db.execute("SELECT pref, city, code FROM towns WHERE id = ?", (-cid,)).fetchone()
        if not ref:
            return None
        lat, lon = db.execute("SELECT avg(lat), avg(lon) FROM towns WHERE pref = ? AND city = ?", ref[:2]).fetchone()
        return _cand((cid, ref[0], ref[1], None, lat, lon, ref[2]), level="city")
    finally:
        db.close()


# ── Stations (preview: which AMeDAS stations the collector will use) ────────────────────────────────
def _km(lat1, lon1, lat2, lon2):
    p1, p2, dl = math.radians(lat1), math.radians(lat2), math.radians(lon2 - lon1)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(a))


def nearest_stations(lat, lon, n=3, state_path=None):
    """Nearest AMeDAS stations from the table the collector keeps (national file, no request here)."""
    try:
        table = json.loads(Path(state_path or WEATHER_STATE).read_text())["table"]
    except (OSError, ValueError, KeyError):
        return []
    out = []
    for sid, st in table.items():
        try:
            slat, slon = st["lat"][0] + st["lat"][1] / 60, st["lon"][0] + st["lon"][1] / 60
        except (KeyError, TypeError, IndexError):
            continue
        out.append({"id": sid, "name": st.get("kjName"), "name_en": st.get("enName"), "km": round(_km(lat, lon, slat, slon), 1)})
    return sorted(out, key=lambda s: s["km"])[:n]


# ── JMA forecast area of a municipality (national area table kept by the forecast collector) ─────────
JMA_AREA = Path(os.environ.get("HOMEPI_JMA_AREA", "/var/lib/homepi/weather/jma-area.json"))


def class20_parts(city_code, area):
    """class20 codes of a municipality: itself, its parts (split municipalities: 仙台市東部 / 西部), or the
    designated city of a ward (横浜市戸塚区 14110 -> 横浜市 1410000). Same rule as homepi-forecast."""
    c20 = (area or {}).get("class20s", {})
    for base in (city_code or "", (city_code or "")[:3] + "00"):
        parts = sorted(k for k in c20 if len(base) == 5 and k[:5] == base)
        if parts:
            return parts
    return []


def forecast_areas(city_code, area_path=None):
    """Forecast areas (class10: code, name) of a municipality, usually one; two for 18 split municipalities."""
    try:
        area = json.loads(Path(area_path or JMA_AREA).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    out = []
    for k in class20_parts(city_code, area):
        try:
            c10 = area["class15s"][area["class20s"][k]["parent"]]["parent"]
        except KeyError:
            continue
        if all(o["code"] != c10 for o in out):
            out.append({"code": c10, "name": area["class10s"][c10]["name"], "name_en": area["class10s"][c10].get("enName")})
    return out


def forecast_area(home, area_path=None):
    """The forecast area used for a home: its choice when valid, else the first one"""
    opts = forecast_areas((home or {}).get("city_code"), area_path)
    chosen = (home or {}).get("forecast_area")
    return next((o for o in opts if o["code"] == chosen), opts[0] if opts else None)


def set_forecast_area(code, path=None):
    """Choose between the forecast areas of a split municipality (stored with the home)"""
    p = Path(path or HOME_FILE)
    home = load_home(p)
    if not home or code not in [o["code"] for o in forecast_areas(home.get("city_code"))]:
        return None
    home["forecast_area"] = code
    tmp = p.with_name(f".{p.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(home, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.chmod(tmp, 0o640)
    os.replace(tmp, p)
    return home


# ── Home location state ────────────────────────────────────────────────────────────────────────────
def load_home(path=None):
    p = Path(path or HOME_FILE)
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def save_home(cand, path=None):
    p = Path(path or HOME_FILE)
    # city_code (v1.8.0): the municipality, which gives the JMA forecast area (no finer than the city)
    out = {"schema": 2, "label": cand["label"], "level": cand["level"], "lat": cand["lat"], "lon": cand["lon"],
           "pref": cand.get("pref"), "city": cand.get("city"), "city_code": cand.get("city_code"),
           "source": "geolonia japanese-addresses (CC BY 4.0)", "set_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    tmp = p.with_name(f".{p.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.chmod(tmp, 0o640)
    os.replace(tmp, p)
    return out


def clear_home(path=None):
    Path(path or HOME_FILE).unlink(missing_ok=True)


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "--build":
        print(f"geo: {build(sys.argv[2], sys.argv[3])} neighbourhoods indexed")
    else:
        print(__doc__, file=sys.stderr); sys.exit(2)
