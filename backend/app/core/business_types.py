"""The kinds of business a tenant can sign up as, stored on `Tenant.industry`.

Only two things hang off it:
  - wording: a food business has a "Menu" of dishes, every other shop has "Products"
    (the data is the same either way: one products table, one set of columns);
  - restaurant-only modules (tables, kitchen tickets, parcel charges: `food_only` in
    app/core/feature_catalog.py) can be switched on only for a food business.

There are exactly two: a restaurant or café (food), or a retail shop. Signup requires one; the
admin portal can change it. Keep this list in lockstep with billing-app/src/lib/businessType.ts
(the signup page and the apps' wording); a test checks the two match.
"""
from __future__ import annotations

from typing import Literal, TypedDict

BusinessKind = Literal["food", "retail"]


class BusinessType(TypedDict):
    label: str
    kind: BusinessKind


BUSINESS_TYPES: dict[str, BusinessType] = {
    "restaurant": {"label": "Restaurant / Café", "kind": "food"},
    "retail": {"label": "Retail", "kind": "retail"},
}


def business_kind(industry: str | None) -> BusinessKind:
    """A tenant the type was never recorded for reads as a food business: that is what the app
    was before business types existed, so nothing is taken away from it."""
    entry = BUSINESS_TYPES.get(industry or "")
    return entry["kind"] if entry else "food"


def allows_food_modules(industry: str | None) -> bool:
    return business_kind(industry) == "food"


def business_type_label(industry: str | None) -> str | None:
    entry = BUSINESS_TYPES.get(industry or "")
    return entry["label"] if entry else None


def default_billing_layout(industry: str | None) -> str:
    """The billing screen a new shop starts on: a retail shop sells goods at several GST rates on
    one bill, so it gets Multiple GST billing (app/core/gst.py); a restaurant bills one rate and
    keeps the Simple screen. RevGenAI can change it per shop in the admin portal."""
    return "multi_gst" if business_kind(industry) == "retail" else "simple"
