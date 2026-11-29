# Weather at home (v1.6.0, JMA AMeDAS since v1.6.1, home set in the dashboard since v1.7.0, forecast since v1.8.0)

Hourly weather for the Energy tab: icons per day (week chart, month and year calendars), weather by hour,
sunrise and sunset on the cumulative chart.

## Privacy: nothing about the location leaves the Pi

Like the local DNS resolver, the Pi asks only questions that are the same for everyone, and answers the
local question itself:

- `https://www.jma.go.jp/bosai/amedas/const/amedastable.json`: the national station table (once a day);
- `https://www.jma.go.jp/bosai/amedas/data/latest_time.txt`: the latest observation time;
- `https://www.jma.go.jp/bosai/amedas/data/map/YYYYMMDDHHMMSS.json`: every AMeDAS station of Japan at one time.

The nearest stations are chosen on the Pi from the location in SOPS. Sunrise and sunset are computed on
the Pi (NOAA solar position, about a minute), with no request. JMA sees the Pi's IP asking for national
files, as any visitor of its website does. These JSON files feed JMA's own web pages: they are not a
documented API and can change without notice (the collector then logs an error and the dashboard says
"No weather data"). Source shown in the dashboard: 出典: 気象庁 (Government of Japan Standard Terms of Use).

## Data path

`/usr/local/sbin/homepi-weather` (role telegraf) is run by Telegraf `inputs.exec` every 15 min, as the
`telegraf` user. A state file (`/var/lib/homepi/weather/state.json`: last hour written, station table of
the day) keeps a run to one file or none; after an outage it catches up the last 24 hours. Telegraf writes
to `iot-hot`; the hourly task `downsample_iot_hot_to_archives` (part 3) copies the last 3 days to
`iot-archives` (8760 h).

| Measurement | Point | Fields |
|---|---|---|
| `weather` (tag `source=jma-amedas`) | one per hour, stamped at the hour start | `precip` (mm in the hour), `sun` (hours of sunshine in the hour), `temp` (°C at the hour end), `rh` (relative humidity % at the hour end, v1.16.0; not `humidity`, the field of the indoor sensors in the same bucket), `wind` (m/s, 10-minute mean at the hour end, v1.16.0), `is_day` (≥ 30 min of daylight), `dist_km` (farthest station used), `code` (WMO, derived) |
| `weather_daily` (tag `source=local`) | one per local day, 00:00 Asia/Tokyo | `sunrise`, `sunset` (Unix seconds) |

Each element comes from the nearest station that measured it that hour (within 40 km): about 1,300
stations measure precipitation, about 840 also temperature; sunshine is measured at fewer stations.

## Forecast of the day (v1.8.0)

`/usr/local/sbin/homepi-forecast` (role telegraf, Telegraf `inputs.exec` every 15 min) gives the hours to come:
the JMA 地域時系列予報, the dominant weather of each 3-hour slot until tomorrow 24:00 (晴れ, くもり, 雨,
雨または雪, 雪) for the forecast area (一次細分区域, class10) of the home, with the probability of
precipitation of its 6-hour window. The Energy chart draws it in dashed outline over the hours to come
(a clear night is a moon, from the computed sunrise and sunset); the observed weather replaces it as the
hours pass. After midnight the whole coming day is forecast.

- **Privacy, as for the observations:** a refresh downloads the forecast of every area of Japan
  (`/bosai/jmatile/data/wdist/VPFD/<class10>.json`, 142 files) and of every office
  (`/bosai/forecast/data/forecast/<office>.json`, 58 files, for the probabilities), the same files for
  everyone, and picks the home's area on the Pi. About 200 small files, at most once per slot (02:35,
  05:35 ... 23:35 JST): about 1,600 requests and a few MB a day. Every other run re-emits the cached
  forecast of the home area (no request).
- **Area of the home:** from the municipality of the home set in Settings (`city_code` in home.json) through
  the JMA area table (`/bosai/common/const/area.json`, refreshed daily, kept in
  `/var/lib/homepi/weather/jma-area.json`): a ward of a designated city uses the city (横浜市戸塚区 -> 横浜市);
  18 municipalities are split between two areas (仙台市 東部 / 西部): Settings offers the choice
  (`PUT /api/admin/location/forecast-area`). Without a home set in Settings (only the SOPS default), there is
  no forecast. A home saved with v1.7.0 has no municipality: pick it again.
- **Data:** measurement `weather_forecast` (tag `source=jma`) in iot-hot, one point per slot stamped at its
  start: `code` (WMO: 0 clear, 3 cloudy, 61 rain, 68 rain or snow, 71 snow), `pop` (%), `issued` (Unix s). A
  newer forecast overwrites the same points. Not archived (a past forecast is of no use here). Cache files:
  `forecast.json`, `forecast-state.json` in `/var/lib/homepi/weather`.
- **Failure:** a refresh that gets less than half of the areas keeps the previous forecast and logs
  `homepi-forecast: ... previous forecast kept` in the Telegraf journal.

## Local archive of the national files

Every national file the collector fetches is also kept, gzipped and unchanged:
`/var/lib/homepi/weather/amedas/YYYY/MM/DDHH.json.gz` (one per hour), plus `tables/amedastable-YYYYMMDD-<hash>.json.gz`
each time the station table changes (stations move or close: an old file is read with the table of its time).
JMA keeps these files only a few days; the archive lets the weather be recomputed later (a better rule,
more fields such as humidity or wind, another location after a move) with no request at all:

```bash
sudo env $(sudo grep '^HOMEPI_WEATHER_' /var/lib/secrets/telegraf.env | xargs) \
  /usr/local/sbin/homepi-weather --reprocess 2026-12-01 2026-12-31 > /tmp/weather-reprocess.lp
```

Size: about 20 kB per hour, 0.2 GB a year (measured on 2026-11-28: 520 kB for 24 hours and the station
table); check with `sudo du -sh /var/lib/homepi/weather/amedas`. It is excluded from the nightly state backup (it would
grow every backup): the derived points are in InfluxDB and covered by its backups; the raw archive is a
bonus that a disk loss would take with it. A write error (full disk) is logged and never stops the weather.

## Weather code (derived from observations)

- Precipitation ≥ 0.5 mm in the hour (gauge resolution): rain (61/63/65 by intensity), or snow (71/73/75)
  at 1.5 °C or below. A rule of thumb: sleet near the threshold can go either way.
- Dry, with at least 30 min of daylight: sunshine over the daylight part of the hour: ≥ 70 % clear,
  ≥ 20 % partly cloudy, otherwise cloudy.
- Dry at night: no code. Cloud cover is not observed, so nothing is claimed; the dashboard shows no icon,
  and the tooltip says "Dry (night: cloud cover not observed)".
- Not observable at all: fog, drizzle, thunderstorms.

## Release steps when the task Flux changes

The influxdb role only checks the downsample task (`homepi-influx-check`): it never rewrites it. A release
that changes `downsample_iot_hot_to_archives.flux` needs the live task updated first, or its precheck fails
with `flux DIFFERENT` (what held v1.6.0 at first). With the new file in the repository:

```bash
# laptop
scp ansible/roles/influxdb/files/tasks/downsample_iot_hot_to_archives.flux homepi:/tmp/downsample.flux
# on the Pi (ssh homepi), as root (sudo -i)
export INFLUX_TOKEN=$(cat /var/lib/secrets/influx-admin.token) INFLUX_HOST=http://127.0.0.1:8086 INFLUX_ORG=iot-org
TID=$(influx task list --json | python3 -c 'import json,sys; print(next(t["id"] for t in json.load(sys.stdin) if t["name"]=="downsample_iot_hot_to_archives"))')
influx task update --id "$TID" --file /tmp/downsample.flux > /dev/null
influx task list --json | python3 -c 'import json,sys; t=next(t for t in json.load(sys.stdin) if t["name"]=="downsample_iot_hot_to_archives"); print("identical" if t["flux"].strip()==open("/tmp/downsample.flux").read().strip() else "DIFFERENT")'
rm /tmp/downsample.flux; exit
```

## Location

**Set in the dashboard (v1.7.0):** Settings → Home location. The address is matched on the Pi against a local
copy of the national list of neighbourhoods (町丁目, Geolonia japanese-addresses, CC BY 4.0, about 190,000
entries with a representative point), like the local DNS resolver: no request carries it. The address is
never written anywhere (no file, no log, no audit text); only the neighbourhood picked in the list is
saved, its point rounded to 0.01° (about 1 km), in `/var/lib/homepi/location/home.json` (written by the
admin API as homepi-api, read by the collector through the group telegraf, setgid directory). The weather
follows from the next collector run (15 min). Routes (admin surface): `GET /api/admin/location`,
`POST /api/admin/location/resolve` (answers candidates, stores nothing), `PUT /api/admin/location` (an id from
the candidates: the coordinates come from the index, never from the client), `DELETE /api/admin/location`.

The list is downloaded once by the provisioning_api role from a pinned commit with its checksum
(`api_geo_csv_url`, `api_geo_csv_sha256`; the same file for everyone) to `/var/lib/homepi/geo/`, and indexed
into `towns-v2.sqlite` (with the municipality code since v1.8.0; read-only for the API). Best effort: if the download fails the release goes on, the
search answers 503 and the operator default stays. Re-downloadable, so not in the nightly backup. To move to
a newer list: change the URL commit and the checksum together. Matching: prefecture optional, district (郡)
optional, 大字/字 optional, 丁目 in kanji or digits, `1-9-1` read as 一丁目; a partial city (名古屋市) offers its
wards, an unknown neighbourhood falls back to the city centre.

**Operator default:** `ansible/secrets/weather.sops.yaml`, keys `weather_lat` and `weather_lon` (decimal
degrees), used while no home is set in the dashboard (and after "Use the operator default instead"). The role
checks they are plain numbers and writes them to `/var/lib/secrets/telegraf.env` (root, 0600, read by systemd).
The script refuses a location outside Japan (AMeDAS covers Japan only).

```bash
cd ~/homepi-infra
printf 'weather_lat: "35.68"\nweather_lon: "139.77"\n' > ansible/secrets/weather.sops.yaml \
  && sops --encrypt --in-place ansible/secrets/weather.sops.yaml \
  && sops -d ansible/secrets/weather.sops.yaml
```

Without this file the run fails at the SOPS lookup (precheck), the release is held, nothing changes
(what happened to v1.6.0).

## Checks

```bash
sudo journalctl -u telegraf --since "-1h" | grep -i weather          # errors only; silence is good
sudo cat /var/lib/homepi/weather/state.json | python3 -c 'import json,sys,datetime as d; s=json.load(sys.stdin); print("last hour end", d.datetime.fromtimestamp(s["last_end"]), "table", s["table_day"])'
sudo bash -c 'INFLUX_TOKEN=$(cat /var/lib/secrets/influx-operator.token) influx query --host http://127.0.0.1:8086 --org iot-org \
  "from(bucket: \"iot-hot\") |> range(start: -6h) |> filter(fn: (r) => r._measurement == \"weather\") |> last()"'
```

## Backfill (once, after the upgrade)

JMA keeps the national files only for a short time (days, not months): the backfill fills what is still
served and reports how many hours were not. Older days cannot be backfilled privately: the per-station
history would tell JMA which station (an area of about 15 km) is asked for, so it is not done.

```bash
END=$(date -d '-1 day' +%F); START=$(date -d '-14 days' +%F)
sudo env $(sudo grep '^HOMEPI_WEATHER_' /var/lib/secrets/telegraf.env | xargs) \
  /usr/local/sbin/homepi-weather --backfill "$START" "$END" > /tmp/weather-backfill.lp
wc -l /tmp/weather-backfill.lp; head -3 /tmp/weather-backfill.lp
sudo bash -c 'INFLUX_TOKEN=$(cat /var/lib/secrets/influx-admin.token) influx write --host http://127.0.0.1:8086 \
  --org iot-org --bucket iot-archives --precision ns --file /tmp/weather-backfill.lp' && rm /tmp/weather-backfill.lp
```

Running it twice is harmless (same points).

## Limits

- Stations are 5 to 20 km away: a local shower can be missed or seen where it did not fall at home.
- Humidity is measured by far fewer stations than temperature: it can come from a station farther away
  (`dist_km` is the farthest station used), or be missing (beyond 40 km).
- Wind is the 10-minute mean at the end of each hour, not the strongest gust of the hour: a squall between
  two hours is missed. The dashboard marks 10 m/s and more (JMA: やや強い風).
- Humidity and wind before v1.16.0: recompute them from the local archive (no request), then write the
  points to both buckets (same points, the new fields added):

```bash
sudo env $(sudo grep '^HOMEPI_WEATHER_' /var/lib/secrets/telegraf.env | xargs) \
  /usr/local/sbin/homepi-weather --reprocess 2026-11-28 "$(date -d '-1 day' +%F)" > /tmp/weather-reprocess.lp
wc -l /tmp/weather-reprocess.lp; grep -c rh= /tmp/weather-reprocess.lp
for b in iot-hot iot-archives; do sudo bash -c "INFLUX_TOKEN=\$(cat /var/lib/secrets/influx-admin.token) influx write --host http://127.0.0.1:8086 \
  --org iot-org --bucket $b --precision ns --file /tmp/weather-reprocess.lp"; done && rm /tmp/weather-reprocess.lp
```
- Sunshine-based kinds exist in daytime only; the night shows rain or snow, nothing else.
- Backups: the nightly line-protocol export covers both measurements.
