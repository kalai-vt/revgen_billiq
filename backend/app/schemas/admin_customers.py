from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class AdminCustomerListItem(BaseModel):
    tenant_id: str
    company_name: str
    # Business type (app/core/business_types.py): the key, its display name, and food/retail.
    industry: str | None = None
    industry_label: str | None = None
    business_kind: Literal["food", "retail"] = "food"
    # Billing screen set for this shop: "simple" or "multi_gst" (Multiple GST).
    billing_layout: Literal["simple", "multi_gst"] = "simple"
    owner_name: str | None
    owner_email: str
    plan: str
    status: str
    subscription_status: str
    trial_ends_at: datetime | None
    days_remaining: int | None
    total_invoices: int
    total_users: int
    last_login: datetime | None
    created_at: datetime


class AdminCustomerProfile(BaseModel):
    tenant_id: str
    company_name: str
    legal_name: str
    industry: str | None = None
    industry_label: str | None = None
    business_kind: Literal["food", "retail"] = "food"
    # Billing screen set for this shop: "simple" or "multi_gst" (Multiple GST).
    billing_layout: Literal["simple", "multi_gst"] = "simple"
    email: str
    phone: str
    country: str
    status: str
    plan: str
    created_at: datetime
    owner_name: str | None
    owner_email: str
    total_users: int
    total_invoices: int
    total_customers: int
    monthly_revenue: float
    outstanding_amount: float
    last_login: datetime | None
