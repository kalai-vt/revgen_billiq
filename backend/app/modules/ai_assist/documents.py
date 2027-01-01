from __future__ import annotations

import csv
from base64 import b64encode
from io import BytesIO, StringIO
from pathlib import PurePath
from zipfile import BadZipFile, ZipFile
from xml.etree.ElementTree import ParseError

from fastapi import HTTPException
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel
from pypdf import PdfReader, PdfWriter
from pypdf.errors import PdfReadError

from app.modules.ai_assist.provider import ProviderUnavailable, _structured_response, text_available


MAX_UPLOAD = 2 * 1024 * 1024
MAX_ROWS = 250
MAX_COLUMNS = 40


def filename_parts(filename: str | None) -> tuple[str, str]:
    name = PurePath((filename or "").replace("\\", "/")).name
    if not name or len(name) > 160 or any(ord(char) < 32 for char in name):
        raise HTTPException(status_code=400, detail="Select a file with a valid name.")
    return name, PurePath(name).suffix.casefold()


def _reject(message: str) -> HTTPException:
    return HTTPException(status_code=422, detail=message)


def _check_xlsx(data: bytes) -> None:
    with ZipFile(BytesIO(data)) as archive:
        files = archive.infolist()
        if len(files) > 150 or sum(item.file_size for item in files) > 12 * 1024 * 1024:
            raise _reject("This workbook is too large to review. Split it into smaller sheets.")
        for entry in files:
            lower = entry.filename.lower()
            if entry.flag_bits & 1 or any(word in lower for word in ("vbaproject", "externallinks/", "embeddings/", "activex/")):
                raise _reject("Upload a plain workbook without macros, embedded content or external links.")
            if lower.endswith((".rels", ".xml")):
                content = archive.read(entry).upper()
                if b"<!DOCTYPE" in content or b"<!ENTITY" in content or b'TARGETMODE="EXTERNAL"' in content:
                    raise _reject("External workbook content is unsupported.")


def _rows(headers: list[str], raw_rows) -> list[tuple[int, dict[str, str]]]:
    if not any(headers) or len(headers) > MAX_COLUMNS or len(set(h.casefold() for h in headers if h)) != len([h for h in headers if h]):
        raise _reject("The sheet must have distinct column headers.")
    rows = []
    for index, raw in enumerate(raw_rows, start=2):
        if index > MAX_ROWS + 1 or len(raw) > MAX_COLUMNS:
            raise _reject(f"Upload up to {MAX_ROWS} rows and {MAX_COLUMNS} columns per file.")
        values = {header: str(value).strip() if value is not None else "" for header, value in zip(headers, raw) if header}
        if any(len(value) > 350 or "\x00" in value for value in values.values()):
            raise _reject(f"Row {index} contains an unsupported value.")
        if any(values.values()):
            rows.append((index, values))
    if not rows:
        raise _reject("This file contains no import rows.")
    return rows


def read_table(extension: str, data: bytes) -> list[tuple[int, dict[str, str]]]:
    try:
        if extension == ".csv":
            rows = csv.reader(StringIO(data.decode("utf-8-sig")), strict=True)
            return _rows([item.strip() for item in next(rows, [])], rows)
        _check_xlsx(data)
        workbook = load_workbook(BytesIO(data), read_only=True, data_only=False, keep_links=False)
        try:
            sheet = workbook.active
            if not sheet or sheet.max_column and sheet.max_column > MAX_COLUMNS:
                raise _reject("The sheet has too many columns or is empty.")
            def plain_rows():
                for cells in sheet.iter_rows(max_col=min(sheet.max_column or MAX_COLUMNS, MAX_COLUMNS)):
                    if any(cell.data_type in ("f", "e") for cell in cells):
                        raise _reject("Replace formulas and spreadsheet errors with confirmed values before uploading.")
                    yield [cell.value for cell in cells]
            rows = plain_rows()
            headers = [str(value or "").strip() for value in next(rows, [])]
            return _rows(headers, rows)
        finally:
            workbook.close()
    except (BadZipFile, InvalidFileException, ParseError, ValueError, UnicodeError, csv.Error, KeyError, OSError) as exc:
        raise _reject("This file could not be read as a CSV or XLSX document.") from exc


def _pdf(data: bytes) -> bytes:
    if not data.startswith(b"%PDF-"):
        raise _reject("This file is not a PDF.")
    try:
        reader = PdfReader(BytesIO(data), strict=True)
        if reader.is_encrypted or not 1 <= len(reader.pages) <= 8:
            raise _reject("Upload an unencrypted PDF with up to eight pages.")
        root = reader.trailer["/Root"]
        if any(key in root for key in ("/OpenAction", "/AA", "/Names", "/AcroForm")):
            raise _reject("Upload a PDF without actions, forms or attachments.")
        writer = PdfWriter()
        for page in reader.pages:
            if any(key in page for key in ("/Annots", "/AA")):
                raise _reject("Upload a PDF without annotations or page actions.")
            writer.add_page(page)
        output = BytesIO()
        writer.write(output)
        if output.tell() > MAX_UPLOAD:
            raise _reject("The processed PDF is too large.")
        return output.getvalue()
    except (PdfReadError, ValueError, OSError, KeyError, RecursionError) as exc:
        raise _reject("This PDF could not be read safely.") from exc


def _image(data: bytes) -> bytes:
    try:
        with Image.open(BytesIO(data)) as source:
            if source.format not in {"JPEG", "PNG", "WEBP"} or source.width * source.height > 16_000_000 or getattr(source, "is_animated", False):
                raise _reject("Upload a single JPEG, PNG or WebP image under 16 megapixels.")
            image = ImageOps.exif_transpose(source).convert("RGB")
            image.thumbnail((2200, 2200))
            output = BytesIO()
            image.save(output, "JPEG", quality=88)
            return output.getvalue()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise _reject("This image could not be read safely.") from exc


def extract(model: type[BaseModel], name: str, extension: str, data: bytes, prompt: str) -> BaseModel:
    if not text_available():
        raise HTTPException(status_code=503, detail="Document extraction is unavailable. Upload a CSV or Excel file instead.")
    if extension == ".pdf":
        encoded = b64encode(_pdf(data)).decode("ascii")
        attachment = {"type": "input_file", "filename": "source.pdf", "file_data": f"data:application/pdf;base64,{encoded}"}
    else:
        encoded = b64encode(_image(data)).decode("ascii")
        attachment = {"type": "input_image", "image_url": f"data:image/jpeg;base64,{encoded}", "detail": "high"}
    try:
        result = _structured_response(model, name, [{"role": "user", "content": [attachment]}], prompt,
                                      timeout=28.0, max_tokens=6500)
    except ProviderUnavailable as exc:
        raise HTTPException(status_code=503, detail="Could not extract the document. Try a clearer file or use CSV/Excel.") from exc
    if result is None:
        raise _reject("The document did not yield a usable extract.")
    return result
