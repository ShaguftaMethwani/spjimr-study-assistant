/**
 * Config.gs
 * Central configuration for SPJIMR Study Assistant.
 *
 * All user-facing settings live here. Secrets (such as an optional GEMINI_API_KEY)
 * must be stored in Project Settings -> Script Properties, never hardcoded here.
 */

const CONFIG = {
  // Default destination To: email address(es) for reminders and digests.
  // Leave blank ('') to fall back to the active Google account running the script.
  RECIPIENT_EMAIL: '', // e.g. 'your.email@spjimr.org'

  // Fallback BCC recipient(s) if a workflow does not specify its own BCC_EMAILS.
  BCC_EMAILS: [],

  // Personal recipient used ONLY by testDryRunPreview() (no BCC, no idempotency updates).
  // Leave blank ('') to fall back to RECIPIENT_EMAIL or the active Google account.
  DRY_RUN_RECIPIENT_EMAIL: '', // e.g. 'your.email@spjimr.org'

  // Display name shown as the sender in Gmail
  EMAIL_SENDER_NAME: 'SPJIMR Study Assistant',

  // Public GitHub repository URL shown in email footers (leave '' to omit)
  GITHUB_REPO_URL: 'https://github.com/ShaguftaMethwani/spjimr-study-assistant',

  // Project timezone (must match appsscript.json)
  TIMEZONE: 'Asia/Kolkata',

  // Global content-ignore keywords across ALL analyzers (ClassScheduler, Gmail, Calendar, AI).
  // Any class, calendar event, Wisenet reminder, or email containing any of these words is ignored.
  IGNORE_CONTENT_KEYWORDS: [
    'dummy'
  ],

  // Google Calendars to query and merge for classes & deadlines
  CALENDARS: [
    {
      id: 'primary',
      label: 'Primary',
      priority: 2 // Higher priority title preferred when merging duplicate events
    },
    {
      id: 'YOUR_DIVISION_CALENDAR_ID@group.calendar.google.com',
      label: 'Division Calendar',
      priority: 1
    }
  ],

  // Weekend / Daily Class & URL Reminder settings
  CLASS_REMINDER: {
    // Per-workflow recipient overrides (RECIPIENT_EMAIL blank = uses CONFIG.RECIPIENT_EMAIL)
    RECIPIENT_EMAIL: '',
    BCC_EMAILS: '', // e.g. 'your-division-list@spjimr.org' (or '' for personal-only)

    // 'WEEKEND_FIXED'  = Saturday & Sunday mornings at WEEKEND_SEND_HOUR_IST (8:00 AM IST, zero weekday/polling runs)
    // 'PRECISION_GATE' = Daily planner + 5-min ticker (~30 min before first class)
    // 'ONE_OFF_AT'     = Daily planner + one-off .at() trigger (~30 min before first class)
    TRIGGER_MODE: 'WEEKEND_FIXED',
    WEEKEND_SEND_HOUR_IST: 8,       // 8:00 AM IST on Saturday & Sunday
    ALLOWED_WEEKDAYS_EEE: ['Sat', 'Sun'],
    LEAD_TIME_MINUTES: 30,          // Used in PRECISION_GATE / ONE_OFF_AT modes
    MORNING_PLANNER_HOUR: 4,        // Used in PRECISION_GATE / ONE_OFF_AT modes
    MORNING_PLANNER_MINUTE: 30,     // Used in PRECISION_GATE / ONE_OFF_AT modes
    SKIP_DAYS_WITH_NO_CLASSES: true,
    // Event titles (case-insensitive exact or substring) to exclude from class lists
    EXCLUDE_TITLE_SUBSTRINGS: [
      'holidays in india',
      'public holiday',
      'observance'
    ],
    // Optional extra patterns to exclude non-class calendar entries if desired
    EXCLUDE_REGEX_PATTERNS: []
  },

  // Privacy & Shared Broadcast safeguards (auto-enabled whenever BCC_EMAILS is non-empty,
  // or forced via BROADCAST_MODE: true)
  PRIVACY: {
    BROADCAST_MODE: true,              // Keep emails safe for all 48 Div-A recipients
    HIDE_PERSONAL_SUBMISSIONS: true,   // Hide personal Turnitin/Wisenet receipts & keep all items Pending/Upcoming
    STRIP_PERSONAL_GMAIL_LINKS: true,  // Never embed personal mail.google.com/... links
    FILTER_PERSONAL_EMAILS: true,      // Exclude 1:1 personal & peer student emails
    // On Primary calendar, only allow events created by official academic/scheduling accounts:
    SHARED_EVENT_CREATORS: [
      'scheduling@spjimr.org',
      'academics@spjimr.org'
    ],
    // Sender address regexes excluded from faculty/admin scan (e.g. peer student emails)
    EXCLUDE_SENDER_PATTERNS: [
      '^pgpm\\d{4}\\.'
    ],
    // Sensitive/personal subject phrases excluded in broadcast mode
    PERSONAL_SUBJECT_SUBSTRINGS: [
      'grade sheet',
      'your grade',
      'your marks',
      'attendance shortage',
      'fee payment',
      'tuition fee',
      'hostel',
      'medical leave',
      'leave request',
      'disciplinary',
      'scholarship',
      're-exam',
      'makeup exam',
      'make-up exam',
      'plagiarism'
    ]
  },

  // 7-Day Assignment & Deadline Digest settings
  ASSIGNMENT_DIGEST: {
    // Per-workflow recipient overrides (RECIPIENT_EMAIL blank = uses CONFIG.RECIPIENT_EMAIL)
    RECIPIENT_EMAIL: '',
    BCC_EMAILS: '', // e.g. 'your-batch-list@spjimr.org' (or '' for personal-only)

    INTERVAL_DAYS: 7,               // Send digest once every 7 days
    CHECK_HOUR_IST: 8,              // 8:00 AM IST daily check
    GMAIL_LOOKBACK_DAYS: 35,        // Search Gmail over the past 35 days
    CALENDAR_LOOKAHEAD_DAYS: 45,    // Scan ahead window (for future deliverables)
    URGENT_WINDOW_DAYS: 7,          // Items due within 7 days highlighted as Urgent
    MAX_GMAIL_THREADS: 120,         // Safety cap per query to stay well under GAS quotas
    // Keep false so Google Calendar classes/inductions (handled by ClassScheduler)
    // do not pollute the Deadlines Digest:
    SCAN_CALENDAR_FOR_DEADLINES: false,

    WISENET_SENDER: 'lms-admin@spjimr.org',
    FACULTY_DOMAIN: 'spjimr.org',
    // Explicit subject prefix allowing the script owner to add verbal/offline announcements
    // by emailing themselves (e.g. Subject: "[DIGEST] Micro Quiz 2"). Leave '' to disable.
    MANUAL_SELF_NOTE_PREFIX: '[DIGEST]',
    NON_SUBMISSION_PHRASES: [
      'should not be submitted',
      'should not be uploaded',
      'do not submit',
      'not to be submitted',
      'no submission required',
      'need not be submitted'
    ],
    NOISE_SUBJECT_SUBSTRINGS: [
      'security alert',
      'critical security alert',
      'sign-in attempt',
      'new sign-in',
      'verification code',
      'password reset',
      'unsubscribe',
      'newsletter',
      'weekly digest',
      'daily digest',
      'calendar notification',
      'accepted:',
      'declined:',
      'tentative:'
    ],
    // Calendar event keywords (used only if SCAN_CALENDAR_FOR_DEADLINES is true)
    CALENDAR_DEADLINE_KEYWORDS: [
      'assignment',
      'deadline',
      'submission',
      'deliverable',
      'quiz',
      'exam',
      'mid-term',
      'midterm',
      'end-term',
      'endterm',
      'viva',
      'project due',
      'feedback',
      'due'
    ],
    // Live session/class indicators excluded even if SCAN_CALENDAR_FOR_DEADLINES is true
    CALENDAR_NON_DEADLINE_SUBSTRINGS: [
      'induction',
      'orientation',
      'pre foundation',
      'workshop',
      'debrief',
      'div a -'
    ]
  },

  // Gemini Free Tier AI-first analyzer for @spjimr.org faculty/admin emails
  // (automatically falls back to regex parsing if GEMINI_API_KEY is unset or rate-limited)
  GEMINI: {
    API_KEY_PROPERTY: 'GEMINI_API_KEY',
    MODEL: 'gemini-2.5-flash',
    FALLBACK_MODEL: 'gemini-2.5-flash-lite',
    RETRY_DELAY_MS: 1200,
    USE_AI_FIRST_FOR_FACULTY: true,
    BATCH_SIZE: 5,                  // Emails analyzed per Gemini request
    MAX_BATCHES_PER_RUN: 6,         // Up to 30 uncached emails per run (6 API calls)
    MAX_BODY_CHARS_PER_EMAIL: 1800, // Keep prompts fast and compact
    CACHE_PREFIX: 'GM_AI_V2_',      // Per-message cache key prefix
    MAX_CACHED_EMAILS: 150          // Prune oldest cache entries above this count
  },

  // ScriptProperties keys for idempotency & state
  PROP_KEYS: {
    TARGET_CLASS_EMAIL_EPOCH: 'TARGET_CLASS_EMAIL_EPOCH',
    TARGET_CLASS_DATE: 'TARGET_CLASS_DATE',
    FIRST_CLASS_JSON: 'FIRST_CLASS_JSON',
    LAST_CLASS_EMAIL_DATE: 'LAST_CLASS_EMAIL_DATE',
    LAST_ASSIGNMENT_EMAIL_DATE: 'LAST_ASSIGNMENT_EMAIL_DATE'
  }
};

/**
 * Normalizes a string, comma-separated string, or array of email addresses.
 *
 * @param {string|Array<string>} raw
 * @returns {Array<string>}
 */
function normalizeEmailList_(raw) {
  let list = [];
  if (Array.isArray(raw)) {
    list = raw.map(function (e) { return String(e || '').trim(); });
  } else if (typeof raw === 'string') {
    list = raw.split(',').map(function (e) { return e.trim(); });
  }
  return list.filter(function (e) { return e.length > 0 && e.indexOf('@') !== -1; });
}

/**
 * Returns the workflow sub-config ('CLASS' -> CONFIG.CLASS_REMINDER, 'ASSIGNMENT' -> CONFIG.ASSIGNMENT_DIGEST).
 *
 * @param {string=} workflow
 * @returns {Object|null}
 */
function getWorkflowConfig_(workflow) {
  if (workflow === 'CLASS') return CONFIG.CLASS_REMINDER;
  if (workflow === 'ASSIGNMENT') return CONFIG.ASSIGNMENT_DIGEST;
  return null;
}

/**
 * Resolves the configured primary To: destination email address(es) for a workflow
 * into a comma-separated string suitable for GmailApp.sendEmail().
 * Falls back to CONFIG.RECIPIENT_EMAIL, then Session.getActiveUser().getEmail().
 *
 * @param {string=} workflow Optional 'CLASS' | 'ASSIGNMENT'
 * @returns {string} Validated recipient email string.
 */
function getRecipientEmails(workflow) {
  const wfCfg = getWorkflowConfig_(workflow);
  let list = wfCfg && wfCfg.RECIPIENT_EMAIL ? normalizeEmailList_(wfCfg.RECIPIENT_EMAIL) : [];

  if (list.length === 0) {
    list = normalizeEmailList_(CONFIG.RECIPIENT_EMAIL);
  }

  if (list.length === 0) {
    const active = Session.getActiveUser().getEmail();
    if (!active) {
      throw new Error('No RECIPIENT_EMAIL configured and Session.getActiveUser().getEmail() is empty.');
    }
    return active;
  }

  return list.join(', ');
}

/**
 * Resolves optional BCC recipient email address(es) for a workflow into a comma-separated string (or '').
 * Uses the workflow's BCC_EMAILS if explicitly defined, otherwise falls back to CONFIG.BCC_EMAILS.
 *
 * @param {string=} workflow Optional 'CLASS' | 'ASSIGNMENT'
 * @returns {string}
 */
function getBccEmails(workflow) {
  const wfCfg = getWorkflowConfig_(workflow);
  const raw = (wfCfg && wfCfg.BCC_EMAILS !== undefined && wfCfg.BCC_EMAILS !== null)
    ? wfCfg.BCC_EMAILS
    : CONFIG.BCC_EMAILS;
  return normalizeEmailList_(raw).join(', ');
}

/**
 * Checks whether any provided text contains a word from CONFIG.IGNORE_CONTENT_KEYWORDS
 * (case-insensitive, matching standalone words or alphanumeric tokens like dummy, dummy1, dummy_test).
 *
 * @param {...string} texts
 * @returns {boolean}
 */
function containsIgnoredKeyword_() {
  const keywords = CONFIG.IGNORE_CONTENT_KEYWORDS || [];
  if (keywords.length === 0) return false;

  const combined = Array.prototype.slice.call(arguments)
    .map(function (t) { return String(t || ''); })
    .join('\n');

  if (!combined) return false;

  for (let i = 0; i < keywords.length; i++) {
    const kw = String(keywords[i] || '').trim();
    if (!kw) continue;
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('(?:^|[^a-z])' + escaped + '(?:[^a-z]|$)', 'i');
    if (re.test(combined)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when running in shared/broadcast mode (either explicitly via PRIVACY.BROADCAST_MODE
 * or whenever BCC_EMAILS is non-empty).
 *
 * @returns {boolean}
 */
function isBroadcastMode(workflow) {
  return Boolean((CONFIG.PRIVACY && CONFIG.PRIVACY.BROADCAST_MODE) || getBccEmails(workflow).length > 0);
}

/**
 * Checks whether a calendar event from a given calendar config is safe to include.
 * In broadcast mode, Primary calendar events are included ONLY if created by an official
 * academic/scheduling account in CONFIG.PRIVACY.SHARED_EVENT_CREATORS.
 *
 * @param {string} calendarId
 * @param {GoogleAppsScript.Calendar.CalendarEvent} ev
 * @returns {boolean}
 */
function isCalendarEventAllowedForSharing_(calendarId, ev) {
  if (!isBroadcastMode('CLASS') || calendarId !== 'primary') {
    return true;
  }

  const allowedCreators = (CONFIG.PRIVACY && CONFIG.PRIVACY.SHARED_EVENT_CREATORS) || [];
  if (allowedCreators.length === 0) {
    return false;
  }

  const creators = (ev.getCreators ? ev.getCreators() : []) || [];
  for (let i = 0; i < creators.length; i++) {
    const c = String(creators[i] || '').toLowerCase().trim();
    for (let j = 0; j < allowedCreators.length; j++) {
      if (c === allowedCreators[j].toLowerCase()) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Sends a formatted email payload to the workflow's To: and optional BCC: recipients.
 *
 * @param {{ subject: string, plainText: string, htmlBody: string }} emailPayload
 * @param {string=} workflow Optional 'CLASS' | 'ASSIGNMENT'
 * @returns {{ to: string, bcc: string }}
 */
function sendAssistantEmail_(emailPayload, workflow) {
  const to = getRecipientEmails(workflow);
  const bcc = getBccEmails(workflow);
  const options = {
    htmlBody: emailPayload.htmlBody,
    name: CONFIG.EMAIL_SENDER_NAME
  };
  if (bcc) {
    options.bcc = bcc;
  }
  GmailApp.sendEmail(to, emailPayload.subject, emailPayload.plainText, options);
  return { to: to, bcc: bcc };
}

/**
 * Sends a dry-run preview email strictly to CONFIG.DRY_RUN_RECIPIENT_EMAIL (never BCC).
 *
 * @param {{ subject: string, plainText: string, htmlBody: string }} emailPayload
 * @returns {string} The recipient email address sent to.
 */
function sendDryRunEmail_(emailPayload) {
  let list = normalizeEmailList_(CONFIG.DRY_RUN_RECIPIENT_EMAIL);
  if (list.length === 0) {
    list = normalizeEmailList_(CONFIG.RECIPIENT_EMAIL);
  }
  const to = list.length > 0 ? list.join(', ') : Session.getActiveUser().getEmail();
  if (!to) {
    throw new Error('No DRY_RUN_RECIPIENT_EMAIL configured and active user email is empty.');
  }

  GmailApp.sendEmail(to, '[DRY RUN] ' + emailPayload.subject, emailPayload.plainText, {
    htmlBody: emailPayload.htmlBody,
    name: CONFIG.EMAIL_SENDER_NAME
  });
  return to;
}

/**
 * Formats a Date object in the configured timezone using Utilities.formatDate.
 *
 * @param {Date} date
 * @param {string} pattern SimpleDateFormat pattern (e.g. 'yyyy-MM-dd')
 * @returns {string}
 */
function formatInTz(date, pattern) {
  return Utilities.formatDate(date, CONFIG.TIMEZONE, pattern);
}

/**
 * Returns today's date string ('yyyy-MM-dd') in the configured timezone.
 *
 * @param {Date=} referenceDate
 * @returns {string}
 */
function getTodayDateKey(referenceDate) {
  return formatInTz(referenceDate || new Date(), 'yyyy-MM-dd');
}

/**
 * Returns start-of-day (00:00:00.000) and end-of-day (23:59:59.999) Date objects
 * in CONFIG.TIMEZONE for the given reference date (or today).
 *
 * @param {Date=} referenceDate
 * @returns {{ start: Date, end: Date, dateKey: string }}
 */
function getDayBoundsInTz(referenceDate) {
  const ref = referenceDate || new Date();
  const dateKey = getTodayDateKey(ref);
  const offset = formatInTz(ref, 'XXX'); // e.g. '+05:30'
  const start = new Date(dateKey + 'T00:00:00.000' + offset);
  const end = new Date(dateKey + 'T23:59:59.999' + offset);
  return { start: start, end: end, dateKey: dateKey };
}

/**
 * Adds whole calendar days in CONFIG.TIMEZONE safely without DST drift.
 *
 * @param {Date} referenceDate
 * @param {number} days
 * @returns {Date}
 */
function addDaysInTz(referenceDate, days) {
  const ref = referenceDate || new Date();
  const dateKey = getTodayDateKey(ref);
  const offset = formatInTz(ref, 'XXX');
  const noon = new Date(dateKey + 'T12:00:00.000' + offset);
  return new Date(noon.getTime() + (days * 24 * 60 * 60 * 1000));
}

/**
 * Checks whether the given date falls on an allowed class reminder weekday (Sat/Sun in WEEKEND_FIXED mode).
 *
 * @param {Date=} referenceDate
 * @returns {boolean}
 */
function isAllowedClassReminderDay(referenceDate) {
  if (CONFIG.CLASS_REMINDER.TRIGGER_MODE !== 'WEEKEND_FIXED') {
    return true;
  }
  const allowed = CONFIG.CLASS_REMINDER.ALLOWED_WEEKDAYS_EEE || ['Sat', 'Sun'];
  const dayAbbr = formatInTz(referenceDate || new Date(), 'EEE');
  return allowed.indexOf(dayAbbr) !== -1;
}

/**
 * Formats an hour (0-23) as e.g. '8:00 AM IST'.
 *
 * @param {number} hour24
 * @returns {string}
 */
function formatHourIst_(hour24) {
  const h = Number(hour24) || 0;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return h12 + ':00 ' + ampm + ' IST';
}

/**
 * Returns a human-readable line describing when the next Class Reminder will be sent.
 *
 * @param {Date=} referenceDate
 * @returns {string}
 */
function getNextClassReminderText(referenceDate) {
  const ref = referenceDate || new Date();
  if (CONFIG.CLASS_REMINDER.TRIGGER_MODE === 'WEEKEND_FIXED') {
    const allowed = CONFIG.CLASS_REMINDER.ALLOWED_WEEKDAYS_EEE || ['Sat', 'Sun'];
    const sendTime = formatHourIst_(CONFIG.CLASS_REMINDER.WEEKEND_SEND_HOUR_IST);
    for (let offsetDays = 1; offsetDays <= 7; offsetDays++) {
      const candidate = addDaysInTz(ref, offsetDays);
      const abbr = formatInTz(candidate, 'EEE');
      if (allowed.indexOf(abbr) !== -1) {
        return formatInTz(candidate, 'EEE, dd MMM yyyy') + ' around ' + sendTime + ' (if classes are scheduled)';
      }
    }
  }
  return '~' + (CONFIG.CLASS_REMINDER.LEAD_TIME_MINUTES || 30) + ' mins before the next scheduled class day';
}

/**
 * Returns a human-readable line describing when the next Assignment Digest will be sent.
 *
 * @param {Date=} referenceDate
 * @param {Date=} nextScheduledDate
 * @returns {string}
 */
function getNextAssignmentDigestText(referenceDate, nextScheduledDate) {
  const ref = referenceDate || new Date();
  const target = nextScheduledDate || addDaysInTz(ref, CONFIG.ASSIGNMENT_DIGEST.INTERVAL_DAYS || 7);
  const sendTime = formatHourIst_(CONFIG.ASSIGNMENT_DIGEST.CHECK_HOUR_IST);
  return formatInTz(target, 'EEE, dd MMM yyyy') + ' around ' + sendTime;
}
