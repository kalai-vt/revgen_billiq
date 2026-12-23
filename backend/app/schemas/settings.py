from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.catalog import IdentifierType

PrimarySearchField = Literal["name", "identifier_value", "barcode", "category"]
DateFormat = Literal["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"]
DefaultPaymentMethod = Literal["cash", "card", "upi"]
AutoPrintPaperSize = Literal["58mm", "80mm", "A5", "A4", "letter", "legal"]
# How this tenant's tills reach the printer. Stored tenant-wide so a newly set-up till
# inherits the transport instead of silently falling back to the browser print dialog;
# "web-usb"/"web-bluetooth" additionally need a per-device pairing gesture, which stays
# in that device's local storage (see billing-app/src/lib/printing/deviceProfile.ts).
AutoPrintDeviceMode = Literal["qz", "revgenai-agent", "web-usb", "web-bluetooth", "browser-dialog"]
# A KOT is always a thermal kitchen ticket — an A4 kitchen ticket is not a thing.
KotPaperSize = Literal["58mm", "80mm"]


BillingLayout = Literal["simple", "multi_gst"]


class SettingsOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    tenant_id: str
    logo_url: str | None = None
    gst_number: str | None = None
    invoice_prefix: str
    currency: str
    theme: str
    plan: str
    allow_manager_price_override: bool
    primary_search_field: PrimarySearchField
    default_identifier_type: IdentifierType
    enable_multiple_identifiers: bool
    require_unique_identifier: bool
    starting_invoice_number: int
    receipt_footer: str | None = None
    decimal_precision: int
    date_format: DateFormat
    default_tax_percent: float
    allow_discounts: bool
    simplified_kitchen_workflow: bool = False
    parcel_charge_enabled: bool = False
    parcel_charge_amount: float = 0.0
    auto_print_after_checkout: bool
    auto_print_printer_name: str | None = None
    auto_print_paper_size: AutoPrintPaperSize
    auto_print_device_mode: AutoPrintDeviceMode | None = None
    upi_vpa: str | None = None
    upi_merchant_name: str | None = None
    kot_printer_name: str | None = None
    kot_paper_size: KotPaperSize
    enable_barcode: bool
    enable_customer_selection: bool
    allow_negative_stock: bool
    default_low_stock_threshold: float
    expiry_alert_days: int = 15
    # Set by RevGenAI in the admin portal; read-only here (not in SettingsUpdate).
    billing_layout: BillingLayout = "simple"
    prices_include_tax: bool = False
    default_payment_method: DefaultPaymentMethod
    tagline: str | None = None
    address_line1: str | None = None
    address_line2: str | None = None
    city: str | None = None
    state: str | None = None
    pincode: str | None = None
    website: str | None = None
    pan_number: str | None = None
    fssai_number: str | None = None
    drug_license_number: str | None = None
    msme_udyam_number: str | None = None
    social_links: dict[str, str] | None = None
    feedback_url: str | None = None


class SettingsUpdate(BaseModel):
    logo_url: str | None = None
    gst_number: str | None = None
    invoice_prefix: str | None = None
    currency: str | None = None
    theme: Literal["light", "dark", "system"] | None = None
    allow_manager_price_override: bool | None = None
    primary_search_field: PrimarySearchField | None = None
    default_identifier_type: IdentifierType | None = None
    enable_multiple_identifiers: bool | None = None
    require_unique_identifier: bool | None = None
    starting_invoice_number: int | None = Field(default=None, ge=1)
    receipt_footer: str | None = None
    decimal_precision: int | None = Field(default=None, ge=0, le=4)
    date_format: DateFormat | None = None
    default_tax_percent: float | None = Field(default=None, ge=0, le=100)
    allow_discounts: bool | None = None
    auto_print_after_checkout: bool | None = None
    auto_print_printer_name: str | None = None
    auto_print_paper_size: AutoPrintPaperSize | None = None
    auto_print_device_mode: AutoPrintDeviceMode | None = None
    upi_vpa: str | None = Field(default=None, max_length=255)
    upi_merchant_name: str | None = Field(default=None, max_length=100)
    kot_printer_name: str | None = Field(default=None, max_length=255)
    kot_paper_size: KotPaperSize | None = None
    enable_barcode: bool | None = None
    enable_customer_selection: bool | None = None
    allow_negative_stock: bool | None = None
    simplified_kitchen_workflow: bool = False
    parcel_charge_enabled: bool | None = None
    # Per parcel, in the shop's currency. Capped only to catch a typo (an extra zero or two).
    parcel_charge_amount: float | None = Field(default=None, ge=0, le=10000)
    default_low_stock_threshold: float | None = Field(default=None, ge=0)
    # Batch & Expiry: how many days before a batch expires the shop is alerted.
    expiry_alert_days: int | None = Field(default=None, ge=1, le=365)
    # Multiple GST billing: product prices already include GST. (billing_layout itself is not
    # here on purpose: only the admin portal changes it.)
    prices_include_tax: bool | None = None
    default_payment_method: DefaultPaymentMethod | None = None
    tagline: str | None = None
    address_line1: str | None = None
    address_line2: str | None = None
    city: str | None = None
    state: str | None = None
    pincode: str | None = None
    website: str | None = None
    pan_number: str | None = None
    fssai_number: str | None = None
    drug_license_number: str | None = None
    msme_udyam_number: str | None = None
    social_links: dict[str, str] | None = None
    feedback_url: str | None = None


class DeleteAccountRequest(BaseModel):
    password: str


class CheckoutElementOut(BaseModel):
    key: str
    label: str
    group: str
    depends_on_module: str | None = None


class CheckoutElementCatalogOut(BaseModel):
    groups: dict[str, str]
    elements: list[CheckoutElementOut]


class CheckoutConfigOut(BaseModel):
    config: dict[str, bool]


class CheckoutConfigUpdate(BaseModel):
    config: dict[str, bool]


class ProductConfigOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    default_identifier_type: IdentifierType
    enable_multiple_identifiers: bool
    primary_search_field: PrimarySearchField


class BrandingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    logo_url: str | None = None
    tagline: str | None = None
    address_line1: str | None = None
    address_line2: str | None = None
    city: str | None = None
    state: str | None = None
    pincode: str | None = None
    website: str | None = None
    pan_number: str | None = None
    fssai_number: str | None = None
    drug_license_number: str | None = None
    msme_udyam_number: str | None = None
    social_links: dict[str, str] | None = None
    feedback_url: str | None = None


class BusinessPreferencesOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    # Cashiers need these receipt fields without access to the owner's settings endpoint.
    currency: str
    gst_number: str | None = None
    receipt_footer: str | None = None

    # Which billing screen this shop gets (admin-controlled), whether prices include GST, and the
    # shop's GST state code (from its GSTIN or address; None when neither says), which the
    # Multiple GST till compares with the customer's state to pick CGST + SGST or IGST.
    billing_layout: BillingLayout = "simple"
    prices_include_tax: bool = False
    shop_state_code: str | None = None
    default_tax_percent: float
    allow_discounts: bool
    simplified_kitchen_workflow: bool = False
    parcel_charge_enabled: bool = False
    parcel_charge_amount: float = 0.0
    auto_print_after_checkout: bool
    auto_print_printer_name: str | None = None
    auto_print_paper_size: AutoPrintPaperSize
    auto_print_device_mode: AutoPrintDeviceMode | None = None
    upi_vpa: str | None = None
    upi_merchant_name: str | None = None
    kot_printer_name: str | None = None
    kot_paper_size: KotPaperSize = "80mm"
    enable_barcode: bool
    enable_customer_selection: bool
    default_payment_method: DefaultPaymentMethod
    decimal_precision: int
    date_format: DateFormat
