"""Units a product is sold in (Products > Unit; the "Units & Loose Items" module).

A product's price and stock are per its unit: Urea at ₹30 per kg holds stock in kg and is billed
as 2.5 kg. Weighed and measured units take decimal quantities; counted ones take whole numbers
(the tills enforce that, the server accepts any positive quantity as it always has).

"pcs" is every product's default and is not printed on bills, so shops that never pick a unit —
and restaurants — see exactly what they saw before units existed.

Keep in lockstep with billing-app/src/lib/units.ts.
"""

from __future__ import annotations

from typing import Literal, TypedDict


class UnitInfo(TypedDict):
    label: str
    decimals: bool


UNITS: dict[str, UnitInfo] = {
    "pcs": {"label": "Pieces", "decimals": False},
    "kg": {"label": "Kilogram", "decimals": True},
    "g": {"label": "Gram", "decimals": True},
    "l": {"label": "Litre", "decimals": True},
    "ml": {"label": "Millilitre", "decimals": True},
    "m": {"label": "Metre", "decimals": True},
    "box": {"label": "Box", "decimals": False},
    "pack": {"label": "Packet", "decimals": False},
    "bottle": {"label": "Bottle", "decimals": False},
    "bag": {"label": "Bag", "decimals": False},
}

DEFAULT_UNIT = "pcs"

Unit = Literal["pcs", "kg", "g", "l", "ml", "m", "box", "pack", "bottle", "bag"]


def unit_label_for_documents(unit: str | None) -> str:
    """The Unit column on invoice PDFs: "pc" for counted items, as it always printed."""
    if not unit or unit == DEFAULT_UNIT:
        return "pc"
    return unit


# What people write in spreadsheets, for imports.
_UNIT_SYNONYMS: dict[str, str] = {
    "pcs": "pcs", "pc": "pcs", "piece": "pcs", "pieces": "pcs", "nos": "pcs", "no": "pcs", "no.": "pcs",
    "unit": "pcs", "units": "pcs", "each": "pcs", "ea": "pcs", "number": "pcs", "numbers": "pcs",
    "kg": "kg", "kgs": "kg", "kilo": "kg", "kilos": "kg", "kilogram": "kg", "kilograms": "kg",
    "g": "g", "gm": "g", "gms": "g", "gram": "g", "grams": "g", "gr": "g",
    "l": "l", "ltr": "l", "ltrs": "l", "lt": "l", "litre": "l", "litres": "l", "liter": "l", "liters": "l",
    "ml": "ml", "millilitre": "ml", "milliliter": "ml", "millilitres": "ml", "milliliters": "ml",
    "m": "m", "mtr": "m", "mtrs": "m", "metre": "m", "metres": "m", "meter": "m", "meters": "m",
    "box": "box", "boxes": "box",
    "pack": "pack", "packs": "pack", "packet": "pack", "packets": "pack", "pkt": "pack", "pkts": "pack",
    "bottle": "bottle", "bottles": "bottle", "btl": "bottle",
    "bag": "bag", "bags": "bag",
}


def parse_unit(raw: str | None) -> str | None:
    """A unit from free text ("Kgs", "nos", "Litre"), or None when it isn't one we know."""
    if raw is None:
        return None
    return _UNIT_SYNONYMS.get(raw.strip().lower())


def parse_yes_no(raw: str | None) -> bool | None:
    """True/False from "yes"/"no"-style text, or None when it's neither."""
    if raw is None:
        return None
    value = raw.strip().lower()
    if value in ("yes", "y", "true", "1", "on"):
        return True
    if value in ("no", "n", "false", "0", "off"):
        return False
    return None


def parse_expiry_date(raw: str | None):
    """An expiry date from spreadsheet text: 2027-01-31, 31/01/2027, 31-01-2027, 31 Jan 2027, or a
    month as printed on packs (01/2027, Jan 2027), which means the last day of that month.
    Day-first, as dates are written in India. None when it isn't a date."""
    import calendar
    from datetime import datetime

    if raw is None:
        return None
    value = raw.strip()
    if not value:
        return None
    for fmt in ("%Y-%m-%d", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y",
                "%d/%m/%y", "%d-%m-%y", "%d %b %Y", "%d-%b-%Y", "%d %B %Y", "%d-%b-%y"):
        try:
            return datetime.strptime(value, fmt).date()
        except ValueError:
            pass
    for fmt in ("%m/%Y", "%m-%Y", "%b %Y", "%B %Y", "%b-%Y", "%b-%y"):
        try:
            month = datetime.strptime(value, fmt)
        except ValueError:
            continue
        return month.replace(day=calendar.monthrange(month.year, month.month)[1]).date()
    return None
