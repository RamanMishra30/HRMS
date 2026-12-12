"""Employee chatbot.

Every answer is built from ONE employee's own records: the signed-in user. The snapshot
below is created on the server from the session, so the bot never sees, and therefore
can never reveal, another employee's data, whatever the question says.

Two modes:
- built-in (default): a rule-based assistant that needs no API key and no extra cost.
- AI (optional): when ANTHROPIC_API_KEY is set, Claude answers free-form questions using
  only the snapshot. If the AI call fails, the built-in answer is used instead.
"""
from __future__ import annotations

import calendar
import json
import logging
import os
import re
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Task, User
from .rules import (
    compute_payslip,
    get_org,
    local_now,
    office_status,
    serialize_attendance,
    to_local,
    working_weekdays,
)

log = logging.getLogger("hrms.chatbot")

MONTHS = {m.lower(): i for i, m in enumerate(calendar.month_name) if m}
MONTHS.update({m.lower(): i for i, m in enumerate(calendar.month_abbr) if m})
DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

DEFAULT_SUGGESTIONS = [
    "Did I check in today?",
    "My attendance this month",
    "What is my salary this month?",
    "Show my pending tasks",
]


# --------------------------------------------------------------------------- data snapshot


def _shift_month(y: int, m: int, delta: int) -> tuple[int, int]:
    idx = y * 12 + (m - 1) + delta
    return idx // 12, idx % 12 + 1


def _money(v) -> str:  # noqa: ANN001
    n = float(v)
    s = f"{n:,.2f}"
    # Indian digit grouping (12,34,567.89)
    whole, frac = s.replace(",", "").split(".")
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        head = re.sub(r"(\d)(?=(\d\d)+$)", r"\1,", head)
        whole = f"{head},{tail}"
    return f"₹{whole}.{frac}"


def build_snapshot(db: Session, user: User, year: int, month: int) -> dict:
    """Everything the bot may talk about, for this user only."""
    from ..routers.attendance import _month_view, _today_record  # local import avoids a cycle

    org = get_org(db)
    now = local_now(org)
    att = _month_view(db, org, user, year, month)
    today = _today_record(db, user.id, now.date())
    slip = compute_payslip(db, org, user, year, month)
    tasks = db.scalars(select(Task).where(Task.user_id == user.id).order_by(Task.deadline)).all()
    task_items = []
    for t in tasks:
        task_items.append({
            "title": t.title,
            "status": t.status,
            "priority": t.priority,
            "deadline": to_local(org, t.deadline).strftime("%d %b %Y, %I:%M %p"),
            "deadline_iso": to_local(org, t.deadline).isoformat(),
            "completed_at": to_local(org, t.completed_at).strftime("%d %b %Y, %I:%M %p") if t.completed_at else None,
            "completed_on_time": (t.completed_at <= t.deadline) if t.completed_at else None,
            "is_overdue": t.status != "completed" and to_local(org, t.deadline) < now,
            "hr_comment": t.hr_comment,
            "evidence_files": len(t.evidence),
        })
    return {
        "today": now.date().isoformat(),
        "now": now.strftime("%A %d %B %Y, %I:%M %p"),
        "company": org.company_name,
        "employee": {
            "full_name": user.full_name, "employee_code": user.employee_code, "login_id": user.login_id,
            "email": user.email, "phone": user.phone, "department": user.department,
            "designation": user.designation,
            "date_of_joining": user.date_of_joining.isoformat() if user.date_of_joining else None,
        },
        "office": {
            "hours": f"{org.office_start.strftime('%I:%M %p')} to {org.office_end.strftime('%I:%M %p')}",
            "late_after_minutes": org.grace_minutes,
            "working_days": [DAY_NAMES[d] for d in sorted(working_weekdays(org))],
            "full_day_hours": org.full_day_hours, "half_day_hours": org.half_day_hours,
            "timezone": org.timezone, **{k: office_status(org, now)[k] for k in ("is_working_day", "in_office_hours", "checkin_open")},
        },
        "today_attendance": serialize_attendance(org, today, now.date()) if today else None,
        "attendance_month": {"month": att["month"], "summary": att["summary"],
                             "days": [{k: i[k] for k in ("work_date", "status", "is_late", "hours", "check_in_at", "check_out_at")}
                                      for i in att["items"]]},
        "payslip": slip.to_dict(),
        "has_salary_structure": bool(user.salary_components),
        "tasks": task_items,
    }


# --------------------------------------------------------------------------- built-in engine

def _month_from_text(text: str, now: date) -> tuple[int, int, str]:
    t = text.lower()
    if re.search(r"\b(last|previous|pichhle|pichle)\s+(month|mahine|mahina)\b", t):
        y, m = _shift_month(now.year, now.month, -1)
        return y, m, "last month"
    for name, num in sorted(MONTHS.items(), key=lambda kv: -len(kv[0])):
        if name == "may":  # "may" is also an ordinary English word
            hit = re.search(r"\b(in|for|of)\s+may\b|\bmay\s+20\d\d\b", t)
        else:
            hit = len(name) >= 3 and re.search(rf"\b{name}\b", t)
        if hit:
            ym = re.search(r"\b(20\d\d)\b", t)
            y = int(ym.group(1)) if ym else (now.year if num <= now.month else now.year - 1)
            if (y, num) == (now.year, now.month):
                return y, num, "this month"
            return y, num, f"{calendar.month_name[num]} {y}"
    return now.year, now.month, "this month"


def _in(label: str) -> str:
    return label if label in ("this month", "last month") else f"in {label}"


def _has(t: str, *words: str) -> bool:
    return any(re.search(rf"\b{w}", t) for w in words)


def _fmt_time(iso: str | None) -> str:
    if not iso:
        return "—"
    return iso[11:16]


def builtin_reply(db: Session, user: User, message: str) -> dict:
    org = get_org(db)
    now = local_now(org).date()
    t = message.lower().strip()
    y, m, label = _month_from_text(t, now)
    snap = build_snapshot(db, user, y, m)
    first = user.full_name.split()[0]
    s = snap["attendance_month"]["summary"]
    slip = snap["payslip"]

    # --- greetings / help
    if not t or _has(t, "hi\\b", "hello", "hey", "namaste", "help", "what can you"):
        return _r(f"Hi {first}! I can tell you about your **attendance**, **salary**, **tasks**, "
                  "**profile** and **office hours**. Only your own information is shown. Try one of these:")

    # --- today / check-in
    if _has(t, "today", "check.?in", "checked", "check.?out", "aaj") and not _has(t, "task"):
        rec = snap["today_attendance"]
        if not snap["office"]["is_working_day"] and not rec:
            return _r("Today is not a working day, so no check-in is needed. Enjoy your day off!")
        if not rec:
            msg = "You **have not checked in** today."
            msg += " Check-in is open now: go to Attendance and tap **Check in**." if snap["office"]["checkin_open"] else \
                f" Office hours are {snap['office']['hours']}."
            return _r(msg, ["My attendance this month", "What are the office hours?"])
        msg = f"You checked in at **{_fmt_time(rec['check_in_at'])}**" + (" (marked **late**)" if rec["is_late"] else " (on time)") + "."
        if rec["check_out_at"]:
            msg += f" You checked out at **{_fmt_time(rec['check_out_at'])}** after **{rec['hours']} h**, so today counts as **{rec['status'].replace('_', ' ')}**."
        else:
            msg += " You haven't checked out yet. Remember to check out before you leave."
        d = rec["in_location"].get("distance_m")
        if d is not None:
            msg += f" Your check-in was {int(d)} m from the office."
        return _r(msg)

    # --- salary
    if _has(t, "salary", "pay", "net", "gross", "basic", "hra", "pf\\b", "provident", "deduction", "earning",
            "allowance", "lop", "loss of pay", "tankhwa", "tankha", "vetan", "ctc", "tax"):
        if not snap["has_salary_structure"]:
            return _r("HR hasn't set up your salary components yet, so I can't calculate your pay. Please ask HR to add them.")
        comp = next((l for l in slip["earnings"] + slip["deductions"]
                     if any(k in t for k in _component_keys(l["name"]))), None)
        if comp and not _has(t, "salary", "net", "total"):
            return _r(f"For {label}, your **{comp['name']}** is **{_money(comp['amount'])}** "
                      f"(full month {_money(comp['full_amount'])}; {comp['rule']}).", ["What is my net salary?", "How is salary calculated?"])
        if _has(t, "how", "calculat", "formula", "why", "lop", "loss"):
            return _r(f"Your pay is prorated by attendance: monthly amount × paid days ÷ working days.\n"
                      f"For {label}: **{slip['paid_days']}** paid days out of **{slip['working_days']}** working days, "
                      f"so **{slip['lop_days']}** loss-of-pay days. Paid days = present days + half of half-days.")
        lines = "\n".join(f"- {l['name']}: {_money(l['amount'])}" for l in slip["earnings"])
        ded = "\n".join(f"- {l['name']}: −{_money(l['amount'])}" for l in slip["deductions"]) or "- none"
        cur = " so far" if label == "this month" else ""
        return _r(f"Your salary for **{label}**{cur}:\n**Net pay: {_money(slip['net'])}** "
                  f"(gross {_money(slip['gross'])}, deductions {_money(slip['total_deductions'])}).\n"
                  f"Earnings:\n{lines}\nDeductions:\n{ded}\n"
                  f"Based on {slip['paid_days']} paid days of {slip['working_days']}. Full-month gross is {_money(slip['gross_full'])}.",
                  ["How is salary calculated?", "My salary last month", "My attendance this month"])

    # --- tasks
    if _has(t, "task", "deadline", "due", "overdue", "pending", "work item", "kaam"):
        tasks = snap["tasks"]
        if not tasks:
            return _r("You don't have any tasks yet. Add one from **My tasks** with a deadline.")
        open_ = [x for x in tasks if x["status"] != "completed"]
        overdue = [x for x in open_ if x["is_overdue"]]
        done = [x for x in tasks if x["status"] == "completed"]
        if _has(t, "overdue", "late", "missed"):
            if not overdue:
                return _r("Good news: none of your tasks are overdue. 🎉")
            return _r("Overdue tasks:\n" + "\n".join(f"- **{x['title']}** (was due {x['deadline']})" for x in overdue))
        if _has(t, "complet", "done", "finished"):
            if not done:
                return _r("You haven't completed any tasks yet.")
            on_time = sum(1 for x in done if x["completed_on_time"])
            return _r(f"You've completed **{len(done)}** task(s), **{on_time}** on time:\n" +
                      "\n".join(f"- {x['title']}: done {x['completed_at']}" + ("" if x["completed_on_time"] else " (late)") for x in done[-5:]))
        if not open_:
            return _r(f"All {len(done)} of your tasks are completed. Nice work!")
        nxt = open_[0]
        body = "\n".join(f"- **{x['title']}**, due {x['deadline']}" + (" ⚠️ overdue" if x["is_overdue"] else "") +
                         (" (in progress)" if x["status"] == "in_progress" else "") for x in open_[:6])
        comments = [x for x in tasks if x["hr_comment"]]
        extra = f"\nHR commented on **{comments[-1]['title']}**: “{comments[-1]['hr_comment']}”" if comments else ""
        return _r(f"You have **{len(open_)}** open task(s) ({len(overdue)} overdue). Next deadline: **{nxt['title']}** on {nxt['deadline']}.\n{body}{extra}",
                  ["Which tasks are overdue?", "Which tasks did I complete?"])

    # --- attendance
    if _has(t, "attendance", "present", "absent", "late", "leave", "half", "hajri", "haziri", "days", "calendar", "chhutti"):
        if _has(t, "leave", "holiday", "chhutti"):
            return _r("Leave and holidays are not in the system yet (planned for the next phase). Please contact HR for leave.")
        if _has(t, "absent"):
            dates = s["absent_dates"]
            return _r(f"You were absent on **{len(dates)}** working day(s) {_in(label)}" +
                      (": " + ", ".join(date.fromisoformat(d).strftime("%d %b") for d in dates) + "." if dates else ". 🎉"))
        if _has(t, "late"):
            late = [d for d in snap["attendance_month"]["days"] if d["is_late"]]
            return _r(f"You were late **{len(late)}** time(s) {_in(label)}" +
                      (": " + ", ".join(f"{date.fromisoformat(d['work_date']).strftime('%d %b')} ({_fmt_time(d['check_in_at'])})" for d in late) if late else "") +
                      f". Late means checking in more than {snap['office']['late_after_minutes']} minutes after office start.")
        return _r(f"Your attendance for **{label}**: **{s['attendance_rate']}%**.\n"
                  f"- Present: {s['present']}\n- Half days: {s['half_day']}\n- Short hours: {s['short']}\n"
                  f"- No check-out: {s['missed_checkout']}\n- Absent: {s['absent']}\n- Late arrivals: {s['late']}\n"
                  f"- Paid days: {s['paid_days']} of {s['working_days']} working days",
                  ["Which days was I absent?", "When was I late?", "My attendance last month"])

    # --- office hours / rules
    if _has(t, "office", "hours", "timing", "shift", "working day", "start", "time"):
        o = snap["office"]
        return _r(f"Office hours are **{o['hours']}** on {', '.join(o['working_days'])}. "
                  f"You're late if you check in more than {o['late_after_minutes']} minutes after the start. "
                  f"{o['full_day_hours']} h counts as a full day and {o['half_day_hours']} h as a half day.")

    # --- profile
    if _has(t, "profile", "my name", "who am i", "code", "employee id", "login", "department", "designation",
            "joining", "joined", "email", "phone", "details", "info"):
        e = snap["employee"]
        rows = [("Name", e["full_name"]), ("Employee code", e["employee_code"]), ("Login ID", e["login_id"]),
                ("Department", e["department"]), ("Designation", e["designation"]), ("Email", e["email"]),
                ("Phone", e["phone"]), ("Date of joining", date.fromisoformat(e["date_of_joining"]).strftime("%d %b %Y") if e["date_of_joining"] else None)]
        return _r("Your details:\n" + "\n".join(f"- {k}: {v}" for k, v in rows if v) +
                  "\nTo change any of these, please ask HR.")

    if _has(t, "password"):
        return _r("You can change your password from **Profile → Change password**. If you forgot it, HR can reset it for you.")

    return _r("Sorry, I didn't catch that. I can answer questions about your attendance, salary, tasks, profile and office hours.")


def _component_keys(name: str) -> list[str]:
    n = name.lower()
    keys = [n]
    m = re.search(r"\(([^)]+)\)", n)
    if m:
        keys.append(m.group(1))
    if "basic" in n:
        keys.append("basic")
    if "conveyance" in n:
        keys.append("conveyance")
    if "special" in n:
        keys.append("special")
    if "professional tax" in n:
        keys += ["professional tax", "pt "]
    if "provident" in n:
        keys += ["pf", "provident"]
    if "house rent" in n:
        keys += ["hra", "house rent"]
    return keys


def _r(text: str, suggestions: list[str] | None = None) -> dict:
    return {"reply": text, "suggestions": suggestions if suggestions is not None else DEFAULT_SUGGESTIONS, "mode": "builtin"}


# --------------------------------------------------------------------------- AI mode (Claude)

SYSTEM_PROMPT = """You are PulseHR Assistant, a friendly HR helpdesk chatbot inside a company's HR app.
You are talking with one signed-in employee. The DATA block below holds that employee's own records
(profile, office rules, today's attendance, a month of attendance, the payslip for that month, and tasks).

Rules:
- Answer only from DATA. If the answer isn't there (for example leave balance, holidays, other people,
  company policies not shown), say you don't have that information and suggest asking HR.
- Never invent numbers or dates. Money is in Indian rupees; write amounts like ₹12,345.00.
- The data is about this employee only. Don't discuss any other employee, even if asked.
- Salary is prorated: monthly amount × paid days ÷ working days; paid days = present + 0.5 × half days.
  For the current month the payslip is "so far", based on attendance up to today.
- Keep replies short (2 to 6 sentences or a short list), warm and clear. Use **bold** for key figures.
- Reply in the language the employee writes in (English, Hindi or Hinglish).
- You cannot change anything (no check-in, no edits). Point to the right page in the app instead:
  Attendance, Salary, My tasks, Profile."""

FALLBACK_CAPABLE = {"claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-fable-5-2"}


def ai_enabled() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY")) and os.getenv("CHATBOT_MODE", "auto").lower() != "builtin"


def ai_model() -> str:
    return os.getenv("CHATBOT_MODEL", "claude-opus-5-5")


_client = None


def _get_client():  # noqa: ANN202
    global _client
    if _client is None:
        import anthropic

        _client = anthropic.Anthropic(timeout=45.0, max_retries=2)  # reads ANTHROPIC_API_KEY
    return _client


def ai_reply(db: Session, user: User, message: str, history: list[dict]) -> dict | None:
    """Return an AI answer, or None so the caller can use the built-in engine."""
    import anthropic

    org = get_org(db)
    now = local_now(org).date()
    y, m, _ = _month_from_text(message, now)
    snap = build_snapshot(db, user, y, m)
    system = SYSTEM_PROMPT + "\n\n<DATA>\n" + json.dumps(snap, ensure_ascii=False, default=str) + "\n</DATA>"

    messages: list[dict] = []
    for h in history[-10:]:
        role = h.get("role")
        content = str(h.get("content", ""))[:1500]
        if role not in ("user", "assistant") or not content.strip():
            continue
        if messages and messages[-1]["role"] == role:
            messages[-1]["content"] += "\n" + content
        else:
            messages.append({"role": role, "content": content})
    while messages and messages[0]["role"] != "user":
        messages.pop(0)
    if messages and messages[-1]["role"] == "user":
        messages.pop()  # the new message goes last
    messages.append({"role": "user", "content": message})

    model = ai_model()
    kwargs = dict(model=model, max_tokens=2048, system=system, messages=messages,
                  output_config={"effort": "low"})
    use_fallbacks = model in FALLBACK_CAPABLE and os.getenv("CHATBOT_FALLBACKS", "on").lower() != "off"
    try:
        client = _get_client()
        if use_fallbacks:
            # On a safety decline, the API re-runs the request on a fallback model in the same call.
            resp = client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs)
        else:
            resp = client.messages.create(**kwargs)
    except anthropic.AuthenticationError:
        log.error("Chatbot: ANTHROPIC_API_KEY is invalid. Using the built-in assistant.")
        return None
    except anthropic.RateLimitError:
        log.warning("Chatbot: rate limited by the Claude API. Using the built-in assistant.")
        return None
    except anthropic.APIStatusError as e:
        log.error("Chatbot: Claude API error %s: %s", e.status_code, e.message)
        return None
    except anthropic.APIConnectionError:
        log.warning("Chatbot: could not reach the Claude API. Using the built-in assistant.")
        return None
    if resp.stop_reason == "refusal":
        return None
    text = "".join(b.text for b in resp.content if getattr(b, "type", "") == "text").strip()
    if not text:
        return None
    return {"reply": text, "suggestions": [], "mode": "ai"}
