from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..models import ROLE_EMPLOYEE, ROLE_HR, Task, TaskEvidence, User, utcnow
from ..schemas import TaskCommentIn, TaskCreateIn, TaskUpdateIn
from ..security import get_active_user, limiter, require_hr
from ..services.rules import get_org, to_local, tz

router = APIRouter(prefix="/api/tasks", tags=["tasks"])
settings = get_settings()

MAX_FILES = 3

# extension -> (content type, magic-byte check)
_OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
ALLOWED = {
    "pdf": ("application/pdf", lambda b: b.startswith(b"%PDF")),
    "png": ("image/png", lambda b: b.startswith(b"\x89PNG\r\n\x1a\n")),
    "jpg": ("image/jpeg", lambda b: b.startswith(b"\xff\xd8\xff")),
    "jpeg": ("image/jpeg", lambda b: b.startswith(b"\xff\xd8\xff")),
    "gif": ("image/gif", lambda b: b[:6] in (b"GIF87a", b"GIF89a")),
    "webp": ("image/webp", lambda b: b[:4] == b"RIFF" and b[8:12] == b"WEBP"),
    "docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", lambda b: b.startswith(b"PK")),
    "xlsx": ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", lambda b: b.startswith(b"PK")),
    "pptx": ("application/vnd.openxmlformats-officedocument.presentationml.presentation", lambda b: b.startswith(b"PK")),
    "zip": ("application/zip", lambda b: b.startswith(b"PK")),
    "doc": ("application/msword", lambda b: b.startswith(_OLE)),
    "xls": ("application/vnd.ms-excel", lambda b: b.startswith(_OLE)),
    "ppt": ("application/vnd.ms-powerpoint", lambda b: b.startswith(_OLE)),
    "txt": ("text/plain", lambda b: _is_text(b)),
    "csv": ("text/csv", lambda b: _is_text(b)),
}
INLINE_OK = {"png", "jpg", "jpeg", "gif", "webp", "pdf"}


def _is_text(b: bytes) -> bool:
    if b"\x00" in b:
        return False
    try:
        b.decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


def _safe_name(name: str) -> str:
    base = re.split(r"[\\/]", name or "file")[-1]
    base = re.sub(r"[^A-Za-z0-9._ -]", "_", base).strip(" .") or "file"
    return base[-120:]


def _to_utc_naive(dt: datetime, org) -> datetime:  # noqa: ANN001
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=tz(org))
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


def _task_out(org, t: Task, include_user: bool = False) -> dict:  # noqa: ANN001
    now = utcnow()
    data = {
        "id": t.id, "title": t.title, "description": t.description, "priority": t.priority, "status": t.status,
        "deadline": to_local(org, t.deadline).isoformat(),
        "created_at": to_local(org, t.created_at).isoformat(),
        "started_at": to_local(org, t.started_at).isoformat() if t.started_at else None,
        "completed_at": to_local(org, t.completed_at).isoformat() if t.completed_at else None,
        "completion_note": t.completion_note,
        "hr_comment": t.hr_comment,
        "hr_comment_at": to_local(org, t.hr_comment_at).isoformat() if t.hr_comment_at else None,
        "is_overdue": t.status != "completed" and t.deadline < now,
        "completed_on_time": (t.completed_at <= t.deadline) if t.completed_at else None,
        "evidence": [{"id": e.id, "filename": e.filename, "content_type": e.content_type, "size_bytes": e.size_bytes,
                      "uploaded_at": to_local(org, e.uploaded_at).isoformat()} for e in t.evidence],
    }
    if include_user:
        data["user"] = {"id": t.user.id, "full_name": t.user.full_name, "employee_code": t.user.employee_code,
                        "department": t.user.department}
    return data


def _own_task(db: Session, user: User, task_id: int) -> Task:
    t = db.get(Task, task_id)
    if not t or t.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found.")
    return t


def _summary(items: list[dict]) -> dict:
    return {
        "total": len(items),
        "pending": sum(1 for i in items if i["status"] == "pending"),
        "in_progress": sum(1 for i in items if i["status"] == "in_progress"),
        "completed": sum(1 for i in items if i["status"] == "completed"),
        "overdue": sum(1 for i in items if i["is_overdue"]),
        "on_time": sum(1 for i in items if i["completed_on_time"] is True),
        "late": sum(1 for i in items if i["completed_on_time"] is False),
    }


@router.get("/me")
def my_tasks(user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    org = get_org(db)
    tasks = db.scalars(select(Task).where(Task.user_id == user.id).order_by(Task.deadline)).all()
    items = [_task_out(org, t) for t in tasks]
    return {"items": items, "summary": _summary(items)}


@router.post("", status_code=201)
def create_task(body: TaskCreateIn, user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    if user.role != ROLE_EMPLOYEE:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Tasks are created by employees.")
    limiter.check(f"task-create:{user.id}", 30, 3600)
    org = get_org(db)
    deadline = _to_utc_naive(body.deadline, org)
    if deadline <= utcnow():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The deadline must be in the future.")
    t = Task(user_id=user.id, title=body.title, description=body.description, priority=body.priority,
             deadline=deadline)
    db.add(t)
    db.commit()
    db.refresh(t)
    return {"task": _task_out(org, t)}


@router.patch("/{task_id}")
def update_task(task_id: int, body: TaskUpdateIn, user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    t = _own_task(db, user, task_id)
    if t.status == "completed":
        raise HTTPException(status.HTTP_409_CONFLICT, "A completed task can no longer be changed.")
    org = get_org(db)
    data = body.model_dump(exclude_unset=True)
    if "deadline" in data and data["deadline"] is not None:
        new_deadline = _to_utc_naive(data.pop("deadline"), org)
        if new_deadline <= utcnow():
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The deadline must be in the future.")
        t.deadline = new_deadline
    if data.get("status") == "in_progress" and t.status != "in_progress":
        t.started_at = utcnow()
    for k, v in data.items():
        if v is not None or k == "description":
            setattr(t, k, v)
    db.commit()
    return {"task": _task_out(org, t)}


@router.delete("/{task_id}")
def delete_task(task_id: int, user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    t = _own_task(db, user, task_id)
    if t.status == "completed":
        raise HTTPException(status.HTTP_409_CONFLICT, "Completed tasks are kept as a record and cannot be deleted.")
    db.delete(t)
    db.commit()
    return {"ok": True}


@router.post("/{task_id}/complete")
async def complete_task(
    task_id: int,
    note: str = Form(default="", max_length=2000),
    files: list[UploadFile] = File(...),
    user: User = Depends(get_active_user),
    db: Session = Depends(get_db),
) -> dict:
    t = _own_task(db, user, task_id)
    if t.status == "completed":
        raise HTTPException(status.HTTP_409_CONFLICT, "This task is already completed.")
    limiter.check(f"upload:{user.id}", 20, 3600)
    files = [f for f in files if f and f.filename]
    if not files:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Attach at least one evidence file.")
    if len(files) > MAX_FILES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Attach at most {MAX_FILES} files.")
    max_bytes = int(settings.max_upload_mb * 1024 * 1024)
    evidence = []
    for f in files:
        name = _safe_name(f.filename)
        ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
        if ext not in ALLOWED:
            raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                                f"{name}: file type not allowed. Use PDF, images, Office files, TXT, CSV or ZIP.")
        data = await f.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                                f"{name}: larger than {settings.max_upload_mb:g} MB.")
        if not data:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{name}: the file is empty.")
        ctype, check = ALLOWED[ext]
        if not check(data[:4096] if ext not in ("txt", "csv") else data):
            raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, f"{name}: content does not match its type.")
        evidence.append(TaskEvidence(filename=name, content_type=ctype, size_bytes=len(data),
                                     sha256=hashlib.sha256(data).hexdigest(), data=data))
    t.evidence.extend(evidence)
    t.status = "completed"
    t.completed_at = utcnow()
    t.completion_note = note.strip() or None
    db.commit()
    org = get_org(db)
    return {"task": _task_out(org, t)}


@router.get("/{task_id}/evidence/{evidence_id}")
def download_evidence(task_id: int, evidence_id: int, inline: bool = False,
                      user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> Response:
    ev = db.get(TaskEvidence, evidence_id)
    if not ev or ev.task_id != task_id or (user.role != ROLE_HR and ev.task.user_id != user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found.")
    ext = ev.filename.rsplit(".", 1)[-1].lower()
    disposition = "inline" if inline and ext in INLINE_OK else "attachment"
    return Response(
        content=ev.data,
        media_type=ev.content_type,
        headers={
            "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(ev.filename)}",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
            "Cache-Control": "private, no-store",
        },
    )


# --------------------------------------------------------------------------- HR views

@router.get("")
def all_tasks(
    status_: str | None = Query(default=None, alias="status", pattern="^(pending|in_progress|completed|overdue)$"),
    user_id: int | None = None,
    hr: User = Depends(require_hr), db: Session = Depends(get_db),
) -> dict:
    org = get_org(db)
    q = select(Task)
    if user_id:
        q = q.where(Task.user_id == user_id)
    if status_ == "overdue":
        q = q.where(Task.status != "completed", Task.deadline < utcnow())
    elif status_:
        q = q.where(Task.status == status_)
    tasks = db.scalars(q.order_by(Task.deadline.desc()).limit(500)).all()
    items = [_task_out(org, t, include_user=True) for t in tasks]
    return {"items": items, "summary": _summary(items)}


@router.post("/{task_id}/comment")
def comment(task_id: int, body: TaskCommentIn, hr: User = Depends(require_hr), db: Session = Depends(get_db)) -> dict:
    t = db.get(Task, task_id)
    if not t:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found.")
    t.hr_comment = body.comment
    t.hr_comment_at = utcnow()
    db.commit()
    return {"task": _task_out(get_org(db), t, include_user=True)}
