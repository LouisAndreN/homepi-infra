"""Contracts: what electricity and water cost, so the dashboard can price the measured energy.

DECLARED by the user, not measured. Stored on the Pi (v1.54.0) so every device shows the same costs; before,
each browser kept its own copy. Runtime state in /var/lib/homepi/dashboard/contracts.json (directory owned
by homepi-api, created by the provisioning_api role; backed up nightly with /var/lib/homepi), like routines.

v1.60.0: internet (a fixed amount per month) and the income (salary and bonuses, see Income below).
v1.71.0: phone (a bill every month, like the gas); electricity's base fee per month.
v1.69.0: gas (a bill entered every month) and, for every category, how it is paid (Payment).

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


MONTH_KEY = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _amounts(v, pattern):
    if not isinstance(v, dict) or len(v) > 400:
        raise ValueError("amounts: at most 400 entries")
    out = {}
    for k, a in v.items():
        if not pattern.match(str(k)):
            raise ValueError(f"bad amount key {k!r}")
        if not isinstance(a, (int, float)) or isinstance(a, bool) or not (0 <= a <= 100_000_000):
            raise ValueError(f"bad amount for {k}")
        out[str(k)] = a
    return out




class Payment(_Model):
    """v1.69.0: how a category is paid. auto: debited from an account (its name only, never a number); paper: a
    paper bill paid at a konbini, its amount entered every month ("YYYY-MM"; water: the period's first month),
    used instead of the computed amount. Gas: its bills are entered whatever the method."""
    method: Literal["auto", "paper"] = "auto"
    account: str = Field(default="", max_length=60)
    bills: dict = Field(default_factory=dict)

    @field_validator("bills", mode="before")
    @classmethod
    def _bills(cls, v):
        return _amounts(v or {}, MONTH_KEY)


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
    provider: str = Field(default="", max_length=60)   # v1.61.0: the company
    plan: str = Field(default="", max_length=60)       # v1.61.0: the plan subscribed to (optional)
    payment: Payment = Field(default_factory=Payment)   # v1.69.0
    startDate: str = ""
    standingChargePerDay: float = Field(default=0, ge=0, le=10000)                 # before v1.71.0
    baseFeePerMonth: Optional[float] = Field(default=None, ge=0, le=1_000_000)      # v1.71.0: replaces it when set
    adjustPerKwh: float = Field(default=0, ge=-100, le=100)
    tiers: list[Tier] = Field(default_factory=list, max_length=10)
    peakSchedule: list[PeakPeriod] = Field(default_factory=list, max_length=10)
    @field_validator("startDate", mode="before")
    @classmethod
    def _dates(cls, v):
        return _date(v)


class Water(_Model):
    enabled: bool = False
    provider: str = Field(default="", max_length=60)   # v1.61.0: the company
    plan: str = Field(default="", max_length=60)       # v1.61.0: the plan subscribed to (optional)
    payment: Payment = Field(default_factory=Payment)   # v1.69.0
    startDate: str = ""
    amount: float = Field(default=0, ge=0, le=1_000_000)
    everyMonths: int = Field(default=2, ge=1, le=12)
    billDate: str = ""
    @field_validator("startDate", "billDate", mode="before")
    @classmethod
    def _dates(cls, v):
        return _date(v)


class Internet(_Model):
    # v1.60.0: a fixed amount per month
    enabled: bool = False
    provider: str = Field(default="", max_length=60)   # v1.61.0: the company
    plan: str = Field(default="", max_length=60)       # v1.61.0: the plan subscribed to (optional)
    payment: Payment = Field(default_factory=Payment)   # v1.69.0
    startDate: str = ""
    amountPerMonth: float = Field(default=0, ge=0, le=1_000_000)

    @field_validator("startDate", mode="before")
    @classmethod
    def _dates(cls, v):
        return _date(v)


class Rent(_Model):
    # v1.64.0: a fixed amount per month (counted in the month, not in the day)
    enabled: bool = False
    provider: str = Field(default="", max_length=60)   # landlord or agency
    payment: Payment = Field(default_factory=Payment)   # v1.69.0
    startDate: str = ""
    amountPerMonth: float = Field(default=0, ge=0, le=10_000_000)

    @field_validator("startDate", mode="before")
    @classmethod
    def _dates(cls, v):
        return _date(v)


class Subscription(_Model):
    # v1.64.0: any subscription, a name and an amount per month
    id: str = Field(min_length=1, max_length=40, pattern=ID)
    name: str = Field(default="", max_length=60)
    amountPerMonth: float = Field(default=0, ge=0, le=10_000_000)
    payment: Payment = Field(default_factory=Payment)   # v1.69.0
    startDate: str = ""

    @field_validator("startDate", mode="before")
    @classmethod
    def _dates(cls, v):
        return _date(v)


class Gas(_Model):
    # v1.69.0: not measured here; its bill entered every month (payment.bills), estimated until it comes from the
    # last bills, else from the base fee
    enabled: bool = False
    provider: str = Field(default="", max_length=60)
    plan: str = Field(default="", max_length=60)
    startDate: str = ""
    baseFeePerMonth: float = Field(default=0, ge=0, le=1_000_000)
    payment: Payment = Field(default_factory=lambda: Payment(method="paper"))

    @field_validator("startDate", mode="before")
    @classmethod
    def _dates(cls, v):
        return _date(v)


class Phone(Gas):
    # v1.71.0: a variable bill like the gas, debited by default
    payment: Payment = Field(default_factory=Payment)


class Utilities(_Model):
    electricity: Electricity = Field(default_factory=Electricity)
    water: Water = Field(default_factory=Water)
    internet: Internet = Field(default_factory=Internet)
    rent: Rent = Field(default_factory=Rent)
    gas: Gas = Field(default_factory=Gas)
    phone: Phone = Field(default_factory=Phone)


class Contract(_Model):
    id: str = Field(min_length=1, max_length=40, pattern=ID)
    name: str = Field(default="", max_length=60)
    currency: Literal["JPY"] = "JPY"
    utilities: Utilities = Field(default_factory=Utilities)
    subscriptions: List[Subscription] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def _unique_subs(self):
        ids = [x.id for x in self.subscriptions]
        if len(set(ids)) != len(ids):
            raise ValueError("subscription ids must be unique")
        return self


BONUS_KEY = re.compile(r"^\d{4}:[A-Za-z0-9_-]{1,40}$")


# --- Income (v1.60.0): salary and bonuses, entered by hand as they are received -----------------------------
# Personal and sensitive: kept on the Pi only (LUKS disk, age-encrypted backups); the dashboard does not cache it
# in the browser. Amounts: salary by month "YYYY-MM", bonuses by year and bonus id "YYYY:id".
class PayDay(_Model):
    mode: Literal["day", "last"] = "last"
    day: Optional[int] = Field(default=None, ge=1, le=31)


class Salary(_Model):
    enabled: bool = False
    company: str = Field(default="", max_length=60)   # v1.61.0
    startDate: str = ""
    payDay: PayDay = Field(default_factory=PayDay)
    fixed: bool = False                                                      # v1.62.0: the same every month
    fixedAmount: Optional[float] = Field(default=None, ge=0, le=100_000_000)  # entered once when fixed
    amounts: dict = Field(default_factory=dict)

    @field_validator("startDate", mode="before")
    @classmethod
    def _dates(cls, v):
        return _date(v)

    @field_validator("amounts", mode="before")
    @classmethod
    def _amts(cls, v):
        return _amounts(v or {}, MONTH_KEY)


class Bonus(_Model):
    id: str = Field(min_length=1, max_length=40, pattern=ID)
    label: str = Field(default="", max_length=40)
    month: int = Field(ge=1, le=12)
    day: Optional[int] = Field(default=None, ge=1, le=31)


class Bonuses(_Model):
    enabled: bool = False
    company: str = Field(default="", max_length=60)   # v1.61.0
    startDate: str = ""
    items: List[Bonus] = Field(default_factory=list, max_length=2)   # v1.61.0: 0, 1 or 2 a year
    amounts: dict = Field(default_factory=dict)

    @field_validator("startDate", mode="before")
    @classmethod
    def _dates(cls, v):
        return _date(v)

    @field_validator("amounts", mode="before")
    @classmethod
    def _amts(cls, v):
        return _amounts(v or {}, BONUS_KEY)

    @model_validator(mode="after")
    def _unique(self):
        ids = [b.id for b in self.items]
        if len(set(ids)) != len(ids):
            raise ValueError("bonus ids must be unique")
        return self


class Account(_Model):
    # v1.61.0: the amount on the current account, as of a date (entered by hand)
    balance: Optional[float] = Field(default=None, ge=-1_000_000_000, le=10_000_000_000)
    asOf: str = ""

    @field_validator("asOf", mode="before")
    @classmethod
    def _dates(cls, v):
        return _date(v)


class Income(_Model):
    salary: Salary = Field(default_factory=Salary)
    bonuses: Bonuses = Field(default_factory=Bonuses)
    account: Account = Field(default_factory=Account)


class ContractList(_Model):
    activeId: Optional[str] = None
    contracts: List[Contract] = Field(default_factory=list, alias="list", max_length=20)   # JSON key "list"
    # None: the request did not carry it (a dashboard that has not read the Pi's copy): the stored one is kept
    income: Optional[Income] = None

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
        return {"activeId": None, "list": [], "income": Income().model_dump()}
    data = json.loads(p.read_text(encoding="utf-8"))
    data.setdefault("income", Income().model_dump())
    return data


def save(data: ContractList, path: Path = None) -> dict:
    p = path or STATE_FILE
    out = data.model_dump(by_alias=True)
    if out.get("income") is None:   # not sent: keep the stored income, never reset it
        out["income"] = load(p)["income"]
    tmp = p.with_name(f".{p.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, p)
    return out
