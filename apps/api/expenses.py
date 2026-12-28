"""Expenses imported from files (v1.103.0): the PayPay history and the SMBC card and account statements.

The dashboard reads the files in the browser (apps/dashboard/src/energy/statements.js) and sends only what is used:
date, shop, amount, kind, and the account's last balance. The files, the name and the card number in them never reach
the Pi. Stored in /var/lib/homepi/dashboard/expenses.json (LUKS disk, age-encrypted nightly backup), like the income.

Importing the same file twice adds nothing: an item's id comes from its content (statements.js). A card purchase from
a statement that is not final yet (pending) is replaced by the final one: once a final statement covers its date,
pending items up to that date are dropped, whatever their amount was.
"""
import json
import os
import re
from datetime import date
from pathlib import Path
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

STATE_FILE = Path(os.environ.get("HOMEPI_EXPENSES_FILE", "/var/lib/homepi/dashboard/expenses.json"))
MAX_ITEMS = 50_000


def _ymd(v):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v, re.ASCII):
        raise ValueError("dates are YYYY-MM-DD")
    d = date.fromisoformat(v)
    if not 2000 <= d.year <= 2100:
        raise ValueError("date out of range")
    return v


class _Model(BaseModel):
    model_config = ConfigDict(extra="ignore")


class Item(_Model):
    id: str = Field(min_length=4, max_length=80, pattern=r"^[A-Za-z0-9_.-]+$")
    source: Literal["paypay", "smbc_card", "smbc_bank"]
    # purchase; card and paypay: the account paying the card or charging PayPay (the purchases are in the other
    # file); transfer: between own accounts; income: money in
    kind: Literal["purchase", "card", "paypay", "transfer", "income"]
    date: str
    shop: str = Field(default="", max_length=120)
    amount: int = Field(ge=-1_000_000_000, le=1_000_000_000)   # yen; a refund is negative
    pending: bool = False

    @field_validator("date")
    @classmethod
    def _date(cls, v):
        return _ymd(v)

    @field_validator("shop")
    @classmethod
    def _shop(cls, v):
        return "".join(c for c in v if c.isprintable()).strip()


class Balance(_Model):
    date: str
    amount: int = Field(ge=-1_000_000_000, le=10_000_000_000)

    @field_validator("date")
    @classmethod
    def _date(cls, v):
        return _ymd(v)


class Import(_Model):
    items: List[Item] = Field(default_factory=list, max_length=2000)   # the dashboard sends larger files in parts
    balance: Optional[Balance] = None


def load(path: Path = None) -> dict:
    p = path or STATE_FILE
    if not p.exists():
        return {"items": [], "balance": None}
    return json.loads(p.read_text(encoding="utf-8"))


def _write(out: dict, p: Path) -> None:
    tmp = p.with_name(f".{p.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    os.chmod(tmp, 0o600)
    os.replace(tmp, p)


def merge(data: Import, path: Path = None) -> dict:
    """Adds what is new; returns the counts. Raises ValueError past MAX_ITEMS (nothing written)."""
    p = path or STATE_FILE
    cur = load(p)
    items = {x["id"]: x for x in cur["items"]}
    added = 0
    for it in data.items:
        old = items.get(it.id)
        if old is None:
            added += 1
        elif it.pending and not old["pending"]:
            continue   # a final item is never turned back into a pending one
        items[it.id] = it.model_dump()
    final = max((x["date"] for x in items.values() if x["source"] == "smbc_card" and not x["pending"]), default="")
    kept = [x for x in items.values() if not (x["source"] == "smbc_card" and x["pending"] and x["date"] <= final)]
    if len(kept) > MAX_ITEMS:
        raise ValueError(f"more than {MAX_ITEMS} items")
    kept.sort(key=lambda x: (x["date"], x["id"]), reverse=True)
    bal = cur["balance"]
    if data.balance and (bal is None or data.balance.date >= bal["date"]):
        bal = data.balance.model_dump()
    _write({"items": kept, "balance": bal}, p)
    return {"added": added, "received": len(data.items), "total": len(kept)}


def clear(path: Path = None) -> None:
    (path or STATE_FILE).unlink(missing_ok=True)
