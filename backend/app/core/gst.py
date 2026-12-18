"""GST for the Multiple GST billing layout: every line taxed at its own product's rate, split into
CGST + SGST (customer in the shop's state) or IGST (another state), with prices that either
include GST or have it added on top.

All money is worked in whole paise with integer arithmetic and rounded half-up, so the same
inputs always give the same paise, here and in the web till's preview
(billing-app/src/features/pos/lib/gstCalc.ts, which mirrors this file line for line; the two
share their test cases). Rules:

* A line's amount is price × quantity, rounded to the paisa.
* A bill discount (flat or %) is shared across the lines in proportion to their amounts; the
  last line takes whatever rounding leaves, so the shares always add up to the discount.
* Same state: CGST and SGST are each half the rate, rounded separately, so they are always
  equal. Other state: IGST is the full rate.
* GST-inclusive prices: the tax is taken out of the discounted amount, which stays the line's
  total; the taxable value is what's left.

Rates are any percentage with up to two decimals (0, 0.25, 3, 5, 12, 18, 28, 40...): the slabs
change, the arithmetic doesn't.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Literal

SupplyType = Literal["intra", "inter"]

# GST state and union territory codes, as they start a GSTIN.
STATE_CODES: dict[str, str] = {
    "01": "Jammu and Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "26": "Dadra and Nagar Haveli and Daman and Diu",
    "27": "Maharashtra",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman and Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
}
_CODE_BY_NAME = {name.lower(): code for code, name in STATE_CODES.items()}


def state_code_from_gstin(gstin: str | None) -> str | None:
    code = (gstin or "").strip()[:2]
    return code if code in STATE_CODES else None


def state_code_from_name(name: str | None) -> str | None:
    return _CODE_BY_NAME.get((name or "").strip().lower())


def shop_state_code(gst_number: str | None, state_name: str | None) -> str | None:
    """The shop's own state: from its GSTIN, else from the state in its address."""
    return state_code_from_gstin(gst_number) or state_code_from_name(state_name)


def resolve_supply(
    shop_state: str | None, customer_state: str | None, override: SupplyType | None = None
) -> tuple[SupplyType, str | None]:
    """(supply type, place of supply). Another state only when both states are known and differ,
    unless the cashier chose one for this bill."""
    place = customer_state or shop_state
    if override is not None:
        return override, place
    inter = bool(shop_state and customer_state and shop_state != customer_state)
    return ("inter" if inter else "intra"), place


# ---- integer arithmetic ----

def _div_half_up(numerator: int, denominator: int) -> int:
    """numerator / denominator rounded half-up, for numerator >= 0 and denominator > 0."""
    return (2 * numerator + denominator) // (2 * denominator)


def _scaled(value: float, factor: int) -> int:
    """|value| × factor as a whole number, half-up. floor(x + 0.5), not round(): Python's round()
    goes to the even neighbour on a tie and JavaScript's Math.round doesn't, and the till's
    preview has to agree with the bill to the paisa."""
    return math.floor(abs(value) * factor + 0.5)


def to_paise(amount: float) -> int:
    return _div_half_up(_scaled(amount, 1000), 10) * (1 if amount >= 0 else -1)


def _basis_points(rate: float) -> int:
    """5 -> 500, 2.5 -> 250, 0.25 -> 25."""
    return _scaled(rate, 100)


def _paise(value: int) -> float:
    return value / 100


@dataclass
class GstLine:
    rate: float
    amount: float  # price × quantity, before the bill discount
    discount: float
    taxable: float
    cgst: float
    sgst: float
    igst: float
    tax: float
    total: float


@dataclass
class GstRateRow:
    rate: float
    taxable: float
    cgst: float
    sgst: float
    igst: float
    tax: float


@dataclass
class GstBill:
    supply_type: SupplyType
    prices_include_tax: bool
    subtotal: float  # sum of line amounts, at the prices as entered
    discount: float
    taxable: float
    cgst: float
    sgst: float
    igst: float
    tax: float
    total: float  # before parcel charges
    lines: list[GstLine] = field(default_factory=list)
    breakdown: list[GstRateRow] = field(default_factory=list)


def line_amount_paise(unit_price: float, quantity: float) -> int:
    """price × quantity in paise; quantities carry up to 3 decimals (2.5 kg, 0.125 l)."""
    return _div_half_up(to_paise(unit_price) * _scaled(quantity, 1000), 1000)


def compute_bill(
    lines: list[tuple[float, float, float]],
    *,
    discount_type: str | None,
    discount_value: float,
    prices_include_tax: bool,
    supply_type: SupplyType,
) -> GstBill:
    """`lines` are (unit price, quantity, GST rate %), in cart order."""
    amounts = [line_amount_paise(price, qty) for price, qty, _ in lines]
    subtotal = sum(amounts)

    if discount_type == "flat":
        discount = min(to_paise(max(discount_value, 0.0)), subtotal)
    elif discount_type == "percent":
        discount = _div_half_up(subtotal * _basis_points(min(max(discount_value, 0.0), 100.0)), 10000)
    else:
        discount = 0

    shares: list[int] = []
    remaining = discount
    for index, amount in enumerate(amounts):
        if index == len(amounts) - 1:
            share = remaining
        else:
            share = _div_half_up(amount * discount, subtotal) if subtotal else 0
            share = min(share, remaining)
        shares.append(share)
        remaining -= share

    out_lines: list[GstLine] = []
    by_rate: dict[int, list[int]] = {}
    totals = [0, 0, 0, 0]  # taxable, CGST, SGST, IGST in paise
    for (_, _, rate), amount, share in zip(lines, amounts, shares):
        bp = _basis_points(rate)
        net = amount - share
        if prices_include_tax:
            if supply_type == "intra":
                half = _div_half_up(net * bp, 2 * (10000 + bp))
                cgst, sgst, igst = half, half, 0
            else:
                cgst, sgst, igst = 0, 0, _div_half_up(net * bp, 10000 + bp)
            tax = cgst + sgst + igst
            taxable = net - tax
        else:
            taxable = net
            if supply_type == "intra":
                half = _div_half_up(taxable * bp, 20000)
                cgst, sgst, igst = half, half, 0
            else:
                cgst, sgst, igst = 0, 0, _div_half_up(taxable * bp, 10000)
            tax = cgst + sgst + igst
        out_lines.append(
            GstLine(
                rate=bp / 100, amount=_paise(amount), discount=_paise(share), taxable=_paise(taxable),
                cgst=_paise(cgst), sgst=_paise(sgst), igst=_paise(igst), tax=_paise(tax), total=_paise(taxable + tax),
            )
        )
        for parts in (by_rate.setdefault(bp, [0, 0, 0, 0]), totals):
            parts[0] += taxable
            parts[1] += cgst
            parts[2] += sgst
            parts[3] += igst

    breakdown = [
        GstRateRow(
            rate=bp / 100, taxable=_paise(t), cgst=_paise(c), sgst=_paise(s), igst=_paise(i), tax=_paise(c + s + i)
        )
        for bp, (t, c, s, i) in sorted(by_rate.items())
    ]
    taxable_total, cgst_total, sgst_total, igst_total = totals
    tax_total = cgst_total + sgst_total + igst_total
    return GstBill(
        supply_type=supply_type,
        prices_include_tax=prices_include_tax,
        subtotal=_paise(subtotal),
        discount=_paise(discount),
        taxable=_paise(taxable_total),
        cgst=_paise(cgst_total),
        sgst=_paise(sgst_total),
        igst=_paise(igst_total),
        tax=_paise(tax_total),
        total=_paise(taxable_total + tax_total),
        lines=out_lines,
        breakdown=breakdown,
    )
