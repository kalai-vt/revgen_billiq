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


# The common GST units (UQC) Indian billing apps offer. The key is what bills print after a quantity.
UNITS: dict[str, UnitInfo] = {
    # Counted: whole numbers.
    "pcs": {"label": "Pieces / Nos", "decimals": False},
    "doz": {"label": "Dozen", "decimals": False},
    "pair": {"label": "Pair", "decimals": False},
    "set": {"label": "Set", "decimals": False},
    "box": {"label": "Box", "decimals": False},
    "pack": {"label": "Packet", "decimals": False},
    "bag": {"label": "Bag", "decimals": False},
    "bottle": {"label": "Bottle", "decimals": False},
    "can": {"label": "Can / Tin", "decimals": False},
    "jar": {"label": "Jar", "decimals": False},
    "ctn": {"label": "Carton", "decimals": False},
    "bundle": {"label": "Bundle", "decimals": False},
    "roll": {"label": "Roll", "decimals": False},
    "drum": {"label": "Drum", "decimals": False},
    "tube": {"label": "Tube", "decimals": False},
    "strip": {"label": "Strip", "decimals": False},
    "tab": {"label": "Tablet", "decimals": False},
    "sachet": {"label": "Sachet", "decimals": False},
    # Weighed and measured: decimal quantities.
    "g": {"label": "Gram", "decimals": True},
    "kg": {"label": "Kilogram", "decimals": True},
    "qtl": {"label": "Quintal (100 kg)", "decimals": True},
    "tonne": {"label": "Tonne (1000 kg)", "decimals": True},
    "ml": {"label": "Millilitre", "decimals": True},
    "l": {"label": "Litre", "decimals": True},
    "cm": {"label": "Centimetre", "decimals": True},
    "in": {"label": "Inch", "decimals": True},
    "ft": {"label": "Feet", "decimals": True},
    "m": {"label": "Metre", "decimals": True},
    "yd": {"label": "Yard", "decimals": True},
    "sqft": {"label": "Square feet", "decimals": True},
    "sqm": {"label": "Square metre", "decimals": True},
    "hr": {"label": "Hour", "decimals": True},
}

DEFAULT_UNIT = "pcs"

Unit = Literal[
    "pcs", "doz", "pair", "set", "box", "pack", "bag", "bottle", "can", "jar", "ctn", "bundle",
    "roll", "drum", "tube", "strip", "tab", "sachet",
    "g", "kg", "qtl", "tonne",
    "ml", "l",
    "cm", "in", "ft", "m", "yd",
    "sqft", "sqm",
    "hr",
]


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
    "pac": "pack",
    "bottle": "bottle", "bottles": "bottle", "btl": "bottle",
    "bag": "bag", "bags": "bag",
    "doz": "doz", "dozen": "doz", "dozens": "doz", "dz": "doz",
    "pair": "pair", "pairs": "pair", "pr": "pair", "prs": "pair",
    "set": "set", "sets": "set",
    "can": "can", "cans": "can", "tin": "can", "tins": "can",
    "jar": "jar", "jars": "jar",
    "ctn": "ctn", "ctns": "ctn", "carton": "ctn", "cartons": "ctn",
    "bundle": "bundle", "bundles": "bundle", "bdl": "bundle", "bdls": "bundle",
    "roll": "roll", "rolls": "roll", "rol": "roll",
    "drum": "drum", "drums": "drum", "drm": "drum",
    "tube": "tube", "tubes": "tube",
    "strip": "strip", "strips": "strip",
    "tab": "tab", "tabs": "tab", "tablet": "tab", "tablets": "tab", "tbs": "tab",
    "sachet": "sachet", "sachets": "sachet",
    "qtl": "qtl", "qtls": "qtl", "quintal": "qtl", "quintals": "qtl",
    "tonne": "tonne", "tonnes": "tonne", "ton": "tonne", "tons": "tonne", "mt": "tonne", "mts": "tonne",
    "metric ton": "tonne", "metric tonne": "tonne",
    "mlt": "ml",
    "cm": "cm", "cms": "cm", "centimetre": "cm", "centimetres": "cm", "centimeter": "cm", "centimeters": "cm",
    "in": "in", "inch": "in", "inches": "in",
    "ft": "ft", "feet": "ft", "foot": "ft",
    "yd": "yd", "yds": "yd", "yard": "yd", "yards": "yd",
    "sqft": "sqft", "sq ft": "sqft", "sq.ft": "sqft", "sq. ft": "sqft", "sq.ft.": "sqft", "sft": "sqft",
    "sqf": "sqft", "square feet": "sqft", "square foot": "sqft",
    "sqm": "sqm", "sq m": "sqm", "sq.m": "sqm", "sq. m": "sqm", "sq mtr": "sqm", "square metre": "sqm",
    "square metres": "sqm", "square meter": "sqm", "square meters": "sqm",
    "hr": "hr", "hrs": "hr", "hour": "hr", "hours": "hr",
    "unt": "pcs",
}


def parse_unit(raw: str | None) -> str | None:
    """A unit from free text ("Kgs", "nos", "Litre"), or None when it isn't one we know."""
    if raw is None:
        return None
    return _UNIT_SYNONYMS.get(" ".join(raw.split()).lower())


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
