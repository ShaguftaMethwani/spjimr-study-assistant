# SPJIMR Study Assistant (Google Apps Script) — Design Document

## 1. Goal & Scope
A **$0-cost, 24/7 serverless tool** running inside `your.email@spjimr.org` via **Google Apps Script** (`script.google.com`) that automates two academic workflows:

1. **Daily Class & URL Reminder (~30 minutes before today's first class):**
   - Reads today's events from both your **primary calendar** and the **`PGPM2027 Div-A`** shared calendar.
   - Finds your earliest class of the day and sends an email **~30 minutes before that first class starts** listing all classes scheduled for today, their timings, and clickable Zoom/Meet URLs.
   - Skips days with no classes.

2. **5-Day Assignment & Deadline Digest (every 5 days):**
   - Scans recent **Gmail** messages (`Wisenet`, `Turnitin`, and `@spjimr.org` faculty/admin emails) and upcoming **Google Calendar** events.
   - Identifies upcoming assignment deadlines, feedback/exam windows, and faculty-announced deliverables.
   - Cross-references **Wisenet submission confirmations** and **Turnitin Digital Receipts** to mark already-submitted items as `Submitted` and highlight still-pending deadlines.
   - Filters out non-submission notices (e.g., *"should NOT be submitted"*, newsletters, security alerts).
   - Sends a structured summary email every **5 days** (sorted by urgency).

---

## 2. Observed Data Sources & Formats (Verified Live)

### A. Google Calendars
| Calendar | Calendar ID | Role Observed |
| :--- | :--- | :--- |
| Primary | `your.email@spjimr.org` | Full course titles (e.g., `Accounting for Business Decision Making - 5 - A - Pre Foundation...`), creator `scheduling@spjimr.org`, peer study invites |
| Division Calendar | `YOUR_DIVISION_CALENDAR_ID@group.calendar.google.com` (`Division Calendar`) | Short class codes (`DIV A - BOS - 4`), creator `academics@spjimr.org`, often holds the Zoom URL in `location` |

**Important Calendar nuances discovered:**
- Zoom links (`https://spjimr.zoom.us/j/...`) are stored in the event's **`location`** field (not `hangoutLink`).
- The same class can appear on **both** calendars at the exact same `start`/`end` time—sometimes with the Zoom URL only on one of them, or added closer to the session date.
- **Merge strategy:** Query both calendars, exclude all-day events (e.g., `Holidays in India`) and declined events (`NO`), group events with identical start/end timestamps (or matching course/session), keep the cleanest course title, and take the union of any URLs found in `location`, `description`, or `hangoutLink`.

### B. Gmail Patterns
1. **Wisenet Automated Reminders (`from:lms-admin@spjimr.org`, subject `[Reminder] ...`):**
   - Structured body fields:
     - `When: Monday, 14 December 2026 4:59 AM - IST`
     - `Course: <Course Name>`
     - `Activity: Assignment: <Name>` or `Feedback: <Name>`
     - `Description: Individual Assignment / Group Assignment`
2. **Submission Confirmations (for automatic status cross-checking):**
   - **Wisenet:** `Subject: You have submitted your assignment submission for <Activity>`
   - **Turnitin:** `Subject: This is your Turnitin Digital Receipt` (`to the assignment <ACTIVITY> ... on <DATE>`)
3. **Faculty / Admin Emails (`from:*@spjimr.org`, excluding digests/news):**
   - Example: `Assignment 1 Deliverables - PGPM B23 (2027): AfBD` from `faculty@spjimr.org` containing inline deadlines (`deadline: Tuesday 12th January 2027 @ 11.55 pm`).
   - Example non-submission email: `PGPM B23 - Practice Exercise` containing `"should NOT be submitted"`.

---

## 3. System Architecture

```mermaid
flowchart TD
    W1["Saturday & Sunday Trigger (~8:00 AM IST)"] --> C["ClassScheduler: Read Primary (official creators) + PGPM2027 Div-A"]
    C -->|Classes today| SendClass["Send Weekend Class Email (with Next Reminder Date) -> Mark Sent Today"]
    C -->|No classes| S1["Skip"]

    T3["Daily Digest Check (8:00 AM IST)"] --> DayCheck{"Days Since Last Assignment Email >= 5?"}
    DayCheck -->|No| Exit2["Exit"]
    DayCheck -->|Yes| Analyze["AssignmentAnalyzer: Scan Gmail + Calendar + Receipts"]
    Analyze --> Structured["1. Deterministic: Wisenet Reminders, Receipts & Calendar"]
    Analyze --> FacultyCheck{"GEMINI_API_KEY Set?"}
    FacultyCheck -->|Yes| GeminiBatch["2. AI-First (Batched & Cached): Gemini 2.5 Flash analyzes all non-noise @spjimr.org emails (with regex fallback on 429/error)"]
    FacultyCheck -->|No| Regex["2. Built-in SPJIMR Faculty Regex Parser"]
    Structured --> Merge["Merge, Apply Deadline Updates/Cancellations & Match Receipts"]
    GeminiBatch --> Merge
    Regex --> Merge
    Merge --> SendAssign["Send 5-Day Assignment Digest -> Update Last Sent Date"]
```

### Why the Two-Stage Trigger Design?
Google Apps Script time-based triggers have two platform constraints:
1. **Variable daily schedule:** Your first class time changes by day (e.g., `12:00 PM` on Sunday vs. weekday/other slots), so a static daily trigger can't target `T - 30 min`.
2. **Trigger timing variance:** Apps Script's `.at(date)` and `.atHour(h)` triggers have a **±15 minute** execution window.
   - **Chosen solution (Precision Gate):** At ~4:30 AM IST, a lightweight planner finds today's first class and saves `TARGET_CLASS_EMAIL_EPOCH` (`firstClassStart - 30 min`) in `PropertiesService`. A tiny `everyMinutes(5)` ticker checks that single cached timestamp and exits in ~10–30 ms whenever it isn't within the 30-minute window (consuming ~5–10 seconds/day out of the 90-minute/day free quota). When the window arrives, it **re-fetches** today's calendar (picking up any last-minute Zoom links) and sends the email within **0–5 minutes** of exact `T - 30 min`.
   - *(Configurable fallback in `Config.gs`: you can switch to one-off `.at()` triggers if you prefer zero polling and don't mind ±15 min variance.)*

---

## 4. Planned File Structure

| File | Responsibility |
| :--- | :--- |
| `appsscript.json` | Apps Script manifest (`timeZone: "Asia/Kolkata"`, Gmail/Calendar OAuth scopes) |
| `Config.gs` | User settings: recipient email, secondary calendar ID, 5-day interval, lead time (`30` min), exclusion keywords, Gemini model & batch settings |
| `ClassScheduler.gs` | Fetches & merges `primary` + `PGPM2027 Div-A` events, extracts Zoom/Meet URLs, formats today's class schedule, manages `T - 30m` trigger state |
| `AssignmentAnalyzer.gs` | Searches Gmail (`newer_than:35d`) + Calendar (`+45d`), parses Wisenet reminders & Turnitin/Wisenet receipts deterministically, and runs batched cached Gemini AI analysis (with regex fallback) across `@spjimr.org` faculty/admin emails |
| `EmailTemplates.gs` | Clean, mobile-friendly HTML + plain-text formatters for both emails (status badges: `Pending`, `Due Soon`, `Submitted`, `Feedback`) |
| `Main.gs` | Entry points (`setupTriggers`, `runMorningPlanner`, `checkClassReminderTick`, `checkAssignmentDigest`, `testRunAll`), idempotency locks, and quota-safe error logging |
| `README.md` | Step-by-step deployment & authorization guide for `script.google.com` |

---

## 5. Email Output Formats

### 1. Daily Class Email (30 min before first class)
- **Subject:** `📚 Today's Classes (3) — First class at 12:00 PM IST`
- **Body:**
  - Highlighted box for **Next Up / First Class** (`Basics of Statistics - 4`, starts in 30 mins, prominent **Join Zoom** link)
  - Full table/list of all classes today with Start–End time, Course Title, Source Calendar tag, and Join URL (or *"Link not posted yet"* if missing)

### 2. 5-Day Assignment & Deadline Digest
- **Subject:** `📝 SPJIMR Deadlines Digest — X Pending, Y Upcoming`
- **Sections:**
  1. **Urgent / Due Within 5 Days (Pending)** — Course, Assignment/Feedback title, exact due date/time, source (`Wisenet` / `Prof. Email`), and direct link if available
  2. **Upcoming Later (5–45 Days)** — e.g., `AfBD Group Assignment 1 (40% weight) — Tue, 12 Jan 2027 @ 11:55 PM`
  3. **Recently Submitted ✅** — Matched against Turnitin/Wisenet receipts (so you can verify nothing is accidentally missed)

---

## 6. Privacy & Shared Broadcast Safeguards (`PRIVACY.BROADCAST_MODE`)
When sending to the Div-A cohort (`BCC_EMAILS` non-empty or `PRIVACY.BROADCAST_MODE: true`), the following safeguards prevent personal data from leaking:
- **Personal submission receipts hidden:** Turnitin/Wisenet submission receipts are not scanned, the `Recently Submitted` section is omitted, and every upcoming deliverable remains visible to all classmates.
- **Primary calendar allowlist:** Events on `primary` are included **only** when created by an official scheduling account (`scheduling@spjimr.org`, `academics@spjimr.org`); personal meetings, peer invites, and personal reminders are excluded.
- **1:1 & peer email filtering:** Faculty/admin emails addressed solely to the script owner (`To:`/`CC:` has only `your.email@spjimr.org`), peer student emails (`pgpm2027.*`), and sensitive personal subjects (grades, fees, attendance, leave, medical, etc.) are filtered out before regex or AI analysis.
- **No private Gmail links:** Personal `https://mail.google.com/mail/u/0/#inbox/...` URLs are stripped in broadcast mode.

---

## 7. Cost, Quotas & Reliability Guardrails
- **Cost:** **$0/month** (uses only native Google Apps Script `GmailApp`, `CalendarApp`, `PropertiesService`, `ScriptApp`, and `Utilities`).
- **Quota usage vs. free limits:**
  - Emails sent: **0–2/day** (limit: 100/day consumer, up to 1,500/day Workspace).
  - Trigger runtime: **< 30 seconds/day** total (limit: 90 minutes/day).
- **Idempotency (`PropertiesService` + `LockService`):**
  - Stores `LAST_CLASS_EMAIL_DATE` (`YYYY-MM-DD`) and `LAST_ASSIGNMENT_EMAIL_DATE` (`YYYY-MM-DD`) so duplicate triggers or manual tests never spam duplicate emails (unless calling `testSend...` explicitly).
- **Safe failure handling:** If a parsing rule throws on an unusual email, it logs the message ID and continues processing remaining emails rather than aborting the whole digest.
