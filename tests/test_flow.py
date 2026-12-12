"""End-to-end API test of the phase-one flow, on a throwaway SQLite database."""
import os
import tempfile
from datetime import datetime, timedelta

_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ.update(APP_ENV="dev", DATABASE_URL=f"sqlite:///{_db.name}", HR_SIGNUP_CODE="", COOKIE_SECURE="false")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.security import limiter  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


@pytest.fixture(scope="module")
def hr():
    limiter.reset()
    with TestClient(app) as c:
        r = c.post("/api/auth/hr-signup", json={"company_name": "Acme", "full_name": "Asha HR",
                                                "email": "asha@acme-corp.com", "password": "Secret123"})
        assert r.status_code == 201, r.text
        c.headers["X-CSRF-Token"] = r.json()["csrf_token"]
        # Open the office all day, every day, so the test does not depend on the clock.
        r = c.put("/api/settings", json={
            "company_name": "Acme", "timezone": "Asia/Kolkata", "office_start": "00:00", "office_end": "23:59",
            "early_checkin_minutes": 0, "grace_minutes": 240, "working_days": [0, 1, 2, 3, 4, 5, 6],
            "full_day_hours": 8, "half_day_hours": 4, "office_lat": 28.6139, "office_lng": 77.2090,
            "geofence_radius_m": 500, "enforce_geofence": False, "ping_interval_minutes": 15})
        assert r.status_code == 200, r.text
        yield c


def test_security_basics(hr):
    with TestClient(app) as anon:
        assert anon.get("/api/employees").status_code == 401
        # Second HR signup without code is closed.
        r = anon.post("/api/auth/hr-signup", json={"company_name": "X", "full_name": "Y", "email": "y@example.com",
                                                   "password": "Secret123"})
        assert r.status_code == 403
        # Cross-site POST blocked.
        r = anon.post("/api/auth/login", json={"login_id": "a", "password": "b"},
                      headers={"Origin": "https://evil.example"})
        assert r.status_code == 403
        r = anon.get("/")
        assert "Content-Security-Policy" in r.headers
    # CSRF token required on writes.
    token = hr.headers.pop("X-CSRF-Token")
    assert hr.post("/api/employees", json={}).status_code == 403
    hr.headers["X-CSRF-Token"] = token
    cookie = hr.cookies.get("hrms_session")
    assert cookie


def test_full_flow(hr):
    r = hr.post("/api/employees", json={
        "full_name": "Ravi Kumar", "email": "ravi@acme-corp.com", "employee_code": "EMP001",
        "department": "Sales", "designation": "Executive", "monthly_gross": "50000"})
    assert r.status_code == 201, r.text
    body = r.json()
    creds = body["credentials"]
    assert creds["login_id"] == "emp001"
    assert any(c["is_basic"] for c in body["components"])
    emp_id = body["employee"]["id"]

    with TestClient(app) as emp:
        r = emp.post("/api/auth/login", json={"login_id": "EMP001", "password": "wrong-pass1"})
        assert r.status_code == 401
        r = emp.post("/api/auth/login", json={"login_id": "EMP001", "password": creds["temporary_password"]})
        assert r.status_code == 200, r.text
        emp.headers["X-CSRF-Token"] = r.json()["csrf_token"]
        # Must change temp password before anything else.
        assert emp.get("/api/attendance/me").status_code == 403
        r = emp.post("/api/auth/change-password", json={"current_password": creds["temporary_password"],
                                                        "new_password": "NewPass123"})
        assert r.status_code == 200, r.text
        emp.headers["X-CSRF-Token"] = r.json()["csrf_token"]

        # Attendance with location.
        assert emp.post("/api/attendance/check-in", json={"lat": 999, "lng": 0}).status_code == 422
        r = emp.post("/api/attendance/check-in", json={"lat": 28.614, "lng": 77.21, "accuracy": 12})
        assert r.status_code == 201, r.text
        assert r.json()["record"]["in_location"]["distance_m"] < 500
        assert emp.post("/api/attendance/check-in", json={"lat": 28.614, "lng": 77.21}).status_code == 409
        assert emp.post("/api/attendance/ping", json={"lat": 28.615, "lng": 77.21}).json()["accepted"] is True
        r = emp.get("/api/attendance/me")
        assert r.status_code == 200 and r.json()["today"]["status"] == "working"
        r = emp.post("/api/attendance/check-out", json={"lat": 28.614, "lng": 77.21})
        assert r.status_code == 200 and r.json()["record"]["status"] == "short"

        # Salary visible to employee.
        r = emp.get("/api/payroll/me")
        assert r.status_code == 200, r.text
        slip = r.json()["payslip"]
        assert slip["working_days"] > 0 and float(slip["gross_full"]) == 50000.0

        # Tasks with deadline and evidence.
        deadline = (datetime.now() + timedelta(days=3)).strftime("%Y-%m-%dT%H:%M")
        r = emp.post("/api/tasks", json={"title": "Prepare report", "deadline": deadline, "priority": "high"})
        assert r.status_code == 201, r.text
        tid = r.json()["task"]["id"]
        assert emp.patch(f"/api/tasks/{tid}", json={"status": "in_progress"}).json()["task"]["status"] == "in_progress"
        r = emp.post(f"/api/tasks/{tid}/complete", data={"note": "Done"},
                     files={"files": ("evil.png", b"<script>alert(1)</script>", "image/png")})
        assert r.status_code == 415
        r = emp.post(f"/api/tasks/{tid}/complete", data={"note": "Done"},
                     files={"files": ("proof.png", PNG, "image/png")})
        assert r.status_code == 200, r.text
        task = r.json()["task"]
        assert task["status"] == "completed" and task["completed_on_time"] is True
        ev = task["evidence"][0]
        r = emp.get(f"/api/tasks/{tid}/evidence/{ev['id']}")
        assert r.status_code == 200 and r.content == PNG
        assert "attachment" in r.headers["content-disposition"]
        # Employee cannot reach HR endpoints.
        assert emp.get("/api/employees").status_code == 403
        assert emp.get("/api/payroll/summary").status_code == 403

    # HR sees everything.
    assert hr.get("/api/attendance/day").json()["counts"]["checked_in"] == 1
    assert hr.get(f"/api/payroll/employee/{emp_id}").status_code == 200
    summ = hr.get("/api/payroll/summary").json()
    assert len(summ["rows"]) == 1
    tasks = hr.get("/api/tasks").json()
    assert tasks["summary"]["completed"] == 1
    r = hr.post(f"/api/tasks/{tasks['items'][0]['id']}/comment", json={"comment": "Great work"})
    assert r.status_code == 200
    # Salary structure edit.
    comps = hr.get(f"/api/employees/{emp_id}/salary-structure").json()["components"]
    for c in comps:
        c.pop("id")
        c.pop("sort_order")
    comps[0]["value"] = "30000"
    r = hr.put(f"/api/employees/{emp_id}/salary-structure", json={"components": comps})
    assert r.status_code == 200, r.text
    # Reset password and deactivate.
    assert "temporary_password" in hr.post(f"/api/employees/{emp_id}/reset-password").json()["credentials"]
    assert hr.patch(f"/api/employees/{emp_id}", json={"is_active": False}).json()["employee"]["is_active"] is False


def test_lockout():
    limiter.reset()
    with TestClient(app) as c:
        for _ in range(5):
            c.post("/api/auth/login", json={"login_id": "asha@acme-corp.com", "password": "badpass00"})
        r = c.post("/api/auth/login", json={"login_id": "asha@acme-corp.com", "password": "Secret123"})
        assert r.status_code == 423


def _new_employee(hr, code, gross="30000"):
    r = hr.post("/api/employees", json={"full_name": f"Test {code}", "email": f"{code.lower()}@acme-corp.com",
                                        "employee_code": code, "monthly_gross": gross})
    assert r.status_code == 201, r.text
    creds = r.json()["credentials"]
    c = TestClient(app)
    c.__enter__()
    d = c.post("/api/auth/login", json={"login_id": creds["login_id"], "password": creds["temporary_password"]}).json()
    c.headers["X-CSRF-Token"] = d["csrf_token"]
    d = c.post("/api/auth/change-password", json={"current_password": creds["temporary_password"],
                                                  "new_password": "NewPass123"}).json()
    c.headers["X-CSRF-Token"] = d["csrf_token"]
    return c


def test_chatbot_builtin(hr, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    limiter.reset()
    hr.headers["X-CSRF-Token"] = hr.headers["X-CSRF-Token"]
    assert hr.post("/api/chatbot/message", json={"message": "hi"}).status_code == 403  # HR is not served
    emp = _new_employee(hr, "EMP777", "40000")
    assert emp.get("/api/chatbot/status").json()["mode"] == "builtin"
    ask = lambda q: emp.post("/api/chatbot/message", json={"message": q}).json()["reply"]  # noqa: E731
    assert "not checked in" in ask("Did I check in today?")
    emp.post("/api/attendance/check-in", json={"lat": 28.614, "lng": 77.21})
    assert "checked in at" in ask("did i check in today")
    assert "attendance" in ask("my attendance this month").lower()
    assert "Net pay" in ask("what is my salary?")
    assert "HRA" in ask("how much hra do I get") or "House Rent" in ask("how much hra do I get")
    assert "don't have any tasks" in ask("show my pending tasks")
    assert "EMP777" in ask("show my profile details")
    # Asking about someone else never returns their data: answers come only from the caller's records.
    assert "Ravi" not in ask("what is Ravi Kumar's salary?")
    # Without a CSRF token the write is refused.
    tok = emp.headers.pop("X-CSRF-Token")
    assert emp.post("/api/chatbot/message", json={"message": "hi"}).status_code == 403
    emp.headers["X-CSRF-Token"] = tok


def test_chatbot_ai_mode_uses_only_own_data(hr, monkeypatch):
    from app.services import chatbot as cb

    captured = {}

    class Block:
        type = "text"
        text = "You were present **1** day this month."

    class Resp:
        stop_reason = "end_turn"
        content = [Block()]

    class FakeMessages:
        def create(self, **kw):
            captured.update(kw)
            return Resp()

    class FakeClient:
        messages = FakeMessages()
        beta = type("B", (), {"messages": FakeMessages()})()

    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setattr(cb, "_client", FakeClient())
    limiter.reset()
    emp = _new_employee(hr, "EMP888", "25000")
    assert emp.get("/api/chatbot/status").json()["mode"] == "ai"
    r = emp.post("/api/chatbot/message", json={"message": "How many days was I present?",
                                               "history": [{"role": "assistant", "content": "Hi!"},
                                                           {"role": "user", "content": "hello"},
                                                           {"role": "assistant", "content": "Hello!"}]})
    body = r.json()
    assert body["mode"] == "ai" and "present" in body["reply"]
    assert captured["model"] == "claude-opus-5-5"
    assert captured["fallbacks"] == "default"
    assert captured["messages"][0]["role"] == "user" and captured["messages"][-1]["content"].startswith("How many")
    system = captured["system"]
    assert "EMP888" in system and "EMP001" not in system and "EMP777" not in system

    # Refusal or API failure falls back to the built-in assistant.
    Resp.stop_reason = "refusal"
    r = emp.post("/api/chatbot/message", json={"message": "my attendance this month"}).json()
    assert r["mode"] == "builtin"
