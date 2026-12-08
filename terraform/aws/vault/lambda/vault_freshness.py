"""Hourly freshness check of the backup replicas in backup-vault.

The Pi can neither read nor list the vault, so only a check inside the vault account can see that
replicas stopped arriving (replication rule removed or failing, uploads stopped). For each backup
kind, the newest replica must be younger than its limit. The function publishes one metric,
HomePi/Vault StaleKinds: the number of kinds that are too old or empty. The alarm fires on a value
above 0 and on missing data, so a function that fails, times out or stops being scheduled alerts too.

It never reads an object: listing keys and dates needs s3:ListBucket only, and the archives are
age-encrypted anyway. Whether a backup actually restores is proven by the weekly restore on the Pi.
"""
import json
import os
from datetime import datetime, timedelta, timezone

import boto3

NAMESPACE = "HomePi/Vault"
METRIC = "StaleKinds"

# Same limits as the Pi-side alerts (rules/offsite.yml), plus the time replication takes
MAX_AGE_HOURS = {
    "state": 36,          # daily at 03:30
    "influx-native": 36,  # daily at 03:50
    "influx-lp": 8 * 24,  # weekly, Sunday 04:15
    "influx-delta": 3,    # hourly at :07, uploaded at about :13
}


def newest(s3, bucket, kind):
    """Newest LastModified under kind/, or None when the prefix is empty."""
    latest = None
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=kind + "/"):
        for obj in page.get("Contents", []):
            if latest is None or obj["LastModified"] > latest:
                latest = obj["LastModified"]
    return latest


def evaluate(s3, bucket, now):
    """Per-kind report and the number of stale kinds."""
    report, stale = {}, 0
    for kind, hours in MAX_AGE_HOURS.items():
        latest = newest(s3, bucket, kind)
        if latest is None:
            report[kind] = {"status": "EMPTY", "limit_h": hours}
            stale += 1
            continue
        age = now - latest
        ok = age <= timedelta(hours=hours)
        report[kind] = {
            "status": "OK" if ok else "STALE",
            "newest": latest.isoformat(),
            "age_h": round(age.total_seconds() / 3600, 1),
            "limit_h": hours,
        }
        stale += 0 if ok else 1
    return report, stale


def handler(event, context, s3=None, cloudwatch=None, now=None):
    bucket = os.environ["VAULT_BUCKET"]
    s3 = s3 or boto3.client("s3")
    cloudwatch = cloudwatch or boto3.client("cloudwatch")
    now = now or datetime.now(timezone.utc)
    drill = bool((event or {}).get("drill"))

    report, stale = evaluate(s3, bucket, now)
    if drill:
        # Proves the whole chain (metric, alarm, SNS, e-mail) without touching the bucket: every kind
        # reported stale, in this hour and the previous one, so that the 2-of-2 alarm fires at once
        stale = len(MAX_AGE_HOURS)
        times = [now - timedelta(hours=1), now]
    else:
        times = [now]

    cloudwatch.put_metric_data(
        Namespace=NAMESPACE,
        MetricData=[{"MetricName": METRIC, "Timestamp": t, "Value": stale, "Unit": "Count"} for t in times],
    )
    print(json.dumps({"drill": drill, "stale_kinds": stale, "kinds": report}))
    return {"stale_kinds": stale, "drill": drill}
