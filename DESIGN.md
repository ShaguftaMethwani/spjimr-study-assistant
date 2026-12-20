# SPJIMR Study Assistant (Google Apps Script) — Design Document

## 1. Goal & Scope
A **$0-cost, 24/7 serverless automation** running inside a Google account (`your.email@spjimr.org`) via **Google Apps Script** (`script.google.com`) that runs two academic notification workflows with per-workflow recipient/BCC routing:

1. **Weekend Class & Zoom Link Reminder (`WEEKEND_FIXED`, Sat & Sun ~8:00 AM IST):**
   - Reads today's events from both the **primary calendar** (filtered by official scheduling creators in broadcast mode) and the **division shared calendar** (`Division Calendar`).
   - Merges duplicate slots, extracts Zoom/Meet URLs, excludes holidays, declined events, and `IGNORE_CONTENT_KEYWORDS` (e.g., `dummy`), and skips days with no classes.
   - Sends a formatted schedule email **every Saturday and Sunday around 8:00 AM IST** (`CLASS_REMINDER.RECIPIENT_EMAIL` / `BCC_EMAILS`, scoped to a single division).
   - *(Optional `TRIGGER_MODE` settings in `Config.gs`: `'PRECISION_GATE'` or `'ONE_OFF_AT'` for daily `T - 30m` reminders if classes ever move to weekdays.)*

2. **7-Day Assignment & Deadline Digest (every 7 days, checked daily ~8:00 AM IST):**
   - Scans recent **Gmail** messages (`newer_than:35d`) for Wisenet `[Reminder]` emails, `@spjimr.org` faculty/admin announcements, and owner-tagged **`[DIGEST]`** self-notes (`MANUAL_SELF_NOTE_PREFIX`) for verbal/offline announcements.
   - Uses **AI-first batched & cached Gemini analysis** (`gemini-2.5-flash` with retry + `gemini-2.5-flash-lite` fallback on `429`/`500`/`502`/`503`/`504`, plus regex fallback) to extract deliverables, `deadline_update` extensions, and `cancelled` notices.
   - Filters out non-submission notices (e.g., *"should NOT be submitted"*), `IGNORE_CONTENT_KEYWORDS` (`dummy`), noise subjects, and personal 1:1 / peer emails.
   - Sends a structured summary email every **7 days** sorted by urgency (`ASSIGNMENT_DIGEST.RECIPIENT_EMAIL` / `BCC_EMAILS`, scoped to the full batch).
   - *(`SCAN_CALENDAR_FOR_DEADLINES: false` and `PRIVACY.HIDE_PERSONAL_SUBMISSIONS: true` by default in broadcast mode so scheduled inductions/classes and personal Turnitin/Wisenet submission receipts do not pollute or leak into batch digests; both can be re-enabled for personal-only deployments.)*

---

## 2. Observed Data Sources & Formats (Verified Live)

### A. Google Calendars
| Calendar | Calendar ID | Role Observed |
| :--- | :--- | :--- |
| Primary | `your.email@spjimr.org` | Full course titles (e.g., `Accounting for Business Decision Making - 5 - A - Pre Foundation...`), creator `scheduling@spjimr.org`, plus personal/peer invites |
| Division Calendar | `YOUR_DIVISION_CALENDAR_ID@group.calendar.google.com` (`Division Calendar`) | Short class codes (`DIV A - BOS - 4`), creator `academics@spjimr.org`, often holds the Zoom URL in `location` |

**Important Calendar nuances discovered:**
- Zoom links (`https://spjimr.zoom.us/j/...`) are stored in the event's **`location`** field (not `hangoutLink`).
- The same class can appear on **both** calendars at the exact same `start`/`end` time—sometimes with the Zoom URL only on one of them, or added closer to the session date.
- **Merge strategy:** Query both calendars, exclude all-day events (e.g., `Holidays in India`), declined events (`NO`), `dummy` content, and non-official `primary` events (in broadcast mode). Group events with identical start/end timestamps (without conflicting meeting IDs), pick the cleanest course title, and take the union of URLs found in `location` and `description`.

### B. Gmail Patterns
1. **Wisenet Automated Reminders (`from:lms-admin@spjimr.org`, subject `[Reminder] ...`):**
   - Structured body fields:
     - `When: Monday, 14 December 2026 4:59 AM - IST`
     - `Course: <Course Name>`
     - `Activity: Assignment: <Name>` / `Feedback: <Name>` / `Quiz: <Name>`
     - `Description: Individual Assignment / Group Assignment`
2. **Submission Confirmations (personal mode only when `HIDE_PERSONAL_SUBMISSIONS: false`):**
   - **Wisenet:** `Subject: You have submitted your assignment submission for <Activity>`
   - **Turnitin:** `Subject: This is your Turnitin Digital Receipt` (`to the assignment <ACTIVITY> ... on <DATE>`)
3. **Faculty / Admin Emails (`from:*@spjimr.org`, excluding digests/news/1:1/peers):**
   - Example: `Assignment 1 Deliverables - PGPM B23 (2027): AfBD` from `faculty@spjimr.org` containing inline deadlines (`deadline: Tuesday 12th January 2027 @ 11.55 pm`).
   - Example non-submission email: `PGPM B23 - Practice Exercise` containing `"should NOT be submitted"`.
4. **Manual Self-Notes (`Subject: [DIGEST] ...`, sent by script owner):**
   - Allows adding verbally announced exams/quizzes (`From:` verified equal to `Session.getActiveUser().getEmail()`), labeled `Class Announcement` in the digest.

---

## 3. System Architecture

```mermaid
flowchart TD
    W1["Saturday & Sunday Trigger (~8:00 AM IST +/-15m)"] --> C["ClassScheduler: Read Primary (official creators) + Division Calendar"]
    C -->|Classes today| SendClass["Send Weekend Class Email -> CLASS_REMINDER Recipients"]
    C -->|No classes| S1["Skip"]

    T3["Daily Digest Check (~8:00 AM IST +/-15m)"] --> DayCheck{"Days Since Last Assignment Email >= 7?"}
    DayCheck -->|No| Exit2["Exit"]
    DayCheck -->|Yes| Analyze["AssignmentAnalyzer: Scan Gmail (35d) + Optional Receipts/Calendar"]
    Analyze --> Structured["1. Deterministic: Wisenet Reminders (+ Optional Receipts)"]
    Analyze --> FacultyCheck{"GEMINI_API_KEY Set?"}
    FacultyCheck -->|Yes| GeminiBatch["2. AI-First (Batched & Cached): gemini-2.5-flash -> retry -> gemini-2.5-flash-lite (regex fallback if all fail)"]
    FacultyCheck -->|No| Regex["2. Built-in SPJIMR Faculty & [DIGEST] Regex Parser"]
    Structured --> Merge["Merge, Apply Deadline Updates/Cancellations & Optional Receipt Match"]
    GeminiBatch --> Merge
    Regex --> Merge
    Merge --> SendAssign["Send 7-Day Assignment Digest -> ASSIGNMENT_DIGEST Recipients"]
```

### Trigger Timing & Precision Notes
- **Default (`WEEKEND_FIXED`):** `setupTriggers()` creates 3 triggers using `.atHour(8).nearMinute(0)` (`checkWeekendClassReminder` on `SATURDAY` and `SUNDAY`, plus `checkAssignmentDigest` daily). In Google Apps Script, `.nearMinute(0)` targets roughly `8:00 AM ± 15 minutes` with zero polling overhead.
- **Optional `PRECISION_GATE` / `ONE_OFF_AT` modes:** Retained in `Config.gs`, `ClassScheduler.gs`, and `Main.gs` for daily `T - 30m` class reminders if classes move to variable weekday slots.

---

## 4. File Structure

| File | Responsibility |
| :--- | :--- |
| `appsscript.json` | Apps Script manifest (`timeZone: "Asia/Kolkata"`, V8 runtime, minimal Gmail/Calendar/Trigger/ExternalRequest OAuth scopes) |
| `Config.gs` | User settings: per-workflow `RECIPIENT_EMAIL` / `BCC_EMAILS`, `DRY_RUN_RECIPIENT_EMAIL`, `GITHUB_REPO_URL`, calendar IDs, `IGNORE_CONTENT_KEYWORDS`, `PRIVACY` safeguards, 7-day interval, `MANUAL_SELF_NOTE_PREFIX`, Gemini model/fallback/batch config |
| `ClassScheduler.gs` | Fetches & merges `primary` + division calendar events, applies creator/keyword filters, extracts Zoom/Meet URLs, runs weekend & precision-gate senders with `LockService` |
| `AssignmentAnalyzer.gs` | Searches Gmail (`newer_than:35d`), parses Wisenet reminders & `[DIGEST]` self-notes, runs batched cached Gemini analysis (with retry + `gemini-2.5-flash-lite` + regex fallback), applies updates/cancellations, filters `dummy`/1:1/peer/non-submission emails |
| `EmailTemplates.gs` | Mobile-friendly HTML + plain-text formatters with ASCII subjects, status badges (`Due Soon`, `Pending`, `Feedback`, `Submitted`), GitHub ❤️ attribution, and `Schedule: Next ...` banner |
| `Main.gs` | Entry points (`setupTriggers`, `removeAllTriggers`, `checkWeekendClassReminder`, `runMorningPlanner`, `checkClassReminderTick`, `checkAssignmentDigest`, `testRunAll`, `testDryRunPreview`, `testSendClassReminder`, `testSendAssignmentDigest`, `resetIdempotencyState`, `clearGeminiCache`) |
| `README.md` | Overview, sample email screenshots, and step-by-step deployment/configuration guide for `script.google.com` |

---

## 5. Email Output Formats

### 1. Weekend Class Email (Sat & Sun ~8:00 AM IST)
- **Subject:** `[SPJIMR] Today's Classes (3) - First class at 12:00 PM IST` *(pure ASCII to prevent MIME encoding issues)*
- **Body:**
  - Highlighted box for **Next Up / First Class** with countdown, start–end time, and **Join Zoom / Meet** button (or *"Link not posted yet"*).
  - Full schedule table of all classes today with Start–End time, Course Title, Source Calendar tags, and Join URL.
  - Bottom banner: **Built with ❤️ • Source on GitHub** + **`Schedule: Next class reminder: ...`**.

### 2. 7-Day Assignment & Deadline Digest
- **Subject:** `[SPJIMR] Deadlines Digest - X Pending, Y Upcoming`
- **Sections:**
  1. **Urgent / Due Within 7 Days (Pending)** — Course, Assignment/Quiz/Exam/Feedback title, exact due date/time, source (`Wisenet` / `Prof. Email` / `Class Announcement`), and link if shared.
  2. **Upcoming Later (7–45 Days)** — e.g., `Assignment 1 (AfBD) — Tue, 12 Jan 2027 @ 11:55 PM IST`
  3. **Recently Submitted** *(included only when `HIDE_PERSONAL_SUBMISSIONS: false` / personal mode)*
  - Bottom banner: **Built with ❤️ • Source on GitHub** + **`Schedule: Next deadlines digest: ...`**.

---

## 6. Privacy & Shared Broadcast Safeguards (`PRIVACY.BROADCAST_MODE`)
When broadcasting to cohorts (`BCC_EMAILS` non-empty or `PRIVACY.BROADCAST_MODE: true`), the following safeguards prevent personal data from leaking:
- **Personal submission receipts hidden:** Turnitin/Wisenet submission receipts are not scanned, the `Recently Submitted` section is omitted, and every upcoming deliverable remains visible to all classmates.
- **Primary calendar allowlist:** Events on `primary` are included **only** when created by an official scheduling account (`scheduling@spjimr.org`, `academics@spjimr.org`); personal meetings, peer invites, and personal reminders are excluded.
- **1:1 & peer email filtering:** Faculty/admin emails addressed solely to the script owner (`To:`/`CC:` has only `your.email@spjimr.org`), peer student emails (`pgpm2027.*`), and sensitive personal subjects (`grade sheet`, `your grade`, `fee payment`, `attendance shortage`, `medical leave`, `re-exam`, `plagiarism`, etc.) are filtered out before regex or AI analysis.
- **Manual `[DIGEST]` spoof guard:** Self-notes bypass the 1:1/peer filter **only** when `From:` matches `Session.getActiveUser().getEmail()` and the subject starts with `[DIGEST]`, masking the source as `Class Announcement`.
- **Global ignored words (`IGNORE_CONTENT_KEYWORDS`):** Any calendar event or email containing `'dummy'` is excluded across all analyzers.
- **No private Gmail links:** Personal `https://mail.google.com/mail/u/0/#inbox/...` URLs are stripped in broadcast mode.
- **Dry-run isolation:** `testDryRunPreview()` sends `[DRY RUN]` previews strictly to `DRY_RUN_RECIPIENT_EMAIL` with no BCC and without modifying idempotency state.

---

## 7. Cost, Quotas & Reliability Guardrails
- **Cost:** **$0/month** (uses only native Google Apps Script services + unbilled Google AI Studio free tier).
- **Quota usage vs. free limits:**
  - Emails sent: **0–2/day** (limit: 100/day consumer, up to 1,500/day Workspace).
  - Trigger runtime: **< 30 seconds/day** total (limit: 90 minutes/day).
  - `ScriptProperties` cache: `GM_AI_V2_*` entries pruned automatically above `MAX_CACHED_EMAILS: 150`.
- **Idempotency (`PropertiesService` + `LockService`):**
  - Stores `LAST_CLASS_EMAIL_DATE` (`YYYY-MM-DD`) and `LAST_ASSIGNMENT_EMAIL_DATE` (`YYYY-MM-DD`) so duplicate triggers or `testRunAll()` never spam duplicate emails (unless calling `testSend...` explicitly).
- **Safe failure handling:** If a parsing rule throws on an unusual email, it logs the message ID and continues processing remaining emails rather than aborting the whole digest; failed Gemini batches are never cached so they retry automatically on the next run.
