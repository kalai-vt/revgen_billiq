from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.gst import STATE_CODES

CustomerCanonicalField = Literal["name", "mobile", "email", "address"]
ImportRowStatus = Literal["ready", "warning", "error"]


def _clean_gstin(value: str | None) -> str | None:
    """15 characters, upper-case, starting with a GST state code; blank is no GSTIN."""
    cleaned = (value or "").strip().upper()
    if not cleaned:
        return None
    if len(cleaned) != 15 or not cleaned.isalnum() or cleaned[:2] not in STATE_CODES:
        raise ValueError("Enter a 15-character GSTIN that starts with a state code, e.g. 33ABCDE1234F1Z5.")
    return cleaned


def _clean_state(value: str | None) -> str | None:
    cleaned = (value or "").strip()
    if not cleaned:
        return None
    if cleaned not in STATE_CODES:
        raise ValueError("Unknown state code.")
    return cleaned


class CustomerCreate(BaseModel):
    name: str = Field(min_length=1)
    mobile: str | None = None
    email: str | None = None
    address: str | None = None
    is_credit_enabled: bool = False
    credit_limit: float | None = Field(default=None, ge=0)
    credit_days: int | None = Field(default=None, ge=0)
    allow_credit_beyond_limit: bool = False
    require_manager_approval: bool = False
    auto_block_credit: bool = False
    gstin: str | None = None
    state_code: str | None = None

    @field_validator("gstin")
    @classmethod
    def _gstin(cls, value: str | None) -> str | None:
        return _clean_gstin(value)

    @field_validator("state_code")
    @classmethod
    def _state(cls, value: str | None) -> str | None:
        return _clean_state(value)


class CustomerUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1)
    mobile: str | None = None
    email: str | None = None
    address: str | None = None
    is_active: bool | None = None
    is_credit_enabled: bool | None = None
    credit_limit: float | None = Field(default=None, ge=0)
    credit_days: int | None = Field(default=None, ge=0)
    allow_credit_beyond_limit: bool | None = None
    require_manager_approval: bool | None = None
    auto_block_credit: bool | None = None
    gstin: str | None = None
    state_code: str | None = None

    @field_validator("gstin")
    @classmethod
    def _gstin(cls, value: str | None) -> str | None:
        return _clean_gstin(value)

    @field_validator("state_code")
    @classmethod
    def _state(cls, value: str | None) -> str | None:
        return _clean_state(value)


class CustomerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    tenant_id: str
    name: str
    mobile: str | None = None
    email: str | None = None
    address: str | None = None
    is_active: bool
    is_credit_enabled: bool = False
    credit_limit: float | None = None
    credit_days: int | None = None
    allow_credit_beyond_limit: bool = False
    require_manager_approval: bool = False
    auto_block_credit: bool = False
    gstin: str | None = None
    state_code: str | None = None
    outstanding_amount: float = 0.0
    overdue_amount: float = 0.0
    due_invoices_count: int = 0
    overdue_invoices_count: int = 0
    last_payment_date: datetime | None = None
    created_at: datetime
    updated_at: datetime


class CustomerImportUploadResponse(BaseModel):
    import_id: str
    file_name: str
    source_type: str
    status: str
    rows_total: int
    detected_headers: list[str]
    auto_mapping: dict[CustomerCanonicalField, str | None]
    requires_mapping: bool


class CustomerColumnMappingRequest(BaseModel):
    mapping: dict[CustomerCanonicalField, str | None]


class CustomerImportRowOut(BaseModel):
    id: str
    row_number: int
    matched_customer_id: str | None = None
    name: str | None = None
    mobile: str | None = None
    email: str | None = None
    address: str | None = None
    status: ImportRowStatus
    error_messages: list[str] = []
    is_skipped: bool


class CustomerImportRowListOut(BaseModel):
    import_id: str
    status: str
    items: list[CustomerImportRowOut]
    total: int
    ready_count: int
    warning_count: int
    error_count: int
    skipped_count: int


class CustomerImportRowUpdateRequest(BaseModel):
    name: str | None = None
    mobile: str | None = None
    email: str | None = None
    address: str | None = None
    is_skipped: bool | None = None


class CustomerImportConfirmResponse(BaseModel):
    import_id: str
    status: str
    rows_imported: int
    rows_failed: int
    rows_skipped: int


class CustomerImportHistoryOut(BaseModel):
    id: str
    file_name: str
    source_type: str
    status: str
    rows_total: int
    rows_imported: int
    rows_failed: int
    imported_by: str
    imported_by_name: str
    created_at: datetime
    completed_at: datetime | None = None


class CustomerImportHistoryListOut(BaseModel):
    items: list[CustomerImportHistoryOut]
    total: int
    page: int
    page_size: int
