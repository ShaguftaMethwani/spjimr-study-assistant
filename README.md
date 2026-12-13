# SPJIMR Study Assistant (Google Apps Script)

A **$0-cost, serverless** Google Apps Script project designed to run inside `your.email@spjimr.org` that:
1. Sends an email **every Saturday & Sunday at ~8:00 AM IST** with all of that day's classes and their Zoom/Meet URLs (merging `PGPM2027 Div-A` and official classes on your primary calendar; skips days with no classes).
2. Sends an email **every 5 days (~8:00 AM IST)** summarizing upcoming assignment deadlines, feedback/exam windows, and faculty-announced deliverables from Gmail.
3. Includes the exact next scheduled send date/time on every class reminder and deadline digest, with privacy safeguards enabled for batch-wide BCC delivery.

## Project Status
- [x] Live Gmail & Calendar format analysis completed
- [x] Architecture & design documented in [`DESIGN.md`](./DESIGN.md)
- [x] Implement `.gs` source files and `appsscript.json`
- [x] Deploy to `script.google.com` and verify test emails

## Sample Email Outputs

### 1. Weekend Class & Zoom Link Reminder (Sat & Sun @ 8:00 AM IST)
![Weekend Class Reminder Preview](./docs/class-reminder-preview.png)

### 2. 5-Day Assignment & Deadline Digest
![5-Day Deadlines Digest Preview](./docs/deadlines-digest-preview.png)

## Project Files
- [`appsscript.json`](./appsscript.json) — Apps Script manifest (`Asia/Kolkata` timezone, minimal OAuth scopes).
- [`Config.gs`](./Config.gs) — User settings: destination `RECIPIENT_EMAIL`, calendar IDs, 30-min lead time, 5-day interval, exclusion keywords, optional `GEMINI_API_KEY` property name.
- [`ClassScheduler.gs`](./ClassScheduler.gs) — Fetches & merges Primary + `PGPM2027 Div-A` events, extracts Zoom/Meet URLs, and manages the two-stage `T - 30m` Precision Gate.
- [`AssignmentAnalyzer.gs`](./AssignmentAnalyzer.gs) — Scans Gmail (`newer_than:35d`) + Calendar (`+45d`), parses Wisenet reminders & faculty deadline emails, cross-references Wisenet/Turnitin receipts, and supports optional cached Gemini parsing.
- [`EmailTemplates.gs`](./EmailTemplates.gs) — Mobile-friendly HTML and plain-text templates for both emails.
- [`Main.gs`](./Main.gs) — Trigger setup (`setupTriggers`), scheduled entry points, and safe test helpers (`testRunAll`, `testDryRunPreview`, `testSendClassReminder`, `testSendAssignmentDigest`).

---

## Deployment & Setup Guide (`script.google.com`)

### 1. Create the Apps Script Project
1. Sign in to Chrome with your Google account (e.g. **`your.email@spjimr.org`**).
2. Open [script.google.com](https://script.google.com) and click **New project**.
3. Rename the project to **SPJIMR Study Assistant**.

### 2. Enable & Paste `appsscript.json`
1. Click **Project Settings** (gear icon) on the left sidebar.
2. Check **"Show 'appsscript.json' manifest file in editor"**.
3. Return to **Editor**, open `appsscript.json`, and replace its contents with [`appsscript.json`](./appsscript.json).

### 3. Add the `.gs` Source Files
Create (or rename `Code.gs` to) the following script files in the Apps Script editor and paste each file's contents:
1. `Config.gs`
2. `ClassScheduler.gs`
3. `AssignmentAnalyzer.gs`
4. `EmailTemplates.gs`
5. `Main.gs`

### 4. Configure Settings & Recipients in `Config.gs`
Open `Config.gs` and fill in your environment-specific values:
- `RECIPIENT_EMAIL` / `BCC_EMAILS` (leave `RECIPIENT_EMAIL` blank to default to the active Google account)
- `CALENDARS[1].id` (your shared division Google Calendar ID)
- `PRIVACY.SHARED_EVENT_CREATORS` (your institution's official scheduling sender addresses)
- `ASSIGNMENT_DIGEST.WISENET_SENDER` (your LMS notification sender address)
```javascript
RECIPIENT_EMAIL: 'your.email@spjimr.org',
BCC_EMAILS: ['classmate1@spjimr.org', 'classmate2@spjimr.org'],
```

### 5. Enable AI-First Faculty Email Analysis (Free Gemini API Key)
When `GEMINI_API_KEY` is set, the assistant uses **`gemini-2.5-flash`** (batched and cached per email ID) to analyze all non-noise `@spjimr.org` faculty/admin emails — catching unstructured deadlines, deadline extensions, cancellations, and non-graded practice notices (with automatic fallback to regex if unset or rate-limited):

1. Open [Google AI Studio](https://aistudio.google.com/) and sign in with a Google account (note: if your `@spjimr.org` Workspace account restricts AI Studio, you can generate the key under a personal `@gmail.com` account — the key works identically from Apps Script).
2. Click **Get API key → Create API key** in a **new project** (do **not** attach Cloud Billing / a credit card so it stays strictly on the unbilled Free tier).
3. Copy the generated key (`AIza...`).
4. In `script.google.com`, click the **gear icon (Project Settings)** on the left sidebar → scroll to **Script Properties** → click **Add script property**:
   - **Property:** `GEMINI_API_KEY`
   - **Value:** `<paste your AIza... key>`
5. Click **Save script properties**.

### 6. Authorize, Test, and Enable Triggers
1. Click **`Main.gs`** in the **Files** sidebar (the Run dropdown only shows functions from the open file).
2. Select **`testDryRunPreview`** in the toolbar dropdown and click **Run**.
3. Complete the Google OAuth consent prompt when asked (if Google shows an *"App isn't verified"* warning for your personal script, click **Advanced → Go to SPJIMR Study Assistant (unsafe)**).
4. Inspect the **Execution Log** to verify today's merged classes and AI-analyzed assignments.
5. *(Optional)* Run **`testSendClassReminder`** and **`testSendAssignmentDigest`** to check how the emails look in your inbox.
6. Select **`setupTriggers`** and click **Run** once to install the Saturday/Sunday 8 AM class triggers and the daily 8 AM 5-day digest check.
   - Verify under **Triggers** (clock icon) that **`checkWeekendClassReminder`** (2 weekend triggers) and **`checkAssignmentDigest`** are active.

## Useful Maintenance Functions
- `testRunAll()` — Safe diagnostic run (respects idempotency locks; will not double-send).
- `testDryRunPreview()` — Prints both email previews to Logs without sending anything.
- `testSendClassReminder()` / `testSendAssignmentDigest()` — Force-sends a test email immediately.
- `resetIdempotencyState()` — Clears stored daily/5-day send locks if you want scheduled triggers to re-send.
- `clearGeminiCache()` — Clears cached AI parses so faculty emails are re-analyzed on the next run.
- `removeAllTriggers()` — Pauses all automated triggers.
