from __future__ import annotations

from io import BytesIO

from fastapi import HTTPException
from openpyxl import Workbook
from sqlalchemy.orm import Session

from app.core.timeutils import utc_now
from app.modules.ai_assist import documents
from app.modules.customers import mapping as customer_mapping, validation_service as customer_validation
from app.modules.customers.template import TEMPLATE_COLUMNS as CUSTOMER_COLUMNS
from app.modules.inventory import mapping as inventory_mapping, validation_service as inventory_validation
from app.modules.inventory.template import TEMPLATE_COLUMNS as INVENTORY_COLUMNS


SOURCES = {"import_customers": "customers", "import_inventory": "inventory"}


def preview(db: Session, tenant_id: str, kind: str, extension: str, data: bytes) -> dict:
    if extension not in {".csv", ".xlsx"}:
        raise HTTPException(422, "Select a CSV or Excel file for this import.")
    rows = documents.read_table(extension, data)
    customers = kind == "import_customers"
    mapping = customer_mapping if customers else inventory_mapping
    validation = customer_validation if customers else inventory_validation
    columns = CUSTOMER_COLUMNS if customers else INVENTORY_COLUMNS
    mapped = mapping.auto_map(list(rows[0][1]))
    if not mapping.mapping_is_complete(mapped):
        required = "name and mobile or email" if customers else "quantity and product ID or SKU"
        raise HTTPException(422, f"Include columns for {required}.")

    seen: set[str] = set()
    preview_rows = []
    issues = 0
    for row_number, cells in rows:
        canonical = {field: cells.get(header, "") if header else "" for field, header in mapped.items()}
        checked = validation.validate_row(db, tenant_id, canonical, seen)
        issues += checked.status == "error"
        messages = list(checked.messages)
        if customers and checked.matched_customer_id:
            messages.insert(0, "Matches an existing customer")
        values = [canonical[field] for field in mapping.CANONICAL_FIELDS]
        preview_rows.append([*values, row_number, "; ".join(messages) or "Ready"])

    return {
        "message": "Customer import preview" if customers else "Inventory import preview",
        "template_preview": SOURCES[kind],
        "table": {
            "headers": [*columns, "Source row", "Review"],
            "rows": preview_rows,
            "as_of": utc_now().isoformat(),
            "note": f"{len(rows)} rows · {issues} with errors. Export the template, correct any issues, "
                    f"and review it in the BillIQ {SOURCES[kind]} importer.",
        },
    }


def workbook(kind: str, snapshot: dict) -> bytes:
    columns = CUSTOMER_COLUMNS if kind == "import_customers" else INVENTORY_COLUMNS
    book = Workbook()
    sheet = book.active
    sheet.title = "Customer Import" if kind == "import_customers" else "Inventory Import"
    sheet.append(columns)
    for row in snapshot["rows"]:
        sheet.append(row[:len(columns)])
        # Preserve literal input, including leading zeros and strings that start with '='.
        for cell in sheet[sheet.max_row]:
            cell.data_type = "s"
    output = BytesIO()
    book.save(output)
    return output.getvalue()
