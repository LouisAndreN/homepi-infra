"""Contracts: what electricity and water cost, so the dashboard can price the measured energy.

DECLARED by the user, not measured. Stored on the Pi (v1.54.0) so every device shows the same costs; before,
each browser kept its own copy. Runtime state in /var/lib/homepi/dashboard/contracts.json (directory owned
by homepi-api, created by the provisioning_api role; backed up nightly with /var/lib/homepi), like routines.

Electricity: monthly kWh tiers, a standing charge per day and a per-kWh adjustment (fuel cost adjustment +
renewable surcharge). Water: the bill (no water meter here), an amount every N months from one known billing
date. Dates are local calendar dates, YYYY-MM-DD, or empty. Pricing is done by the dashboard
(apps/dashboard/src/energy/tariff.js); this module only validates and stores.
"""
import json
import os
import re
from pathlib import Path
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

STATE_FILE = Path(os.environ.get("HOMEPI_CONTRACTS_FILE", "/var/lib/homepi/dashboard/contracts.json"))
YMD = re.compile(r"^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$")
ID = r"^[A-Za-z0-9_-]+$"


def _date(v):
    if v in (None, ""):
        return ""
    if not YMD.match(v):
        raise ValueError("dates are YYYY-MM-DD")
    return v


class _Model(BaseModel):
    # unknown fields (older dashboards wrote a few) are dropped, not stored
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class Tier(_Model):
    id: str = Field(min_length=1, max_length=40, pattern=ID)
    label: str = Field(default="", max_length=40)
    from_: float = Field(default=0, alias="from", ge=0, le=100000)
    to: Optional[float] = Field(default=None, ge=0, le=100000)
    ratePerKwh: float = Field(ge=0, le=1000)


class PeakPeriod(_Model):
    label: str = Field(default="", max_length=40)
    from_: int = Field(alias="from", ge=0, le=23)
    to: int = Field(ge=0, le=24)
    multiplier: float = Field(default=1, ge=0, le=10)


class Electricity(_Model):
    enabled: bool = True
    startDate: str = ""
    standingChargePerDay: float = Field(default=0, ge=0, le=10000)
    adjustPerKwh: float = Field(default=0, ge=-100, le=100)
    tiers: list[Tier] = Field(default_factory=list, max_length=10)
    peakSchedule: list[PeakPeriod] = Field(default_factory=list, max_length=10)
    @field_validator("startDate", mode="before")
    @classmethod
    def _dates(cls, v):
        return _date(v)


class Water(_Model):
    enabled: bool = False
    startDate: str = ""
    amount: float = Field(default=0, ge=0, le=1_000_000)
    everyMonths: int = Field(default=2, ge=1, le=12)
    billDate: str = ""
    @field_validator("startDate", "billDate", mode="before")
    @classmethod
    def _dates(cls, v):
        return _date(v)


class Gas(_Model):
    enabled: bool = False


class Utilities(_Model):
    electricity: Electricity = Field(default_factory=Electricity)
    water: Water = Field(default_factory=Water)
    gas: Gas = Field(default_factory=Gas)


class Contract(_Model):
    id: str = Field(min_length=1, max_length=40, pattern=ID)
    name: str = Field(default="", max_length=60)
    currency: Literal["JPY"] = "JPY"
    utilities: Utilities = Field(default_factory=Utilities)


class ContractList(_Model):
    activeId: Optional[str] = None
    contracts: List[Contract] = Field(default_factory=list, alias="list", max_length=20)   # JSON key "list"

    @model_validator(mode="after")
    def _consistent(self):
        ids = [c.id for c in self.contracts]
        if len(set(ids)) != len(ids):
            raise ValueError("contract ids must be unique")
        if self.activeId is not None and self.activeId not in ids:
            raise ValueError("activeId must be one of the contracts")
        return self


def load(path: Path = None) -> dict:
    p = path or STATE_FILE
    if not p.exists():
        return {"activeId": None, "list": []}
    return json.loads(p.read_text(encoding="utf-8"))


def save(data: ContractList, path: Path = None) -> dict:
    p = path or STATE_FILE
    out = data.model_dump(by_alias=True)
    tmp = p.with_name(f".{p.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, p)
    return out
