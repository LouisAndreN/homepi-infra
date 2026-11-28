import sys; sys.dont_write_bytecode = True  # never leave a .pyc next to the deployed script
import datetime as dt, importlib.machinery, importlib.util, io, json, os, tempfile, urllib.error
HERE = os.path.dirname(__file__)
loader = importlib.machinery.SourceFileLoader("f", os.path.join(HERE, "..", "files", "homepi-forecast"))
spec = importlib.util.spec_from_loader("f", loader); f = importlib.util.module_from_spec(spec); loader.exec_module(f)
VPFD = json.load(open(os.path.join(HERE, "fixtures", "jma-vpfd-130010.json"), encoding="utf-8"))
OFFICE = json.load(open(os.path.join(HERE, "fixtures", "jma-forecast-130000.json"), encoding="utf-8"))
AREA = {"offices": {"130000": {}}, "class10s": {"130010": {"name": "東京地方"}, "040010": {}, "040020": {}, "140010": {}},
        "class15s": {"130011": {"parent": "130010"}, "040011": {"parent": "040010"}, "040021": {"parent": "040020"}, "140011": {"parent": "140010"}},
        "class20s": {"1310100": {"parent": "130011"}, "0410001": {"parent": "040011"}, "0410002": {"parent": "040021"}, "1410000": {"parent": "140011"}}}
JST = f.JST

fails = 0
def ok(c, m):
    global fails
    fails += not c
    print(f"  {'ok ' if c else 'BAD'} {m}")

ok([f.word_code(w) for w in ["晴れ", "くもり", "雨", "雨または雪", "雪", "曇", "雷"]] == [0, 3, 61, 68, 71, 3, None], "JMA words -> WMO codes")
ok(f.last_slot(dt.datetime(2026, 11, 29, 0, 41, tzinfo=JST)) == dt.datetime(2026, 11, 28, 23, 35, tzinfo=JST), "slot after midnight: 23:35 the day before")
ok(f.last_slot(dt.datetime(2026, 11, 29, 5, 35, tzinfo=JST)).hour == 5, "slot at 05:35")
ok(f.forecast_areas("13101", AREA) == ["130010"] and f.forecast_areas("14110", AREA) == ["140010"], "area of a ward, of a designated city's ward >= 10")
ok(f.forecast_areas("04101", AREA) == ["040010", "040020"] and f.forecast_areas("99999", AREA) == [], "split city: two areas; unknown: none")

pops = {"times": ["2026-11-28T18:00:00+09:00", "2026-11-29T00:00:00+09:00", "2026-11-29T06:00:00+09:00"], "pops": ["10", "", "30"]}
ok(f.pop_at(pops, dt.datetime(2026, 11, 29, 9, tzinfo=JST)) == 30 and f.pop_at(pops, dt.datetime(2026, 11, 29, 3, tzinfo=JST)) is None
   and f.pop_at(pops, dt.datetime(2026, 11, 30, 9, tzinfo=JST)) is None, "6-hour window probability, blank and out of range: none")

ts = VPFD["areaTimeSeries"]
cache = {"areas": {"130010": {"issued": VPFD["reportDateTime"], "times": [t["dateTime"] for t in ts["timeDefines"]], "weather": ts["weather"]}},
         "pops": {a["area"]["code"]: {"times": OFFICE[0]["timeSeries"][1]["timeDefines"], "pops": a["pops"]} for a in OFFICE[0]["timeSeries"][1]["areas"]}}
lines = f.lines_for("130010", cache)
t0 = int(dt.datetime(2026, 11, 28, 18, tzinfo=JST).timestamp())
ok(len(lines) == 10 and lines[0] == f"weather_forecast,source=jma code=3i,pop=10i,issued={int(dt.datetime(2026, 11, 28, 19, tzinfo=JST).timestamp())}i {t0}000000000", lines[0])
ok(lines[1].startswith("weather_forecast,source=jma code=0i,"), "21:00 clear (晴れ)")
ok(f.lines_for("999999", cache) == [], "area not in the cache: nothing")

# main(): national download when a slot has passed, home area picked locally, cache reused otherwise
calls = []
def fake(url, timeout=15):
    calls.append(url)
    if url.endswith("area.json"): return AREA
    if "/VPFD/130010.json" in url: return VPFD
    if "/forecast/130000.json" in url: return OFFICE
    raise urllib.error.HTTPError(url, 404, "nf", {}, io.BytesIO())
f.fetch_json = fake
f.time.sleep = lambda s: None
with tempfile.TemporaryDirectory() as tmp:
    f.DIR = tmp
    f.HOME_FILE = os.path.join(tmp, "home.json")
    json.dump({"label": "x", "lat": 35.68, "lon": 139.77, "city_code": "13101"}, open(f.HOME_FILE, "w"))
    out = io.StringIO(); real = sys.stdout; sys.stdout = out
    AREA["class10s"] = {"130010": {}}                      # one area: the download must succeed for most areas
    rc = f.main(); sys.stdout = real
    got = out.getvalue().splitlines()
    ok(rc == 0 and len(got) == 10 and all(l.startswith("weather_forecast,source=jma") for l in got), "first run: national download, home area emitted")
    ok(any("/VPFD/130010.json" in u for u in calls) and any("/forecast/130000.json" in u for u in calls), "VPFD of every area and every office fetched")
    ok(not any("13101" in u for u in calls), "no request names the municipality")
    st = json.load(open(os.path.join(tmp, "forecast-state.json")))
    calls.clear(); sys.stdout = io.StringIO(); rc = f.main(); sys.stdout = real
    ok(rc == 0 and calls == [], "second run in the same slot: cached, no request")
    json.dump({"label": "x", "lat": 0, "lon": 0}, open(f.HOME_FILE, "w"))
    out = io.StringIO(); sys.stdout = out; f.main(); sys.stdout = real
    ok(out.getvalue() == "", "home without a municipality: no forecast")
    os.remove(f.HOME_FILE); out = io.StringIO(); sys.stdout = out; f.main(); sys.stdout = real
    ok(out.getvalue() == "", "no home set: no forecast")
    # a failed national download keeps the previous forecast
    json.dump({"label": "x", "lat": 0, "lon": 0, "city_code": "13101"}, open(f.HOME_FILE, "w"))
    json.dump(dict(st, refreshed=0), open(os.path.join(tmp, "forecast-state.json"), "w"))
    f.fetch_json = lambda url, timeout=15: AREA if url.endswith("area.json") else (_ for _ in ()).throw(urllib.error.URLError("down"))
    out = io.StringIO(); err = io.StringIO(); sys.stdout, sys.stderr = out, err
    rc = f.main(); sys.stdout, sys.stderr = real, sys.__stderr__
    ok(rc == 0 and len(out.getvalue().splitlines()) == 10 and "previous forecast kept" in err.getvalue(), "download failure: logged, previous forecast still emitted")

print("FAILED" if fails else "all ok"); sys.exit(1 if fails else 0)
