from __future__ import annotations

from base64 import b64encode
from contextlib import contextmanager
from hashlib import sha256
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import require_role
from app.core.responses import make_response
from app.models.user import User
from app.modules.ai_assist import documents, menu_import, provider, receipt_import, reports, service, template_import
from app.modules.catalog.service import CatalogError
from app.modules.procurement.purchases_service import PurchaseError


router = APIRouter(prefix="/api/ai-assist", tags=["ai-assist"])
assistant_user = require_role("owner", "manager")
MAX_AUDIO_BYTES = 3 * 1024 * 1024


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    message: str = Field(min_length=1, max_length=1200)
    conversation_id: UUID | None = None


class Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: Literal[True]
    revision: str | None = Field(default=None, max_length=36)


@contextmanager
def _measure_provider(db: Session, user: User, turn_id: str):
    with provider.collect_usage() as entries:
        yield
    service.record_provider_usage(db, user, turn_id, entries)


@router.get("/config")
def config(user: User = Depends(assistant_user), db: Session = Depends(get_db)) -> dict:
    service.require_access(db, user)
    capabilities = {kind: service.accessible(db, user, kind) for kind in service.CAPABILITIES}
    capabilities["voice"] = capabilities["voice"] and provider.voice_available()
    return make_response(True, "AI Assist loaded", {
        "capabilities": capabilities, "natural_language": provider.text_available(),
        "speech": service.accessible(db, user, "voice") and provider.speech_available(),
    })


@router.get("/turns")
def history(response: Response, user: User = Depends(assistant_user), db: Session = Depends(get_db)) -> dict:
    service.require_access(db, user)
    response.headers["Cache-Control"] = "no-store"
    return make_response(True, "History loaded", service.recent_turns(db, user))


@router.post("/turns")
def ask(body: Question, user: User = Depends(assistant_user), db: Session = Depends(get_db)) -> dict:
    turn_id = service.reserve_request(db, user, "chat", str(body.conversation_id) if body.conversation_id else None)
    with _measure_provider(db, user, turn_id):
        try:
            intent = provider.interpret(body.message)
        except provider.ProviderUnavailable as exc:
            raise HTTPException(status_code=503, detail="AI Assist is temporarily unavailable. Try again shortly.") from exc
        result = service.finish_turn(db, user, turn_id, intent, body.message)
    return make_response(True, "Request processed", result)


@router.post("/turns/{turn_id}/confirm")
def confirm(turn_id: str, approval: Confirmation, user: User = Depends(assistant_user), db: Session = Depends(get_db)) -> dict:
    service.require_access(db, user)
    try:
        result = service.confirm(db, user, turn_id, approval.revision)
    except (CatalogError, PurchaseError) as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return make_response(True, "Change saved", result)


@router.post("/turns/{turn_id}/cancel")
def cancel(turn_id: str, user: User = Depends(assistant_user), db: Session = Depends(get_db)) -> dict:
    service.require_access(db, user)
    return make_response(True, "Review cancelled", service.cancel(db, user, turn_id))


@router.get("/turns/{turn_id}/export")
def export_result(turn_id: str, format: Literal["xlsx", "pdf"], delivery: Literal["file", "json"] = "file", user: User = Depends(assistant_user),
                  db: Session = Depends(get_db)) -> Response:
    service.require_access(db, user)
    kind, title, snapshot = service.report_snapshot(db, user, turn_id)
    if kind in template_import.SOURCES:
        if format != "xlsx":
            raise HTTPException(status_code=422, detail="Import templates are available in Excel format.")
        return _download(template_import.workbook(kind, snapshot),
                         "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                         f"billiq-{template_import.SOURCES[kind]}-template.xlsx", delivery)
    media_type = "application/pdf" if format == "pdf" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return _download(reports.render(title, snapshot, format), media_type, f"billiq-report.{format}", delivery)


def _download(content: bytes, media_type: str, filename: str, delivery: str) -> Response:
    if delivery == "json":
        from fastapi.responses import JSONResponse

        return JSONResponse(make_response(True, "Export ready", {"content": b64encode(content).decode("ascii"),
                                                                  "mime_type": media_type, "name": filename}),
                            headers={"Cache-Control": "no-store"})
    return Response(content, media_type=media_type,
                    headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"})


@router.post("/import-previews/{module}")
def prepare_import_template(module: Literal["customers", "inventory"], file: UploadFile = File(...),
                            conversation_id: UUID | None = None, user: User = Depends(assistant_user),
                            db: Session = Depends(get_db)) -> dict:
    kind = f"import_{module}"
    service.require_access(db, user, kind)
    _, extension = documents.filename_parts(file.filename)
    data = file.file.read(documents.MAX_UPLOAD + 1)
    if not data or len(data) > documents.MAX_UPLOAD:
        raise HTTPException(status_code=413, detail="Select a nonempty document no larger than 2 MB.")
    turn_id = service.reserve_request(db, user, kind, str(conversation_id) if conversation_id else None)
    response = template_import.preview(db, user.tenant_id, kind, extension, data)
    return make_response(True, "Import preview ready", service.finish_template_upload(db, user, turn_id, kind, response))


@router.post("/imports/menu")
def upload_menu(file: UploadFile = File(...), conversation_id: UUID | None = None,
                user: User = Depends(assistant_user), db: Session = Depends(get_db)) -> dict:
    service.require_access(db, user, "import_products")
    name, extension = documents.filename_parts(file.filename)
    data = file.file.read(documents.MAX_UPLOAD + 1)
    if not data or len(data) > documents.MAX_UPLOAD:
        raise HTTPException(status_code=413, detail="Select a nonempty document no larger than 2 MB.")
    turn_id = service.reserve_request(db, user, "import_products", str(conversation_id) if conversation_id else None)
    with _measure_provider(db, user, turn_id):
        rows = menu_import.read(extension, data)
    return make_response(True, "Import review ready", service.finish_menu_upload(
        db, user, turn_id, name, sha256(data).hexdigest(), rows,
    ))


@router.put("/imports/menu/{turn_id}")
def edit_menu(turn_id: str, payload: menu_import.MenuReview, user: User = Depends(assistant_user),
              db: Session = Depends(get_db)) -> dict:
    return make_response(True, "Review updated", service.edit_menu_review(db, user, turn_id, payload))


@router.get("/imports/menu/{turn_id}/template")
def export_menu(turn_id: str, delivery: Literal["file", "json"] = "file", user: User = Depends(assistant_user), db: Session = Depends(get_db)) -> Response:
    return _download(service.menu_template(db, user, turn_id), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     "billiq-products-template.xlsx", delivery)


@router.post("/imports/purchase")
def upload_purchase(file: UploadFile = File(...), conversation_id: UUID | None = None,
                    user: User = Depends(assistant_user), db: Session = Depends(get_db)) -> dict:
    service.require_access(db, user, "procurement")
    name, extension = documents.filename_parts(file.filename)
    data = file.file.read(documents.MAX_UPLOAD + 1)
    if not data or len(data) > documents.MAX_UPLOAD:
        raise HTTPException(status_code=413, detail="Select a nonempty document no larger than 2 MB.")
    turn_id = service.reserve_request(db, user, "procurement", str(conversation_id) if conversation_id else None)
    with _measure_provider(db, user, turn_id):
        receipt = receipt_import.read(extension, data)
    return make_response(True, "Receipt review ready", service.save_purchase_review(
        db, user, turn_id, receipt, filename=name, digest=sha256(data).hexdigest(),
    ))


@router.put("/imports/purchase/{turn_id}")
def edit_purchase(turn_id: str, payload: receipt_import.ReceiptEdit, user: User = Depends(assistant_user),
                  db: Session = Depends(get_db)) -> dict:
    return make_response(True, "Receipt review updated", service.save_purchase_review(
        db, user, turn_id, payload.receipt, revision=payload.revision,
    ))


@router.post("/transcribe")
def transcribe(file: UploadFile = File(...), user: User = Depends(assistant_user), db: Session = Depends(get_db)) -> dict:
    service.require_access(db, user, "voice")
    if not provider.voice_available():
        raise HTTPException(status_code=503, detail="Voice input is unavailable. You can type your request.")
    audio = file.file.read(MAX_AUDIO_BYTES + 1)
    if len(audio) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Record a shorter request and try again.")
    if len(audio) < 16:
        raise HTTPException(status_code=415, detail="The recording is empty or unsupported.")
    if audio.startswith(b"\x1a\x45\xdf\xa3"):
        extension, content_type = "webm", "audio/webm"
    elif audio[4:8] == b"ftyp":
        extension, content_type = "m4a", "audio/mp4"
    elif audio.startswith(b"OggS"):
        extension, content_type = "ogg", "audio/ogg"
    else:
        raise HTTPException(status_code=415, detail="This recording format is unsupported.")
    turn_id = service.reserve_request(db, user, "voice")
    with _measure_provider(db, user, turn_id):
        try:
            transcript = provider.transcribe(audio, extension, content_type)
        except provider.ProviderUnavailable as exc:
            raise HTTPException(status_code=503, detail="Could not transcribe the recording. Try again or type your request.") from exc
    service.require_access(db, user, "voice")
    return make_response(True, "Transcript ready for review", {"text": transcript})


@router.post("/turns/{turn_id}/speech")
def speech(turn_id: str, user: User = Depends(assistant_user), db: Session = Depends(get_db)) -> dict:
    service.require_access(db, user, "voice")
    if not provider.speech_available():
        raise HTTPException(status_code=503, detail="Spoken replies are not configured.")
    text = service.speech_text(db, user, turn_id)
    service.reserve_request(db, user, "voice")
    try:
        audio = provider.speak(text)
    except provider.ProviderUnavailable as exc:
        raise HTTPException(status_code=503, detail="Could not play the reply. The text is available in chat.") from exc
    service.require_access(db, user, "voice")
    service.speech_text(db, user, turn_id)
    return make_response(True, "Audio ready", {"audio": b64encode(audio).decode("ascii")})
