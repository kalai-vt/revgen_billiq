from __future__ import annotations

from io import BytesIO
from xml.sax.saxutils import escape

from openpyxl import Workbook
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.core.sanitize import escape_formula


def _metadata(title: str, snapshot: dict) -> list[str]:
    meta = [title]
    if snapshot.get("from") and snapshot.get("to"):
        meta.append(f"Period: {snapshot['from']} to {snapshot['to']}")
    meta.append(f"Data as of: {snapshot['as_of']}")
    if snapshot.get("note"):
        meta.append(snapshot["note"])
    return meta


def render(title: str, snapshot: dict, file_format: str) -> bytes:
    buffer = BytesIO()
    meta = _metadata(title, snapshot)
    rows = [snapshot["headers"], *snapshot["rows"]]
    if file_format == "xlsx":
        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "BillIQ report"
        for line in meta:
            sheet.append([escape_formula(line)])
        sheet.append([])
        for row in rows:
            sheet.append([escape_formula(value) if isinstance(value, str) else value for value in row])
        workbook.save(buffer)
    else:
        styles = getSampleStyleSheet()
        doc = SimpleDocTemplate(buffer, pagesize=landscape(A4))
        story = [Paragraph(escape(line), styles["Heading2" if index == 0 else "Normal"])
                 for index, line in enumerate(meta)]
        cells = [[Paragraph(escape(str(value)), styles["BodyText"]) for value in row] for row in rows]
        grid = Table(cells, colWidths=[doc.width / len(rows[0])] * len(rows[0]), repeatRows=1)
        grid.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#EDE9FE")),
            ("LINEBELOW", (0, 0), (-1, 0), 0.6, colors.HexColor("#6C47FF")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ]))
        doc.build([*story, Spacer(1, 12), grid])
    return buffer.getvalue()
