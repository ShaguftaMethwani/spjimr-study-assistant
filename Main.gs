/**
 * Main.gs
 * Trigger installation, scheduled entry points, manual test helpers,
 * and quota-safe error logging for SPJIMR Study Assistant.
 */

/**
 * Installs (or refreshes) all required time-based triggers in script.google.com.
 * Safe to re-run: removes existing triggers created by this script before creating new ones.
 */
function setupTriggers() {
  removeAllTriggers();

  if (CONFIG.CLASS_REMINDER.TRIGGER_MODE === 'WEEKEND_FIXED') {
    const sendHour = CONFIG.CLASS_REMINDER.WEEKEND_SEND_HOUR_IST;

    // 1. Saturday Class Reminder (~8:00 AM IST +/-15m)
    ScriptApp.newTrigger('checkWeekendClassReminder')
      .timeBased()
      .onWeekDay(ScriptApp.WeekDay.SATURDAY)
      .atHour(sendHour)
      .nearMinute(0)
      .create();

    // 2. Sunday Class Reminder (~8:00 AM IST +/-15m)
    ScriptApp.newTrigger('checkWeekendClassReminder')
      .timeBased()
      .onWeekDay(ScriptApp.WeekDay.SUNDAY)
      .atHour(sendHour)
      .nearMinute(0)
      .create();
  } else {
    // Daily Morning Planner (~4:30 AM IST)
    ScriptApp.newTrigger('runMorningPlanner')
      .timeBased()
      .everyDays(1)
      .atHour(CONFIG.CLASS_REMINDER.MORNING_PLANNER_HOUR)
      .nearMinute(CONFIG.CLASS_REMINDER.MORNING_PLANNER_MINUTE || 30)
      .create();

    // 5-Minute Precision Gate (when TRIGGER_MODE === 'PRECISION_GATE')
    if (CONFIG.CLASS_REMINDER.TRIGGER_MODE === 'PRECISION_GATE') {
      ScriptApp.newTrigger('checkClassReminderTick')
        .timeBased()
        .everyMinutes(5)
        .create();
    }

    // Immediately plan today's classes so reminders work on day 1 without waiting until 4:30 AM
    runMorningPlanner();
  }

  // 3. Daily Assignment Digest Check (~8:00 AM IST +/-15m; sends once every 7 days)
  ScriptApp.newTrigger('checkAssignmentDigest')
    .timeBased()
    .everyDays(1)
    .atHour(CONFIG.ASSIGNMENT_DIGEST.CHECK_HOUR_IST)
    .nearMinute(0)
    .create();

  Logger.log(
    'Triggers installed successfully (mode=' + CONFIG.CLASS_REMINDER.TRIGGER_MODE +
    ', classTo=' + getRecipientEmails('CLASS') + (getBccEmails('CLASS') ? ', classBcc=' + getBccEmails('CLASS') : '') +
    ', assignmentTo=' + getRecipientEmails('ASSIGNMENT') + (getBccEmails('ASSIGNMENT') ? ', assignmentBcc=' + getBccEmails('ASSIGNMENT') : '') + ').'
  );
}

/**
 * Removes all triggers attached to this Apps Script project.
 */
function removeAllTriggers() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (trigger) {
    ScriptApp.deleteTrigger(trigger);
  });
  Logger.log('Removed ' + triggers.length + ' existing trigger(s).');
}

/**
 * Scheduled entry point: Weekend Class Reminder (Saturday & Sunday ~8:00 AM IST).
 */
function checkWeekendClassReminder() {
  try {
    return executeWeekendClassReminder(false);
  } catch (err) {
    Logger.log('ERROR in checkWeekendClassReminder: ' + (err.stack || err.message));
    return { sent: false, reason: 'error: ' + err.message };
  }
}

/**
 * Scheduled entry point: Daily Morning Planner (~4:30 AM IST, used in PRECISION_GATE/ONE_OFF_AT modes).
 */
function runMorningPlanner() {
  try {
    return planTodayClassReminder();
  } catch (err) {
    Logger.log('ERROR in runMorningPlanner: ' + (err.stack || err.message));
    return { error: err.message };
  }
}

/**
 * Scheduled entry point: 5-Minute Precision Gate (or one-off .at() target).
 * Exits in ~10-30ms whenever outside the target send window.
 */
function checkClassReminderTick() {
  try {
    return executeClassReminderGate(false);
  } catch (err) {
    Logger.log('ERROR in checkClassReminderTick: ' + (err.stack || err.message));
    return { sent: false, reason: 'error: ' + err.message };
  }
}

/**
 * Scheduled entry point: Daily Assignment Digest Check (~8:00 AM IST).
 * Sends an email only when >= 7 days have elapsed since the previous digest.
 */
function checkAssignmentDigest() {
  try {
    return executeAssignmentDigestCheck(false);
  } catch (err) {
    Logger.log('ERROR in checkAssignmentDigest: ' + (err.stack || err.message));
    return { sent: false, reason: 'error: ' + err.message };
  }
}

/**
 * Safe end-to-end diagnostic check:
 * - Verifies recipient configuration and calendar/Gmail access
 * - Logs today's merged classes and assignment digest counts
 * - Runs idempotent checks (never spams duplicate emails)
 */
function testRunAll() {
  const now = new Date();
  Logger.log('=== SPJIMR Study Assistant Diagnostic Run (' + formatInTz(now, 'yyyy-MM-dd HH:mm:ss z') + ') ===');
  Logger.log(
    'Class -> To: ' + getRecipientEmails('CLASS') + (getBccEmails('CLASS') ? ' | BCC: ' + getBccEmails('CLASS') : '') +
    ' || Assignment -> To: ' + getRecipientEmails('ASSIGNMENT') + (getBccEmails('ASSIGNMENT') ? ' | BCC: ' + getBccEmails('ASSIGNMENT') : '')
  );

  const classes = getMergedClassesForDate(now);
  Logger.log('Today\'s merged classes (' + classes.length + '):');
  classes.forEach(function (c, i) {
    Logger.log(
      '  ' + (i + 1) + '. ' + formatInTz(c.start, 'h:mm a') + '-' + formatInTz(c.end, 'h:mm a') +
      ' | ' + c.title + ' | Calendars: ' + c.sourceCalendars.join(', ') +
      ' | URL: ' + (c.joinUrl || '(none)')
    );
  });

  if (CONFIG.CLASS_REMINDER.TRIGGER_MODE === 'WEEKEND_FIXED') {
    const weekendResult = checkWeekendClassReminder();
    Logger.log('Weekend class reminder result: ' + JSON.stringify(weekendResult));
  } else {
    const plan = runMorningPlanner();
    Logger.log('Morning planner result: ' + JSON.stringify(plan));

    const gateResult = checkClassReminderTick();
    Logger.log('Class reminder gate result: ' + JSON.stringify(gateResult));
  }

  const digestData = analyzeAssignmentsAndDeadlines(now);
  Logger.log(
    'Assignment analysis: urgent=' + digestData.urgent.length +
    ', upcoming=' + digestData.upcoming.length +
    ', submitted=' + digestData.submitted.length +
    ', stats=' + JSON.stringify(digestData.stats)
  );

  const digestResult = checkAssignmentDigest();
  Logger.log('Assignment digest check result: ' + JSON.stringify(digestResult));
}

/**
 * Dry-run preview: builds both email payloads, logs previews, and emails them ONLY to
 * CONFIG.DRY_RUN_RECIPIENT_EMAIL (ignoring BCC lists and without touching idempotency state).
 */
function testDryRunPreview() {
  const now = new Date();
  const classes = getMergedClassesForDate(now);
  if (classes.length > 0) {
    const classEmail = buildDailyClassEmail(classes, now);
    const classTo = sendDryRunEmail_(classEmail);
    Logger.log('--- CLASS EMAIL PREVIEW (sent dry-run to ' + classTo + ') ---\nSubject: ' + classEmail.subject + '\n\n' + classEmail.plainText);
  } else {
    Logger.log('--- CLASS EMAIL PREVIEW ---\nNo classes scheduled today (no class email sent).');
  }

  const digestData = analyzeAssignmentsAndDeadlines(now);
  const nextDigestDate = resolveNextAssignmentDigestDate_(now, PropertiesService.getScriptProperties(), true);
  const digestEmail = buildAssignmentDigestEmail(digestData, now, nextDigestDate);
  const digestTo = sendDryRunEmail_(digestEmail);
  Logger.log('--- ASSIGNMENT DIGEST PREVIEW (sent dry-run to ' + digestTo + ') ---\nSubject: ' + digestEmail.subject + '\n\n' + digestEmail.plainText);
}

/**
 * Force-sends today's Class Reminder email immediately (bypasses weekend/window & idempotency lock).
 */
function testSendClassReminder() {
  const result = CONFIG.CLASS_REMINDER.TRIGGER_MODE === 'WEEKEND_FIXED'
    ? executeWeekendClassReminder(true)
    : executeClassReminderGate(true);
  Logger.log('testSendClassReminder result: ' + JSON.stringify(result));
  return result;
}

/**
 * Force-sends the Assignment & Deadline Digest email immediately (bypasses 7-day interval lock).
 */
function testSendAssignmentDigest() {
  const result = executeAssignmentDigestCheck(true);
  Logger.log('testSendAssignmentDigest result: ' + JSON.stringify(result));
  return result;
}

/**
 * Clears stored send-date locks so scheduled triggers can send again today.
 */
function resetIdempotencyState() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(CONFIG.PROP_KEYS.LAST_CLASS_EMAIL_DATE);
  props.deleteProperty(CONFIG.PROP_KEYS.LAST_ASSIGNMENT_EMAIL_DATE);
  props.deleteProperty(CONFIG.PROP_KEYS.TARGET_CLASS_EMAIL_EPOCH);
  props.deleteProperty(CONFIG.PROP_KEYS.TARGET_CLASS_DATE);
  Logger.log('Cleared idempotency and target class state.');
}

/**
 * Clears cached Gemini email analysis results so emails are re-analyzed on the next run.
 */
function clearGeminiCache() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  const prefix = CONFIG.GEMINI.CACHE_PREFIX;
  let removed = 0;
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(prefix) === 0) {
      props.deleteProperty(k);
      removed++;
    }
  });
  Logger.log('Cleared ' + removed + ' cached Gemini email result(s).');
}
