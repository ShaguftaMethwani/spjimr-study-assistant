/**
 * ClassScheduler.gs
 * Fetches, merges, and formats today's classes from Primary + PGPM2027 Div-A calendars,
 * extracts Zoom/Meet URLs, and manages the two-stage T - 30m reminder gate.
 */

/**
 * Fetches today's (or a given date's) merged class schedule across all configured calendars.
 *
 * @param {Date=} referenceDate Defaults to now.
 * @returns {Array<Object>} Chronologically sorted list of merged class objects.
 */
function getMergedClassesForDate(referenceDate) {
  const bounds = getDayBoundsInTz(referenceDate);
  const rawEvents = [];

  CONFIG.CALENDARS.forEach(function (calCfg) {
    let calendar = null;
    try {
      calendar = calCfg.id === 'primary'
        ? CalendarApp.getDefaultCalendar()
        : CalendarApp.getCalendarById(calCfg.id);
    } catch (err) {
      Logger.log('Error opening calendar "' + calCfg.label + '": ' + err.message);
      return;
    }

    if (!calendar) {
      Logger.log('Warning: Calendar not found or inaccessible: ' + calCfg.label + ' (' + calCfg.id + ')');
      return;
    }

    let events = [];
    try {
      events = calendar.getEvents(bounds.start, bounds.end);
    } catch (err) {
      Logger.log('Error reading events from "' + calCfg.label + '": ' + err.message);
      return;
    }

    events.forEach(function (ev) {
      if (shouldExcludeCalendarEvent_(ev) || !isCalendarEventAllowedForSharing_(calCfg.id, ev)) {
        return;
      }

      const startTime = ev.getStartTime();
      const endTime = ev.getEndTime();
      // Ensure event overlaps today's bounds (and skip events that ended before start of day)
      if (endTime.getTime() <= bounds.start.getTime() || startTime.getTime() >= bounds.end.getTime()) {
        return;
      }

      const title = String(ev.getTitle() || '').trim();
      const location = String(ev.getLocation() || '').trim();
      const description = String(ev.getDescription() || '').trim();
      const urls = extractUrlsFromEvent_(location, description);

      rawEvents.push({
        id: ev.getId ? ev.getId() : '',
        title: title,
        start: startTime,
        end: endTime,
        startMs: startTime.getTime(),
        endMs: endTime.getTime(),
        location: location,
        description: description,
        urls: urls,
        joinUrl: pickPrimaryJoinUrl_(urls),
        calendarId: calCfg.id,
        calendarLabel: calCfg.label,
        calendarPriority: calCfg.priority || 0
      });
    });
  });

  return mergeDuplicateClassEvents_(rawEvents);
}

/**
 * Checks whether a CalendarEvent should be excluded (all-day, declined, holiday, or excluded regex).
 *
 * @param {GoogleAppsScript.Calendar.CalendarEvent} ev
 * @returns {boolean}
 */
function shouldExcludeCalendarEvent_(ev) {
  if (ev.isAllDayEvent && ev.isAllDayEvent()) {
    return true;
  }

  if (ev.getMyStatus) {
    const status = ev.getMyStatus();
    if (status === CalendarApp.GuestStatus.NO) {
      return true;
    }
  }

  const title = String(ev.getTitle() || '').trim();
  if (!title) {
    return true;
  }

  const location = String(ev.getLocation ? ev.getLocation() : '').trim();
  const description = String(ev.getDescription ? ev.getDescription() : '').trim();
  if (containsIgnoredKeyword_(title, location, description)) {
    return true;
  }

  const lowerTitle = title.toLowerCase();
  const excludedSubstrings = CONFIG.CLASS_REMINDER.EXCLUDE_TITLE_SUBSTRINGS || [];
  for (let i = 0; i < excludedSubstrings.length; i++) {
    if (lowerTitle.indexOf(excludedSubstrings[i].toLowerCase()) !== -1) {
      return true;
    }
  }

  const excludedRegexes = CONFIG.CLASS_REMINDER.EXCLUDE_REGEX_PATTERNS || [];
  for (let j = 0; j < excludedRegexes.length; j++) {
    const re = new RegExp(excludedRegexes[j], 'i');
    if (re.test(title)) {
      return true;
    }
  }

  return false;
}

/**
 * Extracts and deduplicates URLs from event location and description (including HTML anchors).
 * URLs found in `location` appear first so meeting links in location take precedence.
 *
 * @param {string} location
 * @param {string} description
 * @returns {Array<string>}
 */
function extractUrlsFromEvent_(location, description) {
  const seen = {};
  const result = [];

  function addUrl(raw) {
    if (!raw) return;
    let cleaned = String(raw).trim();
    // Strip trailing punctuation often attached in prose/HTML
    cleaned = cleaned.replace(/[.,;:!?)'"\]]+$/, '');
    if (!/^https?:\/\//i.test(cleaned)) return;
    if (!seen[cleaned]) {
      seen[cleaned] = true;
      result.push(cleaned);
    }
  }

  function scanText(text) {
    if (!text) return;
    // Extract href="..." first in case of HTML descriptions
    const hrefRegex = /href\s*=\s*["']([^"']+)["']/gi;
    let match;
    while ((match = hrefRegex.exec(text)) !== null) {
      addUrl(match[1]);
    }
    // Extract plain-text URLs
    const urlRegex = /https?:\/\/[^\s<>"']+/gi;
    while ((match = urlRegex.exec(text)) !== null) {
      addUrl(match[0]);
    }
  }

  scanText(location);
  scanText(description);
  return result;
}

/**
 * Selects the best meeting/join URL from an array of extracted URLs.
 * Prioritizes Zoom, Google Meet, Microsoft Teams, and Webex URLs.
 *
 * @param {Array<string>} urls
 * @returns {string} Best join URL or '' if none found.
 */
function pickPrimaryJoinUrl_(urls) {
  if (!urls || urls.length === 0) return '';

  const priorityPatterns = [
    /zoom\.us\/[jw]\//i,
    /zoom\.us\//i,
    /meet\.google\.com\//i,
    /teams\.microsoft\.com\//i,
    /webex\.com\//i
  ];

  for (let p = 0; p < priorityPatterns.length; p++) {
    for (let i = 0; i < urls.length; i++) {
      if (priorityPatterns[p].test(urls[i])) {
        return urls[i];
      }
    }
  }

  return urls[0];
}

/**
 * Extracts a normalized meeting ID (if any) from a URL to detect conflicting meetings.
 *
 * @param {string} url
 * @returns {string}
 */
function extractMeetingKey_(url) {
  if (!url) return '';
  const zoomMatch = url.match(/zoom\.us\/[jw]\/(\d+)/i);
  if (zoomMatch) return 'zoom:' + zoomMatch[1];
  const meetMatch = url.match(/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})/i);
  if (meetMatch) return 'meet:' + meetMatch[1].toLowerCase();
  return url.toLowerCase();
}

/**
 * Merges duplicate events appearing across Primary and PGPM2027 Div-A calendars.
 *
 * @param {Array<Object>} rawEvents
 * @returns {Array<Object>} Sorted merged class events.
 */
function mergeDuplicateClassEvents_(rawEvents) {
  const sorted = rawEvents.slice().sort(function (a, b) {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    if (a.endMs !== b.endMs) return a.endMs - b.endMs;
    return (b.calendarPriority || 0) - (a.calendarPriority || 0);
  });

  const merged = [];

  sorted.forEach(function (ev) {
    let targetGroup = null;

    for (let i = 0; i < merged.length; i++) {
      const grp = merged[i];
      if (canMergeClassEvents_(grp, ev)) {
        targetGroup = grp;
        break;
      }
    }

    if (!targetGroup) {
      merged.push({
        title: cleanCourseTitle_(ev.title),
        rawTitles: [ev.title],
        bestTitleScore: scoreCourseTitle_(ev.title, ev.calendarPriority),
        start: ev.start,
        end: ev.end,
        startMs: ev.startMs,
        endMs: ev.endMs,
        urls: ev.urls.slice(),
        joinUrl: ev.joinUrl,
        location: ev.location,
        sourceCalendars: [ev.calendarLabel],
        calendarIds: [ev.calendarId]
      });
    } else {
      // Merge source calendars
      if (targetGroup.sourceCalendars.indexOf(ev.calendarLabel) === -1) {
        targetGroup.sourceCalendars.push(ev.calendarLabel);
      }
      if (targetGroup.calendarIds.indexOf(ev.calendarId) === -1) {
        targetGroup.calendarIds.push(ev.calendarId);
      }
      if (targetGroup.rawTitles.indexOf(ev.title) === -1) {
        targetGroup.rawTitles.push(ev.title);
      }

      // Pick cleaner/higher-priority title
      const candidateScore = scoreCourseTitle_(ev.title, ev.calendarPriority);
      if (candidateScore > targetGroup.bestTitleScore) {
        targetGroup.title = cleanCourseTitle_(ev.title);
        targetGroup.bestTitleScore = candidateScore;
      }

      // Union all URLs
      ev.urls.forEach(function (u) {
        if (targetGroup.urls.indexOf(u) === -1) {
          targetGroup.urls.push(u);
        }
      });
      targetGroup.joinUrl = pickPrimaryJoinUrl_(targetGroup.urls);

      if (!targetGroup.location && ev.location) {
        targetGroup.location = ev.location;
      }
    }
  });

  return merged;
}

/**
 * Determines whether an incoming event belongs in the same merged class slot.
 *
 * @param {Object} group Existing merged group
 * @param {Object} ev Candidate raw event
 * @returns {boolean}
 */
function canMergeClassEvents_(group, ev) {
  const sameWindow = group.startMs === ev.startMs && group.endMs === ev.endMs;
  if (!sameWindow) {
    return false;
  }

  // If both events have meeting URLs with DIFFERENT meeting IDs, keep them separate
  if (group.joinUrl && ev.joinUrl) {
    const k1 = extractMeetingKey_(group.joinUrl);
    const k2 = extractMeetingKey_(ev.joinUrl);
    if (k1 && k2 && k1 !== k2) {
      return false;
    }
    if (k1 && k1 === k2) {
      return true;
    }
  }

  // Cross-calendar events at the exact same start/end time represent the same scheduled slot
  if (group.calendarIds.indexOf(ev.calendarId) === -1) {
    return true;
  }

  // Same-calendar events at the same time merge if any raw title in the group matches
  const evNorm = normalizeTitleForMatch_(ev.title);
  for (let i = 0; i < group.rawTitles.length; i++) {
    if (normalizeTitleForMatch_(group.rawTitles[i]) === evNorm) {
      return true;
    }
  }
  return false;
}

/**
 * Scores a course title for readability so full course names beat short codes.
 *
 * @param {string} title
 * @param {number} calendarPriority
 * @returns {number}
 */
function scoreCourseTitle_(title, calendarPriority) {
  let score = (calendarPriority || 0) * 100;
  const trimmed = String(title || '').trim();

  // Penalize short division codes like "DIV A - BOS - 4"
  if (/^div\s*[a-z]\s*-/i.test(trimmed)) {
    score -= 40;
  }
  // Prefer descriptive multi-word titles
  if (trimmed.length >= 12) {
    score += 20;
  }
  // Slight bonus for longer descriptive titles up to 60 chars
  score += Math.min(trimmed.length, 60) * 0.25;
  return score;
}

/**
 * Cleans extra whitespace from a course title while preserving course/session identifiers.
 *
 * @param {string} title
 * @returns {string}
 */
function cleanCourseTitle_(title) {
  return String(title || '').replace(/\s+/g, ' ').trim();
}

/**
 * Normalizes a title for rough equality comparison.
 *
 * @param {string} title
 * @returns {string}
 */
function normalizeTitleForMatch_(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Morning Planner (runs ~4:30 AM IST):
 * Finds today's earliest class and caches the T - 30m target epoch in PropertiesService.
 *
 * @returns {{ hasClasses: boolean, count: number, targetEpoch: number|null, dateKey: string }}
 */
function planTodayClassReminder() {
  const now = new Date();
  const todayKey = getTodayDateKey(now);
  const props = PropertiesService.getScriptProperties();
  const classes = getMergedClassesForDate(now);

  if (!classes || classes.length === 0) {
    if (CONFIG.CLASS_REMINDER.SKIP_DAYS_WITH_NO_CLASSES) {
      props.deleteProperty(CONFIG.PROP_KEYS.TARGET_CLASS_EMAIL_EPOCH);
      props.deleteProperty(CONFIG.PROP_KEYS.TARGET_CLASS_DATE);
      props.deleteProperty(CONFIG.PROP_KEYS.FIRST_CLASS_JSON);
      deleteOneOffClassTriggers_();
      Logger.log('Morning Planner (' + todayKey + '): No classes today. Cleared reminder state.');
      return { hasClasses: false, count: 0, targetEpoch: null, dateKey: todayKey };
    }
  }

  const firstClass = classes[0];
  const leadMs = (CONFIG.CLASS_REMINDER.LEAD_TIME_MINUTES || 30) * 60 * 1000;
  const targetEpoch = firstClass.startMs - leadMs;

  props.setProperties({
    [CONFIG.PROP_KEYS.TARGET_CLASS_EMAIL_EPOCH]: String(targetEpoch),
    [CONFIG.PROP_KEYS.TARGET_CLASS_DATE]: todayKey,
    [CONFIG.PROP_KEYS.FIRST_CLASS_JSON]: JSON.stringify({
      title: firstClass.title,
      startMs: firstClass.startMs,
      endMs: firstClass.endMs
    })
  });

  Logger.log(
    'Morning Planner (' + todayKey + '): Found ' + classes.length + ' class(es). ' +
    'First class "' + firstClass.title + '" at ' + formatInTz(firstClass.start, 'h:mm a') +
    ' -> target email at ' + formatInTz(new Date(targetEpoch), 'h:mm a z')
  );

  if (CONFIG.CLASS_REMINDER.TRIGGER_MODE === 'ONE_OFF_AT') {
    scheduleOneOffClassTrigger_(targetEpoch);
  }

  return {
    hasClasses: true,
    count: classes.length,
    targetEpoch: targetEpoch,
    dateKey: todayKey
  };
}

/**
 * Weekend Class Reminder (runs Saturday & Sunday ~8:00 AM IST in WEEKEND_FIXED mode).
 * Checks that today is an allowed weekend day, verifies idempotency, fetches today's merged
 * classes, and sends the email if classes exist.
 *
 * @param {boolean=} forceSend Optional override for manual test runs (ignores weekend/idempotency).
 * @returns {{ sent: boolean, reason: string, classCount?: number }}
 */
function executeWeekendClassReminder(forceSend) {
  const now = new Date();
  const todayKey = getTodayDateKey(now);
  const props = PropertiesService.getScriptProperties();

  if (!forceSend) {
    if (!isAllowedClassReminderDay(now)) {
      return { sent: false, reason: 'not_weekend' };
    }
    if (props.getProperty(CONFIG.PROP_KEYS.LAST_CLASS_EMAIL_DATE) === todayKey) {
      return { sent: false, reason: 'already_sent_today' };
    }
  }

  return sendClassScheduleIfEligible_(now, todayKey, props, forceSend, 'sent_weekend_8am');
}

/**
 * 5-Minute Precision Gate (used when TRIGGER_MODE is PRECISION_GATE or ONE_OFF_AT):
 * Exits in <20ms whenever it is not yet within the send window or already sent today.
 * When triggered, re-fetches today's classes (picking up last-minute Zoom links) and sends the email.
 *
 * @param {boolean=} forceSend Optional override for manual test runs (ignores idempotency/window).
 * @returns {{ sent: boolean, reason: string, classCount?: number }}
 */
function executeClassReminderGate(forceSend) {
  const now = new Date();
  const todayKey = getTodayDateKey(now);
  const props = PropertiesService.getScriptProperties();

  if (!forceSend) {
    const lastSentDate = props.getProperty(CONFIG.PROP_KEYS.LAST_CLASS_EMAIL_DATE);
    if (lastSentDate === todayKey) {
      return { sent: false, reason: 'already_sent_today' };
    }

    const targetDate = props.getProperty(CONFIG.PROP_KEYS.TARGET_CLASS_DATE);
    const targetEpochStr = props.getProperty(CONFIG.PROP_KEYS.TARGET_CLASS_EMAIL_EPOCH);
    if (targetDate !== todayKey || !targetEpochStr) {
      return { sent: false, reason: 'no_target_for_today' };
    }

    const targetEpoch = Number(targetEpochStr);
    if (!targetEpoch || now.getTime() < targetEpoch) {
      return { sent: false, reason: 'before_target_window' };
    }
  }

  return sendClassScheduleIfEligible_(now, todayKey, props, forceSend, 'sent_in_window');
}

/**
 * Shared lock-protected sender for both WEEKEND_FIXED and PRECISION_GATE modes.
 *
 * @param {Date} now
 * @param {string} todayKey
 * @param {GoogleAppsScript.Properties.Properties} props
 * @param {boolean=} forceSend
 * @param {string=} sentReason
 * @returns {{ sent: boolean, reason: string, classCount?: number }}
 */
function sendClassScheduleIfEligible_(now, todayKey, props, forceSend, sentReason) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return { sent: false, reason: 'lock_unavailable' };
  }

  try {
    if (!forceSend && props.getProperty(CONFIG.PROP_KEYS.LAST_CLASS_EMAIL_DATE) === todayKey) {
      return { sent: false, reason: 'already_sent_today_locked' };
    }

    // Re-fetch today's classes right before sending to pick up any last-minute Zoom URLs
    const classes = getMergedClassesForDate(now);
    if (!classes || classes.length === 0) {
      if (!forceSend) {
        props.deleteProperty(CONFIG.PROP_KEYS.TARGET_CLASS_EMAIL_EPOCH);
        props.deleteProperty(CONFIG.PROP_KEYS.TARGET_CLASS_DATE);
      }
      return { sent: false, reason: 'no_classes_today', classCount: 0 };
    }

    // If all classes today have already ended (e.g. setup run late in evening), skip auto-send
    const lastClassEndMs = classes[classes.length - 1].endMs;
    if (!forceSend && now.getTime() > lastClassEndMs) {
      props.setProperty(CONFIG.PROP_KEYS.LAST_CLASS_EMAIL_DATE, todayKey);
      return { sent: false, reason: 'all_classes_already_ended', classCount: classes.length };
    }

    const emailPayload = buildDailyClassEmail(classes, now);
    const delivery = sendAssistantEmail_(emailPayload, 'CLASS');

    if (!forceSend) {
      props.setProperty(CONFIG.PROP_KEYS.LAST_CLASS_EMAIL_DATE, todayKey);
    }

    Logger.log('Sent class reminder to ' + delivery.to + (delivery.bcc ? ' (bcc: ' + delivery.bcc + ')' : '') + ' (' + classes.length + ' classes).');
    return { sent: true, reason: forceSend ? 'forced' : (sentReason || 'sent'), classCount: classes.length };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Schedules a one-off .at() trigger for ONE_OFF_AT fallback mode.
 *
 * @param {number} targetEpoch
 */
function scheduleOneOffClassTrigger_(targetEpoch) {
  deleteOneOffClassTriggers_();
  const nowMs = Date.now();
  if (targetEpoch <= nowMs) {
    // Target time already passed (e.g., planner ran late); execute immediately
    executeClassReminderGate(false);
    return;
  }

  ScriptApp.newTrigger('checkClassReminderTick')
    .timeBased()
    .at(new Date(targetEpoch))
    .create();
}

/**
 * Deletes any previously created one-off triggers for checkClassReminderTick.
 */
function deleteOneOffClassTriggers_() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (t) {
    if (t.getHandlerFunction() === 'checkClassReminderTick' &&
        t.getEventType() === ScriptApp.EventType.CLOCK) {
      // Only remove one-off triggers if switching or refreshing; in ONE_OFF_AT mode all
      // checkClassReminderTick triggers are one-off.
      if (CONFIG.CLASS_REMINDER.TRIGGER_MODE === 'ONE_OFF_AT') {
        ScriptApp.deleteTrigger(t);
      }
    }
  });
}
