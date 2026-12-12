# PulseHR: HR management system, phase one

A secure web app for HR teams and employees, built with a **Python (FastAPI) backend**, a **TiDB (MySQL-compatible) database** and an animated, responsive front end that also works on phones. It is ready to host on **Render**.

## What phase one does

| Area | HR | Employee |
|---|---|---|
| Accounts | Creates the company's HR account, adds more HR users, creates employees and gets a **login ID + temporary password** to hand over, resets passwords, deactivates people | Signs in with the ID/password from HR and must set their own password at first login |
| Attendance | Live board of who checked in, late arrivals, check-in/out location and the **location trail** during office hours, monthly calendar per employee | **Check in / check out with GPS location**, only during office hours. Sees their own calendar, daily log and attendance rate |
| Salary | Sets each employee's components (Basic, HRA, allowances, PF, professional tax…) as fixed amounts or % of basic. Sees payslips and a monthly payroll summary | Sees their own payslip, calculated from attendance (printable) |
| Tasks | Sees every task, filters overdue/completed, opens evidence files, adds comments | Creates tasks with a deadline and priority, starts them and **marks them complete with evidence files** (PDF, images, Office files, TXT, CSV, ZIP) |
| Chatbot | | A chat assistant (bottom-right bubble) that answers questions about **their own** attendance, late days, absences, salary and pay components, tasks and deadlines, profile and office hours. Works in English and simple Hindi/Hinglish. See [Connect the chatbot](#6-connect-the-chatbot) |
| Settings | Office hours, working days, late grace period, full/half-day hours, office location + radius (optional enforcement), time zone | |

After sign-in, a **cookie consent banner** explains the cookies in use: a secure session cookie (always needed) and an optional preference cookie (dark mode).

## Assumptions in phase one (please confirm or correct)

These were not in the design documents, so they are guesses. Each one is in a single place in the code (`app/services/rules.py` unless noted) and easy to change.

1. **Salary proration:** monthly amount × paid days ÷ working days. Paid days = present days + ½ × half days. Working days = days of the month on the configured working weekdays (default Monday to Saturday). Days before the joining date are excluded.
2. **Day status:** worked ≥ 8 h = present, ≥ 4 h = half day, less = short (unpaid). A past day with no check-out counts as a half day. All of these hours can be changed in Settings.
3. **Default salary split** (only a starting point when HR types a monthly gross): Basic 50% of gross, HRA 40% of basic, conveyance ₹1,600, special allowance = the rest, PF 12% of basic, professional tax ₹200 (not prorated). Currency shown is INR.
4. **Holidays and leave** are not modelled yet, so they count as absent days. Planned for phase two (leave management is in the SRS).
5. **Location tracking:** location is captured at check-in, check-out and every 15 minutes (configurable) **while the employee is checked in, during office hours, and the PulseHR page is open** on their phone. Browsers cannot track in the background; true background tracking needs the native mobile app (phase two). Apart from the check-in and check-out points themselves, no location is collected outside office hours.
6. **Check-in window:** opens 60 minutes before office start and closes at office end; late after start + 15 minutes grace.
7. **HR signup:** the first HR account can be created freely; after that, new HR accounts need the `HR_SIGNUP_CODE` (or an existing HR adds them from **HR team**).
8. **"Cookies on landing page after logging in"** is read as a cookie consent banner on the first page after sign-in, plus a secure session cookie.
9. **Evidence files** are stored inside the database (Render's free disk is wiped on every deploy), max 4 MB each, up to 3 per task.

## Security built in

- Passwords hashed with **bcrypt** (cost 12). Password rules: 8 to 64 characters with a letter and a number.
- **Server-side sessions** with a random token in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie; only a SHA-256 hash of the token is stored. 12 h absolute and 2 h idle expiry. Sessions are revoked on password change, reset and deactivation.
- **CSRF protection:** a per-session token required in the `X-CSRF-Token` header on every change, plus an Origin check.
- **Rate limiting and lockout:** login is limited per IP and per login ID; 5 wrong passwords lock the account for 15 minutes. Login errors don't reveal whether an account exists.
- **Role checks on every endpoint** (HR versus employee). Employees can only read their own data.
- **Strict security headers:** Content-Security-Policy (no inline scripts, no third-party scripts), HSTS, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy and Permissions-Policy.
- **Upload checks:** extension allow-list, magic-byte check, size limit, safe file names, served as downloads in a sandbox.
- Chatbot answers are built only from the signed-in employee's own records, with per-user message limits.
- Input validation with Pydantic, parameterised SQL through SQLAlchemy, TLS to TiDB, no stack traces sent to browsers, and API docs switched off in production.

---

## 1. Run it on your computer (optional)

Needs Python 3.12 or newer.

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate     macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env            # APP_ENV=development uses a local SQLite file
uvicorn app.main:app --reload
```

Open http://localhost:8000, click **Create HR account**, then add an employee. Run the tests with `pytest`.

> Location needs HTTPS or `localhost`. To test check-in from your phone, use the Render URL.

## 2. Upload the code to GitHub

**Option A, in the browser (no tools needed)**
1. Unzip `pulsehr-phase1.zip`.
2. On GitHub, click **New repository**, name it (for example `pulsehr`), choose **Private** and create it.
3. Click **uploading an existing file**, drag in **everything inside** the `hrms-phase1` folder (including the hidden `.gitignore` and `.python-version`; on macOS press Cmd+Shift+. to show hidden files), then click **Commit changes**.

**Option B, with git**
```bash
cd hrms-phase1
git init && git add . && git commit -m "PulseHR phase one"
git branch -M main
git remote add origin https://github.com/<your-account>/pulsehr.git
git push -u origin main
```

Never commit a `.env` file. `.gitignore` already excludes it.

## 3. Create the TiDB database

1. Sign up at https://tidbcloud.com and create a **Starter** (free) cluster. Pick a region close to your Render region (for example AWS Mumbai/Singapore for India).
2. In the cluster, click **Connect**. Choose **Public** connection and generate a password. Note the **host**, **port (4000)**, **user** (looks like `xxxxxxxx.root`) and **password**.
3. Open **SQL Editor** and run:
   ```sql
   CREATE DATABASE hrms;
   ```
4. TLS is required and handled by the app: it uses the system CA bundle on Render automatically. If you ever need a specific CA file, set `TIDB_CA_PATH`.

The app creates its tables itself on the first start.

## 4. Deploy on Render

**Option A, Blueprint (uses `render.yaml`)**
1. In Render, click **New → Blueprint** and connect your GitHub repository.
2. Fill in `TIDB_HOST`, `TIDB_USER` and `TIDB_PASSWORD` when asked. `HR_SIGNUP_CODE` is generated for you; you can see it under the service's **Environment** tab.
3. Click **Apply**. The first deploy takes a few minutes.

**Option B, manual web service**
1. **New → Web Service**, connect the repository.
2. Runtime **Python 3**. Build command: `pip install -r requirements.txt`
3. Start command:
   `uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers --forwarded-allow-ips "*"`
4. Health check path: `/healthz`
5. Environment variables:

| Key | Value |
|---|---|
| `PYTHON_VERSION` | `3.13.4` |
| `APP_ENV` | `production` |
| `TIDB_HOST` | from TiDB |
| `TIDB_PORT` | `4000` |
| `TIDB_USER` | from TiDB |
| `TIDB_PASSWORD` | from TiDB |
| `TIDB_DB_NAME` | `hrms` |
| `HR_SIGNUP_CODE` | a long secret you choose |

Then open `https://<your-service>.onrender.com`.

> On Render's free plan the service sleeps after about 15 minutes without traffic, so the first request after that takes up to a minute. Use a paid instance for daily office use.

**Keep one instance.** The rate limiter lives in memory. If you scale to more than one instance, move it to Redis first.

## 5. First steps after deploying

1. Open the site, click **Create HR account** and create the company with your email.
2. In **Settings**, check the time zone, office hours and working days. Optionally click **Use my current location** at the office and set a radius.
3. In **Employees**, add each employee (enter a monthly gross to pre-fill the salary structure). Copy the login ID and temporary password and hand them over privately.
4. Employees open the site on their phone, sign in, set their own password, allow location, and tap **Check in**. On a phone they can use **Add to Home Screen** to get an app icon.

## 6. Connect the chatbot

The assistant has two modes. Employees see it as the round chat button at the bottom right.

| Mode | When | Cost | What it understands |
|---|---|---|---|
| **Built-in** (default) | Always available, no setup | Free | Common questions: "did I check in today", "my attendance last month", "which days was I absent", "when was I late", "my salary", "how much HRA", "how is salary calculated", "pending/overdue tasks", "my profile", "office hours" |
| **AI** (optional) | When `ANTHROPIC_API_KEY` is set | Pay per use on your Claude API account | Any free-form question, follow-ups, Hindi/Hinglish, using the same data |

**Privacy, in both modes:** the server builds the answer from the signed-in employee's own records only (profile, office rules, one month of attendance, that month's payslip and their tasks). Other employees' data is never loaded, so it can't be revealed, whatever is asked. HR accounts don't get the bot. Chats are not stored. In AI mode, that one employee's snapshot and the question are sent to Anthropic's API to write the answer.

### Turn on AI mode

1. Create an account at https://platform.claude.com (the Claude Console, separate from claude.ai), add billing, then go to **Settings → API keys → Create key** and copy it.
2. In Render, open your service, then **Environment → Add environment variable**:
   - `ANTHROPIC_API_KEY` = the key (keep it secret; never put it in GitHub)
   - optional `CHATBOT_MODEL` = `claude-opus-5-5` (default). You can pick a cheaper model here, for example `claude-haiku-5-5`.
3. Click **Save, rebuild and deploy**. When it's live, open the chat as an employee: the header shows **Online · AI**.
4. To switch the AI off again without removing the key, set `CHATBOT_MODE=builtin`.

Safety nets already built in: each employee can send at most 20 messages a minute and 200 AI messages a day (after that the built-in assistant answers). If the API key is wrong, the service is down, or the model declines a question, the built-in assistant answers instead and the reason is written to Render's logs. For `claude-opus-5-5`, the request also enables the API's server-side fallback, so a declined answer is retried on a fallback model in the same call.

For local testing, put `ANTHROPIC_API_KEY=...` in your `.env` file.

### Connect another app (for example the future mobile app)

The chatbot is a normal JSON API on the same server, protected like the rest of the app:

```
POST /api/auth/login          {"login_id": "emp001", "password": "..."}
  → sets the hrms_session cookie, returns {"csrf_token": "..."}
GET  /api/chatbot/status      → {"mode": "builtin" | "ai", "greeting": "...", "suggestions": [...]}
POST /api/chatbot/message     header X-CSRF-Token: <csrf_token>
  body {"message": "How many days was I late this month?",
        "history": [{"role": "user", "content": "..."}, {"role": "assistant", "content": "..."}]}
  → {"reply": "...", "suggestions": [...], "mode": "ai" | "builtin"}
```

`history` is optional (last 10 turns are used). The reply may contain `**bold**` and lines starting with `- ` for lists.

To change what the bot knows or says, edit `app/services/chatbot.py`: `build_snapshot()` is the data it can use, `builtin_reply()` holds the built-in answers, and `SYSTEM_PROMPT` sets the AI's tone and rules.

## Project layout

```
app/
  main.py            app setup, security headers, error handling
  config.py          environment settings
  db.py, models.py   database connection and tables
  security.py        passwords, sessions, CSRF, rate limiting
  schemas.py         input validation
  services/rules.py  office hours, attendance status, salary formula  ← business rules
  services/chatbot.py  employee assistant (built-in answers + optional Claude AI)
  routers/           auth, employees, attendance, payroll, tasks, settings, chatbot
static/              front end (index.html, css/app.css, js/app.js)
tests/test_flow.py   end-to-end API test
render.yaml          Render blueprint
```

## Ideas for phase two

Leave management and holidays (from the SRS), native Android/iOS app with background location during office hours, HR attendance corrections, locked monthly payroll with PDF payslips, reports and exports, email notifications, database migrations (Alembic), and 2-factor sign-in for HR.
