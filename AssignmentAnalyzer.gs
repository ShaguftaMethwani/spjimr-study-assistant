/**
 * AssignmentAnalyzer.gs
 * Scans Gmail (Wisenet, Turnitin, @spjimr.org faculty/admin) and Google Calendar (+45d),
 * cross-references submission receipts, filters out non-submission notices,
 * and categorizes deliverables for the 7-day digest.
 */

/**
 * Daily check (runs ~8:00 AM IST) for the 7-day assignment & deadline digest.
 *
 * @param {boolean=} forceSend Optional override for manual test runs.
 * @returns {{ sent: boolean, reason: string, counts?: Object }}
 */
function executeAssignmentDigestCheck(forceSend) {
  const now = new Date();
  const todayKey = getTodayDateKey(now);
  const props = PropertiesService.getScriptProperties();

  if (!forceSend) {
    const lastSentKey = props.getProperty(CONFIG.PROP_KEYS.LAST_ASSIGNMENT_EMAIL_DATE);
    if (lastSentKey) {
      const daysSince = diffCalendarDays_(lastSentKey, todayKey);
      if (daysSince < CONFIG.ASSIGNMENT_DIGEST.INTERVAL_DAYS) {
        return {
          sent: false,
          reason: 'interval_not_elapsed (' + daysSince + '/' + CONFIG.ASSIGNMENT_DIGEST.INTERVAL_DAYS + ' days)'
        };
      }
    }
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return { sent: false, reason: 'lock_unavailable' };
  }

  try {
    if (!forceSend) {
      const lastSentLocked = props.getProperty(CONFIG.PROP_KEYS.LAST_ASSIGNMENT_EMAIL_DATE);
      if (lastSentLocked && diffCalendarDays_(lastSentLocked, todayKey) < CONFIG.ASSIGNMENT_DIGEST.INTERVAL_DAYS) {
        return { sent: false, reason: 'interval_not_elapsed_locked' };
      }
    }

    const digestData = analyzeAssignmentsAndDeadlines(now);
    const nextDigestDate = resolveNextAssignmentDigestDate_(now, props, forceSend);
    const emailPayload = buildAssignmentDigestEmail(digestData, now, nextDigestDate);
    const delivery = sendAssistantEmail_(emailPayload, 'ASSIGNMENT');

    if (!forceSend) {
      props.setProperty(CONFIG.PROP_KEYS.LAST_ASSIGNMENT_EMAIL_DATE, todayKey);
    }

    Logger.log(
      'Sent assignment digest to ' + delivery.to +
      (delivery.bcc ? ' (bcc: ' + delivery.bcc + ')' : '') +
      ' (urgent=' + digestData.urgent.length +
      ', upcoming=' + digestData.upcoming.length +
      ', submitted=' + digestData.submitted.length + ')'
    );

    return {
      sent: true,
      reason: forceSend ? 'forced' : 'interval_elapsed',
      counts: {
        urgent: digestData.urgent.length,
        upcoming: digestData.upcoming.length,
        submitted: digestData.submitted.length
      }
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Computes the next scheduled digest date in IST so the email can state it accurately.
 *
 * @param {Date} now
 * @param {GoogleAppsScript.Properties.Properties=} props
 * @param {boolean=} forceSend
 * @returns {Date}
 */
function resolveNextAssignmentDigestDate_(now, props, forceSend) {
  const interval = CONFIG.ASSIGNMENT_DIGEST.INTERVAL_DAYS || 7;
  if (forceSend && props) {
    const lastSentKey = props.getProperty(CONFIG.PROP_KEYS.LAST_ASSIGNMENT_EMAIL_DATE);
    if (lastSentKey) {
      const offset = formatInTz(now, 'XXX');
      const lastDate = new Date(lastSentKey + 'T12:00:00.000' + offset);
      const scheduled = addDaysInTz(lastDate, interval);
      if (getTodayDateKey(scheduled) > getTodayDateKey(now)) {
        return scheduled;
      }
    }
  }
  return addDaysInTz(now, interval);
}

/**
 * Collects, parses, cross-references, and buckets all deliverables and receipts.
 *
 * @param {Date=} referenceDate
 * @returns {{ urgent: Array<Object>, upcoming: Array<Object>, submitted: Array<Object>, stats: Object }}
 */
function analyzeAssignmentsAndDeadlines(referenceDate) {
  const now = referenceDate || new Date();
  const hideSubmissions = isBroadcastMode('ASSIGNMENT') && CONFIG.PRIVACY.HIDE_PERSONAL_SUBMISSIONS;
  const gmailResult = scanGmailDeliverablesAndReceipts_(now, hideSubmissions);
  const calendarDeliverables = scanCalendarDeadlines_(now);

  const allDeliverables = gmailResult.deliverables.concat(calendarDeliverables);
  const receipts = hideSubmissions ? [] : gmailResult.receipts;

  // Deduplicate deliverables (same course/activity/date)
  const deduped = deduplicateDeliverables_(allDeliverables);

  // Cross-reference against Wisenet & Turnitin submission receipts
  const matchedReceiptIds = {};
  deduped.forEach(function (item) {
    const matchedReceipt = findMatchingReceipt_(item, receipts);
    if (matchedReceipt) {
      item.status = 'Submitted';
      item.receipt = matchedReceipt;
      matchedReceiptIds[matchedReceipt.id] = true;
    } else if (item.type === 'Feedback') {
      item.status = 'Feedback';
    } else {
      item.status = 'Pending';
    }
  });

  const nowMs = now.getTime();
  const urgentCutoffMs = nowMs + (CONFIG.ASSIGNMENT_DIGEST.URGENT_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const lookaheadCutoffMs = nowMs + (CONFIG.ASSIGNMENT_DIGEST.CALENDAR_LOOKAHEAD_DAYS * 24 * 60 * 60 * 1000);
  // Allow a 24h recent-past grace window for urgent items so same-day/just-passed items aren't silently dropped
  const recentPastGraceMs = nowMs - (24 * 60 * 60 * 1000);

  const urgent = [];
  const upcoming = [];
  const submitted = [];

  deduped.forEach(function (item) {
    if (item.status === 'Submitted') {
      submitted.push(item);
      return;
    }

    if (!item.dueDate) {
      // Undated faculty deliverables default to Upcoming / Due Later rather than Urgent
      item.isDueSoon = false;
      upcoming.push(item);
      return;
    }

    const dueMs = item.dueDate.getTime();
    if (dueMs < recentPastGraceMs) {
      // Old past-due item from 35-day Gmail history; skip unless submitted
      return;
    }

    if (dueMs <= urgentCutoffMs) {
      item.status = item.type === 'Feedback' ? 'Feedback' : 'Due Soon';
      item.isDueSoon = true;
      urgent.push(item);
    } else if (dueMs <= lookaheadCutoffMs) {
      upcoming.push(item);
    }
  });

  // Also include recent standalone Wisenet/Turnitin receipts that didn't match a reminder
  receipts.forEach(function (rcpt) {
    if (!matchedReceiptIds[rcpt.id]) {
      submitted.push({
        title: rcpt.activity,
        course: rcpt.course || 'SPJIMR',
        type: 'Assignment',
        description: '',
        dueDate: rcpt.submittedAt || null,
        submittedAt: rcpt.submittedAt || null,
        source: rcpt.source,
        status: 'Submitted',
        receipt: rcpt,
        url: rcpt.url || ''
      });
    }
  });

  // Sort urgent & upcoming ascending by dueDate (undated at end), submitted descending by date
  urgent.sort(compareByDueAsc_);
  upcoming.sort(compareByDueAsc_);
  submitted.sort(compareBySubmittedDesc_);

  return {
    urgent: urgent,
    upcoming: upcoming,
    submitted: submitted,
    stats: {
      broadcastMode: hideSubmissions,
      emailsScanned: gmailResult.messagesProcessed,
      receiptsFound: receipts.length,
      calendarDeadlinesFound: calendarDeliverables.length,
      parseErrors: gmailResult.errors
    }
  };
}

/**
 * Searches Gmail for Wisenet reminders, Turnitin/Wisenet receipts, and faculty emails.
 *
 * @param {Date} now
 * @returns {{ deliverables: Array<Object>, receipts: Array<Object>, messagesProcessed: number, errors: number }}
 */
function scanGmailDeliverablesAndReceipts_(now, hideSubmissions) {
  const lookback = CONFIG.ASSIGNMENT_DIGEST.GMAIL_LOOKBACK_DAYS;
  const maxThreads = CONFIG.ASSIGNMENT_DIGEST.MAX_GMAIL_THREADS;

  const queries = [
    'newer_than:' + lookback + 'd from:' + CONFIG.ASSIGNMENT_DIGEST.WISENET_SENDER,
    'newer_than:' + lookback + 'd from:@' + CONFIG.ASSIGNMENT_DIGEST.FACULTY_DOMAIN + ' -from:' + CONFIG.ASSIGNMENT_DIGEST.WISENET_SENDER
  ];
  const manualPrefix = String(CONFIG.ASSIGNMENT_DIGEST.MANUAL_SELF_NOTE_PREFIX || '').trim();
  if (manualPrefix) {
    queries.push('newer_than:' + lookback + 'd from:me subject:"' + manualPrefix + '"');
  }
  if (!hideSubmissions) {
    queries.splice(1, 0, 'newer_than:' + lookback + 'd ("Turnitin Digital Receipt" OR "You have submitted your assignment submission")');
  }

  const seenMsgIds = {};
  const deliverables = [];
  const receipts = [];
  const facultyCandidates = [];
  let messagesProcessed = 0;
  let errors = 0;

  queries.forEach(function (query) {
    let threads = [];
    try {
      threads = GmailApp.search(query, 0, maxThreads);
    } catch (err) {
      Logger.log('Gmail search failed for query "' + query + '": ' + err.message);
      errors++;
      return;
    }

    threads.forEach(function (thread) {
      const threadId = thread.getId ? thread.getId() : '';
      let messages = [];
      try {
        messages = thread.getMessages();
      } catch (err) {
        Logger.log('Failed reading messages for thread ' + threadId + ': ' + err.message);
        errors++;
        return;
      }

      messages.forEach(function (msg) {
        const msgId = msg.getId();
        if (seenMsgIds[msgId]) return;
        seenMsgIds[msgId] = true;
        messagesProcessed++;

        try {
          const parsed = classifyGmailMessage_(msg, hideSubmissions, threadId);
          if (parsed.deliverable) {
            deliverables.push(parsed.deliverable);
          } else if (parsed.receipt) {
            receipts.push(parsed.receipt);
          } else if (parsed.facultyCandidate) {
            facultyCandidates.push(parsed.facultyCandidate);
          }
        } catch (err) {
          errors++;
          Logger.log('Safe failure parsing message ID ' + msgId + ': ' + err.message);
        }
      });
    });
  });

  // Analyze @spjimr.org faculty/admin emails (AI-first batched when GEMINI_API_KEY is set, else regex)
  const facultyItems = analyzeFacultyEmails_(facultyCandidates, now);
  facultyItems.forEach(function (item) {
    deliverables.push(item);
  });

  return {
    deliverables: deliverables,
    receipts: receipts,
    messagesProcessed: messagesProcessed,
    errors: errors
  };
}

/**
 * Classifies a GmailMessage into a structured receipt, Wisenet reminder, or faculty candidate.
 *
 * @param {GoogleAppsScript.Gmail.GmailMessage} msg
 * @returns {{ deliverable: Object|null, receipt: Object|null, facultyCandidate: Object|null }}
 */
function classifyGmailMessage_(msg, hideSubmissions, threadId) {
  const msgId = msg.getId();
  const subject = String(msg.getSubject() || '').trim();
  const from = String(msg.getFrom() || '').trim();
  const to = String(msg.getTo ? msg.getTo() : '').trim();
  const cc = String(msg.getCc ? msg.getCc() : '').trim();
  const body = String(msg.getPlainBody() || '').trim();
  const sentDate = msg.getDate();
  const lowerSubject = subject.toLowerCase();
  const lowerBody = body.toLowerCase();
  const lowerFrom = from.toLowerCase();
  const stripPersonalLinks = isBroadcastMode('ASSIGNMENT') && CONFIG.PRIVACY.STRIP_PERSONAL_GMAIL_LINKS;
  const gmailUrl = stripPersonalLinks ? '' : ('https://mail.google.com/mail/u/0/#inbox/' + msgId);

  // 0. Global ignored content filter (e.g., "dummy") across all messages
  if (containsIgnoredKeyword_(subject, body, from)) {
    return { deliverable: null, receipt: null, facultyCandidate: null };
  }

  // 1. Submission receipts (skipped entirely in broadcast mode to prevent leaking personal receipts)
  if (lowerSubject.indexOf('you have submitted your assignment submission for') !== -1) {
    if (hideSubmissions) return { deliverable: null, receipt: null, facultyCandidate: null };
    const activity = subject.replace(/^.*you have submitted your assignment submission for\s*/i, '').trim();
    return {
      deliverable: null,
      receipt: {
        id: msgId,
        source: 'Wisenet Receipt',
        activity: activity || subject,
        course: extractFieldFromBody_(body, 'Course') || '',
        submittedAt: sentDate,
        url: gmailUrl
      },
      facultyCandidate: null
    };
  }

  if (lowerSubject.indexOf('turnitin digital receipt') !== -1) {
    if (hideSubmissions) return { deliverable: null, receipt: null, facultyCandidate: null };
    const receiptInfo = parseTurnitinReceiptBody_(body, sentDate);
    return {
      deliverable: null,
      receipt: {
        id: msgId,
        source: 'Turnitin Receipt',
        activity: receiptInfo.activity || subject,
        course: receiptInfo.course || '',
        submittedAt: receiptInfo.submittedAt || sentDate,
        url: gmailUrl
      },
      facultyCandidate: null
    };
  }

  // 2. Filter out obvious noise & explicit non-submission notices
  if (isNoiseOrNonSubmissionEmail_(lowerSubject, lowerBody)) {
    return { deliverable: null, receipt: null, facultyCandidate: null };
  }

  // 3. Wisenet Automated Reminder (from CONFIG.ASSIGNMENT_DIGEST.WISENET_SENDER)
  if (lowerFrom.indexOf(CONFIG.ASSIGNMENT_DIGEST.WISENET_SENDER) !== -1 ||
      lowerSubject.indexOf('[reminder]') === 0) {
    const wisenetItem = parseWisenetReminderEmail_(subject, body, gmailUrl, sentDate);
    if (wisenetItem) {
      wisenetItem.threadId = threadId || '';
      wisenetItem.emailSubject = subject;
      return { deliverable: wisenetItem, receipt: null, facultyCandidate: null };
    }
  }

  // 4. Manual [DIGEST] self-note from the script owner (for verbally announced deadlines/exams)
  if (isManualSelfNoteEmail_(from, subject)) {
    const prefix = String(CONFIG.ASSIGNMENT_DIGEST.MANUAL_SELF_NOTE_PREFIX || '').trim();
    const cleanSubject = subject.slice(prefix.length).replace(/^[\s:\-–]+/, '').trim() || subject;
    return {
      deliverable: null,
      receipt: null,
      facultyCandidate: {
        msgId: msgId,
        threadId: threadId || '',
        subject: cleanSubject,
        from: from,
        body: body,
        sentDate: sentDate,
        gmailUrl: gmailUrl,
        isManualSelfNote: true
      }
    };
  }

  // 5. Faculty / Admin email from *@spjimr.org
  if (lowerFrom.indexOf('@' + CONFIG.ASSIGNMENT_DIGEST.FACULTY_DOMAIN) !== -1) {
    if (lowerSubject.indexOf("today's classes") !== -1 ||
        lowerSubject.indexOf('deadlines digest') !== -1) {
      return { deliverable: null, receipt: null, facultyCandidate: null };
    }

    if (!isBroadcastSafeFacultyEmail_(from, to, cc, lowerSubject)) {
      return { deliverable: null, receipt: null, facultyCandidate: null };
    }

    return {
      deliverable: null,
      receipt: null,
      facultyCandidate: {
        msgId: msgId,
        threadId: threadId || '',
        subject: subject,
        from: from,
        body: body,
        sentDate: sentDate,
        gmailUrl: gmailUrl,
        isManualSelfNote: false
      }
    };
  }

  return { deliverable: null, receipt: null, facultyCandidate: null };
}

/**
 * Allows self-sent emails ONLY from the script owner when the subject starts with MANUAL_SELF_NOTE_PREFIX
 * (e.g. "[DIGEST] Micro Quiz 2"). Prevents peer spoofing while supporting verbal/offline schedule notes.
 *
 * @param {string} from
 * @param {string} subject
 * @returns {boolean}
 */
function isManualSelfNoteEmail_(from, subject) {
  const prefix = String(CONFIG.ASSIGNMENT_DIGEST.MANUAL_SELF_NOTE_PREFIX || '').trim();
  if (!prefix) return false;
  if (String(subject || '').trim().toLowerCase().indexOf(prefix.toLowerCase()) !== 0) {
    return false;
  }
  const ownerEmail = String(Session.getActiveUser().getEmail() || '').toLowerCase().trim();
  const senderEmail = extractEmailAddress_(from);
  return Boolean(ownerEmail && senderEmail && senderEmail === ownerEmail);
}

/**
 * Prevents 1:1 personal emails, peer student DMs, and sensitive personal subjects
 * from leaking into a shared class broadcast.
 *
 * @param {string} from
 * @param {string} to
 * @param {string} cc
 * @param {string} lowerSubject
 * @returns {boolean}
 */
function isBroadcastSafeFacultyEmail_(from, to, cc, lowerSubject) {
  if (!isBroadcastMode('ASSIGNMENT') || !CONFIG.PRIVACY.FILTER_PERSONAL_EMAILS) {
    return true;
  }

  // 1. Exclude peer student emails (e.g., pgpm2027.*@spjimr.org)
  const senderAddr = extractEmailAddress_(from);
  const excludeSenders = (CONFIG.PRIVACY && CONFIG.PRIVACY.EXCLUDE_SENDER_PATTERNS) || [];
  for (let i = 0; i < excludeSenders.length; i++) {
    if (new RegExp(excludeSenders[i], 'i').test(senderAddr)) {
      return false;
    }
  }

  // 2. Exclude personal/sensitive subject keywords
  const personalSubs = (CONFIG.PRIVACY && CONFIG.PRIVACY.PERSONAL_SUBJECT_SUBSTRINGS) || [];
  for (let j = 0; j < personalSubs.length; j++) {
    if (lowerSubject.indexOf(personalSubs[j]) !== -1) {
      return false;
    }
  }

  // 3. Reject 1:1 emails addressed solely to the script owner's personal email
  const ownerEmail = String(Session.getActiveUser().getEmail() || '').toLowerCase().trim();
  const explicitRecipients = extractAllEmailAddresses_(to + ', ' + cc);
  if (ownerEmail && explicitRecipients.length === 1 && explicitRecipients[0] === ownerEmail) {
    return false;
  }

  return true;
}

function extractEmailAddress_(headerVal) {
  const match = String(headerVal || '').match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/);
  return match ? match[0].toLowerCase() : '';
}

function extractAllEmailAddresses_(headerVal) {
  const matches = String(headerVal || '').match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g) || [];
  const seen = {};
  const unique = [];
  matches.forEach(function (m) {
    const lower = m.toLowerCase();
    if (!seen[lower]) {
      seen[lower] = true;
      unique.push(lower);
    }
  });
  return unique;
}

/**
 * Checks whether an email matches noise subjects or explicit non-submission notices.
 *
 * @param {string} lowerSubject
 * @param {string} lowerBody
 * @returns {boolean}
 */
function isNoiseOrNonSubmissionEmail_(lowerSubject, lowerBody) {
  const noiseSubjects = CONFIG.ASSIGNMENT_DIGEST.NOISE_SUBJECT_SUBSTRINGS || [];
  for (let i = 0; i < noiseSubjects.length; i++) {
    if (lowerSubject.indexOf(noiseSubjects[i]) !== -1) {
      return true;
    }
  }

  const nonSubPhrases = CONFIG.ASSIGNMENT_DIGEST.NON_SUBMISSION_PHRASES || [];
  for (let j = 0; j < nonSubPhrases.length; j++) {
    if (lowerBody.indexOf(nonSubPhrases[j]) !== -1 || lowerSubject.indexOf(nonSubPhrases[j]) !== -1) {
      return true;
    }
  }

  return false;
}

/**
 * Parses structured Wisenet reminder emails:
 *   When: Monday, 14 December 2026 4:59 AM - IST
 *   Course: <Course Name>
 *   Activity: Assignment: <Name> | Feedback: <Name>
 *   Description: Individual Assignment / Group Assignment
 *
 * @param {string} subject
 * @param {string} body
 * @param {string} gmailUrl
 * @returns {Object|null}
 */
function parseWisenetReminderEmail_(subject, body, gmailUrl, sentDate) {
  const whenStr = extractFieldFromBody_(body, 'When');
  const courseStr = extractFieldFromBody_(body, 'Course');
  const activityStr = extractFieldFromBody_(body, 'Activity');
  const descStr = extractFieldFromBody_(body, 'Description');

  if (!activityStr && !whenStr) {
    return null;
  }

  let type = 'Assignment';
  let cleanTitle = activityStr || subject.replace(/^\[reminder\]\s*/i, '').trim();

  if (/^feedback\s*:/i.test(cleanTitle)) {
    type = 'Feedback';
    cleanTitle = cleanTitle.replace(/^feedback\s*:\s*/i, '').trim();
  } else if (/^assignment\s*:/i.test(cleanTitle)) {
    type = 'Assignment';
    cleanTitle = cleanTitle.replace(/^assignment\s*:\s*/i, '').trim();
  } else if (/^quiz\s*:/i.test(cleanTitle)) {
    type = 'Quiz';
    cleanTitle = cleanTitle.replace(/^quiz\s*:\s*/i, '').trim();
  }

  const dueDate = whenStr ? parseFlexibleSpjimrDate_(whenStr) : null;
  const wisenetUrl = extractSharedActionUrl_(body, gmailUrl);

  return {
    title: cleanTitle,
    course: courseStr || inferCourseFromSubject_(subject),
    type: type,
    description: descStr || '',
    dueDate: dueDate,
    dueDateRaw: whenStr || '',
    source: 'Wisenet',
    url: wisenetUrl,
    gmailUrl: gmailUrl,
    sentDate: sentDate || null
  };
}

/**
 * Parses Turnitin Digital Receipt bodies:
 *   "to the assignment <ACTIVITY> ... on <DATE>"
 *
 * @param {string} body
 * @param {Date} fallbackDate
 * @returns {{ activity: string, course: string, submittedAt: Date }}
 */
function parseTurnitinReceiptBody_(body, fallbackDate) {
  const flat = body.replace(/\s+/g, ' ');
  let activity = '';
  let course = '';
  let submittedAt = fallbackDate;

  // Match "to the assignment "<Name>" ... on <Date>" or unquoted
  const assignMatch = flat.match(/to the assignment\s+["“]?(.+?)["”]?(?:\s+in the class|\s+on\s+\d{1,2}|\s+at\s+|\.)/i);
  if (assignMatch && assignMatch[1]) {
    activity = assignMatch[1].trim();
  }

  const classMatch = flat.match(/in the class\s+["“]?(.+?)["”]?(?:\s+on\s+|\.)/i);
  if (classMatch && classMatch[1]) {
    course = classMatch[1].trim();
  }

  const onDateMatch = flat.match(/\bon\s+(\d{1,2}[-\s][A-Za-z]{3,9}[-\s]\d{2,4}(?:\s+\d{1,2}[:.]\d{2}(?:\s*[AP]M)?)?)/i);
  if (onDateMatch && onDateMatch[1]) {
    const parsedDate = parseFlexibleSpjimrDate_(onDateMatch[1]);
    if (parsedDate) {
      submittedAt = parsedDate;
    }
  }

  return { activity: activity, course: course, submittedAt: submittedAt };
}

/**
 * Parses faculty/admin deliverable emails using built-in SPJIMR regex patterns.
 * Handles inline deadlines like: "deadline: Tuesday 12th January 2027 @ 11.55 pm"
 *
 * @param {string} subject
 * @param {string} body
 * @param {string} from
 * @param {Date} sentDate
 * @param {string} gmailUrl
 * @returns {Object|null}
 */
function parseFacultyDeadlineEmail_(subject, body, from, sentDate, gmailUrl, isManualSelfNote) {
  const lowerSubject = subject.toLowerCase();
  const lowerBody = body.toLowerCase();

  if (!isManualSelfNote && !looksLikeFacultyDeliverable_(lowerSubject, lowerBody)) {
    return null;
  }

  // Look for explicit deadline / due date cues (scan all matches in case an earlier mention is non-date prose)
  const deadlineRegex = isManualSelfNote
    ? /(?:submission\s+)?(?:deadline|due\s*(?:date|on|by)?|submit\s+(?:on\s+or\s+)?by|last\s+date(?:\s+of\s+submission)?|when|date|on)\s*[:\-–]?\s*([^\n\r;]+)/gi
    : /(?:submission\s+)?(?:deadline|due\s*(?:date|on|by)?|submit\s+(?:on\s+or\s+)?by|last\s+date(?:\s+of\s+submission)?)\s*[:\-–]?\s*([^\n\r;]+)/gi;

  let dueDate = null;
  let dueDateRaw = '';
  let match;

  while ((match = deadlineRegex.exec(body)) !== null) {
    if (match[1]) {
      const candidate = match[1].trim();
      const parsed = parseFlexibleSpjimrDate_(candidate);
      if (parsed) {
        dueDate = parsed;
        dueDateRaw = candidate;
        break;
      }
    }
  }

  // For manual [DIGEST] self-notes, also allow a standalone date line in the body
  if (!dueDate && isManualSelfNote) {
    const lines = body.split(/\r?\n/);
    for (let li = 0; li < lines.length; li++) {
      const lineParsed = parseFlexibleSpjimrDate_(lines[li].trim());
      if (lineParsed) {
        dueDate = lineParsed;
        dueDateRaw = lines[li].trim();
        break;
      }
    }
  }

  // Require a parsed deadline to treat as a concrete deliverable via regex
  if (!dueDate) {
    return null;
  }

  // Extract optional weightage (e.g., "40% weight" or "Weightage: 40%")
  const weightMatch = body.match(/(\d{1,3}\s*%\s*(?:weight(?:age)?|marks|grade)|weight(?:age)?\s*[:\-]?\s*\d{1,3}\s*%)/i);
  const description = weightMatch ? weightMatch[1].replace(/\s+/g, ' ').trim() : '';

  const course = inferCourseFromSubject_(subject) || extractFieldFromBody_(body, 'Course');
  let title = subject.replace(/^(?:re|fw|fwd)\s*:\s*/gi, '').trim();
  let type = 'Assignment';
  if (/\bfeedback\b/i.test(title)) type = 'Feedback';
  else if (/\bquiz\b/i.test(title)) type = 'Quiz';
  else if (/\bexam\b/i.test(title)) type = 'Exam';

  const sharedUrl = extractSharedActionUrl_(body, gmailUrl);

  return {
    title: title,
    course: course || (isManualSelfNote ? 'SPJIMR' : extractSenderName_(from)),
    type: type,
    description: description,
    dueDate: dueDate,
    dueDateRaw: dueDateRaw,
    source: isManualSelfNote ? 'Class Announcement' : ('Prof. Email (' + extractSenderName_(from) + ')'),
    url: sharedUrl,
    gmailUrl: gmailUrl,
    sentDate: sentDate
  };
}

/**
 * Extracts a shared meeting/LMS/form URL from an email body (ignoring institutional footer
 * social links and preferences links), prioritizing Zoom/Meet/Teams then Wisenet/Forms/Drive.
 *
 * @param {string} body
 * @param {string} fallbackUrl
 * @returns {string}
 */
function extractSharedActionUrl_(body, fallbackUrl) {
  const urls = extractUrlsFromEvent_('', body);
  const filtered = urls.filter(function (u) {
    const lower = u.toLowerCase();
    if (/^https?:\/\/(?:www\.)?spjimr\.org\/?$/.test(lower)) return false;
    if (/(?:linkedin|instagram|youtube|facebook|twitter|quora|reddit)\.com\/|^https?:\/\/x\.com\//i.test(lower)) return false;
    if (/unsubscribe|notificationpreferences/i.test(lower)) return false;
    return true;
  });

  if (filtered.length === 0) {
    return fallbackUrl || '';
  }

  const meetingUrl = pickPrimaryJoinUrl_(filtered);
  if (meetingUrl && /(zoom\.us|meet\.google\.com|teams\.microsoft\.com|webex\.com)/i.test(meetingUrl)) {
    return meetingUrl;
  }

  for (let i = 0; i < filtered.length; i++) {
    if (/(wisenet\.spjimr\.org|forms\.gle|docs\.google\.com|drive\.google\.com)/i.test(filtered[i])) {
      return filtered[i];
    }
  }

  return filtered[0];
}

/**
 * Heuristic check for whether a faculty email mentions an assignment/deliverable/deadline.
 *
 * @param {string} lowerSubject
 * @param {string} lowerBody
 * @returns {boolean}
 */
function looksLikeFacultyDeliverable_(lowerSubject, lowerBody) {
  const keywords = [
    'assignment',
    'deliverable',
    'submission',
    'deadline',
    'due date',
    'submit by',
    'quiz',
    'mid-term',
    'end-term',
    'case analysis',
    'project report'
  ];
  for (let i = 0; i < keywords.length; i++) {
    if (lowerSubject.indexOf(keywords[i]) !== -1 || lowerBody.indexOf(keywords[i]) !== -1) {
      return true;
    }
  }
  return false;
}

/**
 * Analyzes @spjimr.org faculty/admin emails.
 * When GEMINI_API_KEY is set and USE_AI_FIRST_FOR_FACULTY is true, runs batched & cached
 * Gemini 2.5 Flash analysis across all non-noise faculty emails, with automatic regex fallback
 * if the API key is unset, rate-limited (HTTP 429), or exceeds batch caps.
 *
 * @param {Array<Object>} candidates
 * @param {Date} now
 * @returns {Array<Object>}
 */
function analyzeFacultyEmails_(candidates, now) {
  if (!candidates || candidates.length === 0) {
    return [];
  }

  const props = PropertiesService.getScriptProperties();
  const apiKey = props.getProperty(CONFIG.GEMINI.API_KEY_PROPERTY);
  const useAi = Boolean(apiKey && CONFIG.GEMINI.USE_AI_FIRST_FOR_FACULTY);

  if (!useAi) {
    const regexResults = [];
    candidates.forEach(function (c) {
      const item = parseFacultyDeadlineEmail_(c.subject, c.body, c.from, c.sentDate, c.gmailUrl, c.isManualSelfNote);
      if (item) {
        item.threadId = c.threadId || '';
        item.emailSubject = c.subject || '';
        regexResults.push(item);
      }
    });
    return regexResults;
  }

  // Prioritize newest emails first if there are more uncached emails than MAX_BATCHES_PER_RUN
  const sorted = candidates.slice().sort(function (a, b) {
    const ta = a.sentDate ? a.sentDate.getTime() : 0;
    const tb = b.sentDate ? b.sentDate.getTime() : 0;
    return tb - ta;
  });

  const results = [];
  const uncached = [];

  const stripPersonalLinks = isBroadcastMode('ASSIGNMENT') && CONFIG.PRIVACY.STRIP_PERSONAL_GMAIL_LINKS;
  sorted.forEach(function (c) {
    const cacheKey = CONFIG.GEMINI.CACHE_PREFIX + c.msgId;
    const cached = props.getProperty(cacheKey);
    if (cached !== null) {
      if (cached === 'NONE') return;
      try {
        const obj = JSON.parse(cached);
        if (obj.dueDateIso) obj.dueDate = new Date(obj.dueDateIso);
        if (obj.sentDateIso) obj.sentDate = new Date(obj.sentDateIso);
        if (stripPersonalLinks && obj.url && obj.url.indexOf('mail.google.com') !== -1) {
          obj.url = '';
          obj.gmailUrl = '';
        }
        if (!obj.url || obj.url.indexOf('mail.google.com') !== -1) {
          const upgradedUrl = extractSharedActionUrl_(c.body, stripPersonalLinks ? '' : (obj.gmailUrl || c.gmailUrl || ''));
          if (upgradedUrl) {
            obj.url = upgradedUrl;
          }
        }
        obj.threadId = obj.threadId || c.threadId || '';
        obj.emailSubject = obj.emailSubject || c.subject || '';
        results.push(obj);
        return;
      } catch (e) {
        // Corrupted cache entry; fall through to re-analyze
      }
    }
    uncached.push(c);
  });

  const batchSize = CONFIG.GEMINI.BATCH_SIZE || 5;
  const maxBatches = CONFIG.GEMINI.MAX_BATCHES_PER_RUN || 6;
  let batchesRun = 0;

  for (let i = 0; i < uncached.length; i += batchSize) {
    const batch = uncached.slice(i, i + batchSize);

    if (batchesRun < maxBatches) {
      batchesRun++;
      const aiItems = analyzeFacultyBatchWithGemini_(batch, apiKey, props, now);
      if (aiItems !== null) {
        aiItems.forEach(function (item) {
          results.push(item);
        });
        continue;
      }
      // If Gemini call failed (e.g. HTTP 429 / network), fall back to regex for this batch
    }

    batch.forEach(function (c) {
      const fallback = parseFacultyDeadlineEmail_(c.subject, c.body, c.from, c.sentDate, c.gmailUrl, c.isManualSelfNote);
      if (fallback) {
        fallback.threadId = c.threadId || '';
        fallback.emailSubject = c.subject || '';
        results.push(fallback);
      }
    });
  }

  pruneGeminiCacheIfNeeded_(props);
  return results;
}

/**
 * Calls Gemini 2.5 Flash once for a batch of faculty/admin emails, caches each email result,
 * and returns parsed deliverable items (or null on API/parse failure to trigger regex fallback).
 *
 * @param {Array<Object>} batch
 * @param {string} apiKey
 * @param {GoogleAppsScript.Properties.Properties} props
 * @param {Date} now
 * @returns {Array<Object>|null}
 */
function analyzeFacultyBatchWithGemini_(batch, apiKey, props, now) {
  const maxChars = CONFIG.GEMINI.MAX_BODY_CHARS_PER_EMAIL || 1800;
  const emailPayload = batch.map(function (c) {
    return {
      id: c.msgId,
      from: c.isManualSelfNote ? 'Manual [DIGEST] Class Announcement' : c.from,
      sentIst: c.sentDate ? formatInTz(c.sentDate, 'yyyy-MM-dd HH:mm') : '',
      subject: c.subject,
      body: c.body.slice(0, maxChars)
    };
  });

  const privacyRule = isBroadcastMode('ASSIGNMENT')
    ? 'IMPORTANT PRIVACY RULE: This digest will be broadcast to the SPJIMR PGPM2027 batch. Set isDeliverable=false for ANY personal 1-on-1 email, individual makeup/extension, personal grade/feedback, fee/hostel/disciplinary notice, or anything directed at a single student rather than the whole class/batch. (Exception: items from "Manual [DIGEST] Class Announcement" are intentional class-wide notes added by the coordinator and should be parsed normally.)'
    : '';

  const prompt = [
    'You are an academic assistant for an SPJIMR PGPM MBA student (timezone Asia/Kolkata +05:30).',
    'Today is ' + formatInTz(now, 'yyyy-MM-dd') + '.',
    'Analyze each email in the JSON array below and decide whether it announces, reminds, updates, or cancels a student academic deliverable (assignment, project, case write-up, quiz, exam, viva, peer evaluation, or course feedback).',
    'Set isDeliverable=false for: general announcements, class reschedules without a submission, club/placement emails, optional/ungraded practice exercises, placeholder/dummy tests, emails saying NOT to submit, or follow-up replies that only announce an LMS/submission link was created or clarify an existing assignment without giving a new deadline (unless extending/updating or cancelling the date, in which case use actionType="deadline_update" or "cancelled").',
    'IMPORTANT EXCEPTION FOR MANUAL [DIGEST] NOTES: Any email with from="Manual [DIGEST] Class Announcement" is an explicit class-wide event or deadline added manually by the coordinator—set isDeliverable=true whenever it gives a date/time for a quiz, exam, assignment, doubt-solving session, or review session (even if no file submission is required).',
    privacyRule,
    'Return a JSON array with ONE object per input email, preserving the exact "id":',
    '[{"id":"...","isDeliverable":true|false,"actionType":"new_or_reminder|deadline_update|cancelled|non_submission","title":"concise deliverable name","course":"course name or short code","type":"Assignment|Feedback|Quiz|Exam","dueIso":"YYYY-MM-DDTHH:mm:ss+05:30 or null","description":"brief note e.g. Group, 40% weight, Deadline extended"}]',
    'Emails JSON:\n' + JSON.stringify(emailPayload)
  ].filter(Boolean).join('\n');

  try {
    const text = callGeminiWithRetryAndFallback_(apiKey, prompt);
    if (!text) {
      return null;
    }

    const parsedList = JSON.parse(text);
    if (!Array.isArray(parsedList)) {
      return null;
    }

    const byId = {};
    batch.forEach(function (c) { byId[c.msgId] = c; });

    const out = [];
    const cacheUpdates = {};

    parsedList.forEach(function (entry) {
      if (!entry || !entry.id || !byId[entry.id]) return;
      const src = byId[entry.id];
      const cacheKey = CONFIG.GEMINI.CACHE_PREFIX + src.msgId;
      const actionType = entry.actionType || 'new_or_reminder';

      if (!entry.isDeliverable && actionType !== 'cancelled') {
        cacheUpdates[cacheKey] = 'NONE';
        return;
      }

      const dueDate = entry.dueIso ? new Date(entry.dueIso) : null;
      const validDue = dueDate && !isNaN(dueDate.getTime()) ? dueDate : null;

      const sharedUrl = extractSharedActionUrl_(src.body, src.gmailUrl);

      const item = {
        title: String(entry.title || src.subject).trim(),
        course: String(entry.course || inferCourseFromSubject_(src.subject) || (src.isManualSelfNote ? 'SPJIMR' : extractSenderName_(src.from))).trim(),
        type: entry.type || 'Assignment',
        actionType: actionType,
        description: String(entry.description || '').trim(),
        dueDate: validDue,
        dueDateIso: validDue ? validDue.toISOString() : null,
        sentDate: src.sentDate || null,
        sentDateIso: src.sentDate ? src.sentDate.toISOString() : null,
        source: src.isManualSelfNote ? 'Class Announcement' : ('Prof. Email (' + extractSenderName_(src.from) + ')'),
        url: sharedUrl,
        gmailUrl: src.gmailUrl,
        threadId: src.threadId || '',
        emailSubject: src.subject || ''
      };

      cacheUpdates[cacheKey] = JSON.stringify(item);
      out.push(item);
    });

    if (Object.keys(cacheUpdates).length > 0) {
      props.setProperties(cacheUpdates);
    }

    return out;
  } catch (err) {
    Logger.log('Gemini batch error (falling back to regex): ' + err.message);
    return null;
  }
}

/**
 * Calls Gemini with a transient-error retry + fallback model cascade:
 *   1) Primary MODEL (e.g. gemini-2.5-flash)
 *   2) Short backoff + retry Primary MODEL
 *   3) Short backoff + FALLBACK_MODEL (e.g. gemini-2.5-flash-lite)
 * Returns the extracted response text, or null if all attempts fail.
 *
 * @param {string} apiKey
 * @param {string} prompt
 * @returns {string|null}
 */
function callGeminiWithRetryAndFallback_(apiKey, prompt) {
  const primary = CONFIG.GEMINI.MODEL || 'gemini-2.5-flash';
  const fallback = CONFIG.GEMINI.FALLBACK_MODEL || 'gemini-2.5-flash-lite';
  const delayMs = CONFIG.GEMINI.RETRY_DELAY_MS || 1200;

  const attempts = [primary, primary];
  if (fallback && fallback !== primary) {
    attempts.push(fallback);
  }

  const payload = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.1
    }
  });

  for (let i = 0; i < attempts.length; i++) {
    if (i > 0 && Utilities.sleep) {
      Utilities.sleep(delayMs);
    }

    const modelName = attempts[i];
    const endpoint =
      'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(modelName) +
      ':generateContent?key=' + encodeURIComponent(apiKey);

    try {
      const resp = UrlFetchApp.fetch(endpoint, {
        method: 'post',
        contentType: 'application/json',
        muteHttpExceptions: true,
        payload: payload
      });

      const code = resp.getResponseCode();
      if (code === 200) {
        const json = JSON.parse(resp.getContentText());
        const text = json.candidates &&
          json.candidates[0] &&
          json.candidates[0].content &&
          json.candidates[0].content.parts &&
          json.candidates[0].content.parts[0] &&
          json.candidates[0].content.parts[0].text;
        if (text) {
          if (i > 0) {
            Logger.log('Gemini batch succeeded on attempt ' + (i + 1) + ' (' + modelName + ').');
          }
          return text;
        }
        Logger.log('Gemini (' + modelName + ') returned empty candidates on attempt ' + (i + 1) + '.');
        continue;
      }

      const isTransient = code === 429 || code === 500 || code === 502 || code === 503 || code === 504;
      Logger.log('Gemini (' + modelName + ') HTTP ' + code + ' on attempt ' + (i + 1) + '/' + attempts.length + '.');
      if (!isTransient) {
        return null;
      }
    } catch (err) {
      Logger.log('Gemini (' + modelName + ') network error on attempt ' + (i + 1) + ': ' + err.message);
    }
  }

  Logger.log('All Gemini attempts failed — falling back to regex for batch.');
  return null;
}

/**
 * Keeps ScriptProperties cache bounded by deleting oldest GM_AI_V2_* entries above MAX_CACHED_EMAILS.
 *
 * @param {GoogleAppsScript.Properties.Properties} props
 */
function pruneGeminiCacheIfNeeded_(props) {
  try {
    const all = props.getProperties();
    const prefix = CONFIG.GEMINI.CACHE_PREFIX;
    const maxCount = CONFIG.GEMINI.MAX_CACHED_EMAILS || 150;
    const keys = Object.keys(all).filter(function (k) {
      return k.indexOf(prefix) === 0;
    });

    if (keys.length <= maxCount) return;

    const toDeleteCount = keys.length - maxCount;
    for (let i = 0; i < toDeleteCount; i++) {
      props.deleteProperty(keys[i]);
    }
  } catch (err) {
    Logger.log('Cache prune skipped: ' + err.message);
  }
}

/**
 * Scans Primary and PGPM2027 Div-A calendars over the next 45 days for deadline events.
 *
 * @param {Date} now
 * @returns {Array<Object>}
 */
function scanCalendarDeadlines_(now) {
  if (!CONFIG.ASSIGNMENT_DIGEST.SCAN_CALENDAR_FOR_DEADLINES) {
    return [];
  }

  const endDate = new Date(now.getTime() + (CONFIG.ASSIGNMENT_DIGEST.CALENDAR_LOOKAHEAD_DAYS * 24 * 60 * 60 * 1000));
  const deadlineKeywords = CONFIG.ASSIGNMENT_DIGEST.CALENDAR_DEADLINE_KEYWORDS || [];
  const nonDeadlineSubs = CONFIG.ASSIGNMENT_DIGEST.CALENDAR_NON_DEADLINE_SUBSTRINGS || [];
  const items = [];

  CONFIG.CALENDARS.forEach(function (calCfg) {
    let calendar = null;
    try {
      calendar = calCfg.id === 'primary'
        ? CalendarApp.getDefaultCalendar()
        : CalendarApp.getCalendarById(calCfg.id);
    } catch (err) {
      Logger.log('Calendar deadline scan skip "' + calCfg.label + '": ' + err.message);
      return;
    }
    if (!calendar) return;

    let events = [];
    try {
      events = calendar.getEvents(now, endDate);
    } catch (err) {
      Logger.log('Error reading future calendar events from "' + calCfg.label + '": ' + err.message);
      return;
    }

    events.forEach(function (ev) {
      if ((ev.getMyStatus && ev.getMyStatus() === CalendarApp.GuestStatus.NO) ||
          !isCalendarEventAllowedForSharing_(calCfg.id, ev)) {
        return;
      }

      const title = String(ev.getTitle() || '').trim();
      const lowerTitle = title.toLowerCase();
      if (!title) return;

      const location = String(ev.getLocation ? ev.getLocation() : '').trim();
      const description = String(ev.getDescription ? ev.getDescription() : '').trim();
      if (containsIgnoredKeyword_(title, location, description)) {
        return;
      }

      // Skip holidays & live class/induction sessions
      const excluded = CONFIG.CLASS_REMINDER.EXCLUDE_TITLE_SUBSTRINGS || [];
      for (let i = 0; i < excluded.length; i++) {
        if (lowerTitle.indexOf(excluded[i].toLowerCase()) !== -1) return;
      }
      for (let j = 0; j < nonDeadlineSubs.length; j++) {
        if (lowerTitle.indexOf(nonDeadlineSubs[j].toLowerCase()) !== -1) return;
      }

      const urls = extractUrlsFromEvent_(location, description);
      // Events with Zoom/Meet links are scheduled live classes/sessions, not submission deadlines
      if (pickPrimaryJoinUrl_(urls) && /(zoom\.us|meet\.google\.com|teams\.microsoft\.com)/i.test(pickPrimaryJoinUrl_(urls))) {
        return;
      }

      let isDeadline = false;
      for (let k = 0; k < deadlineKeywords.length; k++) {
        const kw = String(deadlineKeywords[k] || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (kw && new RegExp('\\b' + kw + '\\b', 'i').test(title)) {
          isDeadline = true;
          break;
        }
      }

      if (!isDeadline) return;

      const type = lowerTitle.indexOf('feedback') !== -1 ? 'Feedback' : 'Assignment';

      items.push({
        title: title,
        course: inferCourseFromSubject_(title) || calCfg.label,
        type: type,
        description: ev.isAllDayEvent && ev.isAllDayEvent() ? 'All-day Calendar Deadline' : '',
        dueDate: ev.getStartTime(),
        source: 'Calendar (' + calCfg.label + ')',
        url: urls.length > 0 ? urls[0] : ''
      });
    });
  });

  return items;
}

/**
 * Deduplicates deliverables across Wisenet reminders, faculty emails, and Calendar events,
 * and applies any AI-detected deadline updates or cancellations in chronological order.
 *
 * @param {Array<Object>} items
 * @returns {Array<Object>}
 */
function deduplicateDeliverables_(items) {
  // Sort oldest-sent first so newer faculty updates/cancellations override earlier notices
  const ordered = items.slice().sort(function (a, b) {
    const ta = a.sentDate ? a.sentDate.getTime() : 0;
    const tb = b.sentDate ? b.sentDate.getTime() : 0;
    return ta - tb;
  });

  const result = [];

  ordered.forEach(function (item) {
    const isUpdateOrCancel = item.actionType === 'deadline_update' || item.actionType === 'cancelled';
    let matchIdx = -1;

    for (let i = 0; i < result.length; i++) {
      if (areSameDeliverable_(result[i], item, isUpdateOrCancel)) {
        matchIdx = i;
        break;
      }
    }

    if (item.actionType === 'cancelled') {
      if (matchIdx !== -1) {
        result.splice(matchIdx, 1);
      }
      return;
    }

    if (matchIdx === -1) {
      result.push(item);
    } else {
      const existing = result[matchIdx];
      if (item.actionType === 'deadline_update' && item.dueDate) {
        existing.dueDate = item.dueDate;
        if (item.description) {
          existing.description = item.description;
        }
        existing.url = item.url || existing.url;
        return;
      }

      // Prefer Wisenet over Calendar, and keep whichever has richer metadata / dueDate
      const existingHadNoDate = !existing.dueDate;
      if (!existing.dueDate && item.dueDate) {
        existing.dueDate = item.dueDate;
        existing.dueDateIso = item.dueDateIso || item.dueDate.toISOString();
        if (existingHadNoDate && item.source !== 'Class Announcement') {
          existing.title = item.title;
          existing.source = item.source;
          if (item.course) existing.course = item.course;
        }
      }
      if (!existing.description && item.description) {
        existing.description = item.description;
      }
      if (!existing.url && item.url) {
        existing.url = item.url;
      }
      if (item.source === 'Wisenet' && existing.source !== 'Wisenet') {
        existing.source = item.source;
        existing.title = item.title;
        if (item.course) existing.course = item.course;
      }
    }
  });

  return result;
}

/**
 * Normalizes an email subject by stripping leading Re:/Fwd:/Fw: prefixes.
 *
 * @param {string} subject
 * @returns {string}
 */
function normalizeSubjectBase_(subject) {
  return String(subject || '')
    .replace(/^(?:(?:re|fw|fwd)\s*:\s*)+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Checks whether two deliverable entries refer to the same assignment/feedback.
 *
 * @param {Object} a
 * @param {Object} b
 * @param {boolean=} ignoreDateDiff
 * @returns {boolean}
 */
function areSameDeliverable_(a, b, ignoreDateDiff) {
  const normA = normalizeTitleForMatch_(a.title);
  const normB = normalizeTitleForMatch_(b.title);
  if (!normA || !normB) return false;

  const closeDates = !a.dueDate || !b.dueDate ||
    Math.abs(a.dueDate.getTime() - b.dueDate.getTime()) <= 24 * 60 * 60 * 1000;

  if (!ignoreDateDiff && !closeDates) {
    return false;
  }

  // Merge follow-up replies on the same Gmail thread (same base subject, or same course when undated/updating)
  if (a.threadId && b.threadId && a.threadId === b.threadId) {
    const subjA = normalizeSubjectBase_(a.emailSubject || a.title);
    const subjB = normalizeSubjectBase_(b.emailSubject || b.title);
    if (subjA && subjB && subjA === subjB) {
      return true;
    }
    const courseA = normalizeTitleForMatch_(a.course);
    const courseB = normalizeTitleForMatch_(b.course);
    if (courseA && courseB && courseA === courseB && (!a.dueDate || !b.dueDate || ignoreDateDiff)) {
      return true;
    }
  }

  // Merge cross-thread undated follow-ups sharing the exact same course + numbered deliverable (e.g. Assignment 1)
  if (!a.dueDate || !b.dueDate) {
    const courseA = normalizeTitleForMatch_(a.course);
    const courseB = normalizeTitleForMatch_(b.course);
    if (courseA && courseB && courseA === courseB) {
      const numA = normA.match(/\b(?:assignment|quiz|exam|case|project)\s*(\d+)\b/i);
      const numB = normB.match(/\b(?:assignment|quiz|exam|case|project)\s*(\d+)\b/i);
      if (numA && numB && numA[0].replace(/\s+/g, '') === numB[0].replace(/\s+/g, '')) {
        return true;
      }
    }
  }

  if (normA === normB) return true;
  if (normA.indexOf(normB) !== -1 || normB.indexOf(normA) !== -1) {
    return Math.min(normA.length, normB.length) >= 8;
  }

  return tokenOverlapScore_(normA, normB) >= 0.75;
}

/**
 * Matches a deliverable against Wisenet & Turnitin submission receipts.
 *
 * @param {Object} deliverable
 * @param {Array<Object>} receipts
 * @returns {Object|null}
 */
function findMatchingReceipt_(deliverable, receipts) {
  const targetNorm = normalizeTitleForMatch_(deliverable.title);
  const courseNorm = normalizeTitleForMatch_(deliverable.course);
  const combinedNorm = (courseNorm + ' ' + targetNorm).trim();

  let bestReceipt = null;
  let bestScore = 0;

  receipts.forEach(function (rcpt) {
    const rcptNorm = normalizeTitleForMatch_(rcpt.activity);
    if (!rcptNorm) return;

    // Exact match on activity title
    if (rcptNorm === targetNorm) {
      bestScore = 1.0;
      bestReceipt = rcpt;
      return;
    }

    // Substring containment (e.g. receipt includes course prefix + assignment name)
    if (rcptNorm.indexOf(targetNorm) !== -1 || targetNorm.indexOf(rcptNorm) !== -1) {
      if (Math.min(rcptNorm.length, targetNorm.length) >= 8) {
        if (0.9 > bestScore) {
          bestScore = 0.9;
          bestReceipt = rcpt;
        }
        return;
      }
    }

    const scoreTitle = tokenOverlapScore_(targetNorm, rcptNorm);
    const scoreCombined = tokenOverlapScore_(combinedNorm, rcptNorm);
    const score = Math.max(scoreTitle, scoreCombined);

    if (score >= 0.65 && score > bestScore) {
      bestScore = score;
      bestReceipt = rcpt;
    }
  });

  return bestReceipt;
}

/**
 * Computes Jaccard-like token overlap (over significant tokens, min 2 chars) between two strings.
 *
 * @param {string} normA
 * @param {string} normB
 * @returns {number} 0.0 to 1.0
 */
function tokenOverlapScore_(normA, normB) {
  const stopWords = {
    the: 1, and: 1, for: 1, of: 1, in: 1, to: 1, a: 1, an: 1,
    assignment: 1, pgpm: 1, b23: 1, div: 1, batch: 1, submission: 1
  };

  function toTokens(s) {
    const map = {};
    s.split(/\s+/).forEach(function (w) {
      if (w.length >= 2 && !stopWords[w]) {
        map[w] = true;
      }
    });
    return map;
  }

  const mapA = toTokens(normA);
  const mapB = toTokens(normB);
  const keysA = Object.keys(mapA);
  const keysB = Object.keys(mapB);
  if (keysA.length === 0 || keysB.length === 0) return 0;

  let overlap = 0;
  keysA.forEach(function (k) {
    if (mapB[k]) overlap++;
  });

  const denom = Math.min(keysA.length, keysB.length);
  return denom > 0 ? overlap / denom : 0;
}

/**
 * Extracts a labeled line field (e.g., "When: ...", "Course: ...", "Activity: ...") from email body.
 *
 * @param {string} body
 * @param {string} label
 * @returns {string}
 */
function extractFieldFromBody_(body, label) {
  const re = new RegExp('^\\s*' + label + '\\s*:\\s*(.+)$', 'im');
  const match = body.match(re);
  return match && match[1] ? match[1].trim() : '';
}

/**
 * Parses varied SPJIMR date strings into an IST Date object:
 * - "Monday, 14 December 2026 4:59 AM - IST"
 * - "Tuesday 12th January 2027 @ 11.55 pm"
 * - "14 Dec 2026 16:59"
 * - "14/12/2026 11:55 PM"
 *
 * @param {string} raw
 * @returns {Date|null}
 */
function parseFlexibleSpjimrDate_(raw) {
  if (!raw) return null;

  let text = String(raw)
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove leading weekday names
  text = text.replace(/^(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\s*,?\s*/i, '');
  // Remove ordinal suffixes (1st, 2nd, 3rd, 12th)
  text = text.replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, '$1');
  // Normalize separators like "@", "- IST", "IST", trailing punctuation
  text = text.replace(/\s*@\s*/g, ' ').replace(/[-–]?\s*\bIST\b/gi, '').trim();

  const months = {
    jan: '01', january: '01',
    feb: '02', february: '02',
    mar: '03', march: '03',
    apr: '04', april: '04',
    may: '05',
    jun: '06', june: '06',
    jul: '07', july: '07',
    aug: '08', august: '08',
    sep: '09', sept: '09', september: '09',
    oct: '10', october: '10',
    nov: '11', november: '11',
    dec: '12', december: '12'
  };

  let day, month, year, hour = 23, minute = 59;

  // Pattern 1: "14 December 2026 4:59 AM" or "12 January 2027 11.55 pm" or "14-Dec-2026"
  const p1 = text.match(
    /^(\d{1,2})[\s\-,]+([A-Za-z]+)[\s\-,]+(\d{2,4})(?:[\s,]+(\d{1,2})[:.](\d{2})(?:\s*([AaPp][Mm]))?)?/
  );
  if (p1 && months[p1[2].toLowerCase()]) {
    day = pad2_(Number(p1[1]));
    month = months[p1[2].toLowerCase()];
    year = p1[3].length === 2 ? '20' + p1[3] : p1[3];
    if (p1[4] !== undefined) {
      const hm = normalizeHourMinute_(Number(p1[4]), Number(p1[5]), p1[6]);
      hour = hm.hour;
      minute = hm.minute;
    }
    return buildIstDate_(year, month, day, hour, minute);
  }

  // Pattern 2: "December 14, 2026 4:59 AM"
  const p2 = text.match(
    /^([A-Za-z]+)\s+(\d{1,2})(?:[\s,]+(\d{2,4}))?(?:[\s,]+(\d{1,2})[:.](\d{2})(?:\s*([AaPp][Mm]))?)?/
  );
  if (p2 && months[p2[1].toLowerCase()]) {
    month = months[p2[1].toLowerCase()];
    day = pad2_(Number(p2[2]));
    year = p2[3] ? (p2[3].length === 2 ? '20' + p2[3] : p2[3]) : formatInTz(new Date(), 'yyyy');
    if (p2[4] !== undefined) {
      const hm = normalizeHourMinute_(Number(p2[4]), Number(p2[5]), p2[6]);
      hour = hm.hour;
      minute = hm.minute;
    }
    return buildIstDate_(year, month, day, hour, minute);
  }

  // Pattern 3: "14/12/2026 11:55 PM" or "14-12-2026"
  const p3 = text.match(
    /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:[\s,]+(\d{1,2})[:.](\d{2})(?:\s*([AaPp][Mm]))?)?/
  );
  if (p3) {
    day = pad2_(Number(p3[1]));
    month = pad2_(Number(p3[2]));
    year = p3[3].length === 2 ? '20' + p3[3] : p3[3];
    if (p3[4] !== undefined) {
      const hm = normalizeHourMinute_(Number(p3[4]), Number(p3[5]), p3[6]);
      hour = hm.hour;
      minute = hm.minute;
    }
    return buildIstDate_(year, month, day, hour, minute);
  }

  return null;
}

function normalizeHourMinute_(rawHour, rawMin, ampm) {
  let h = rawHour;
  if (ampm) {
    const upper = ampm.toUpperCase();
    if (upper === 'PM' && h < 12) h += 12;
    if (upper === 'AM' && h === 12) h = 0;
  }
  return { hour: h, minute: rawMin };
}

function buildIstDate_(year, month, day, hour, minute) {
  const iso = year + '-' + month + '-' + day + 'T' + pad2_(hour) + ':' + pad2_(minute) + ':00+05:30';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

function pad2_(n) {
  return n < 10 ? '0' + n : String(n);
}

function inferCourseFromSubject_(subject) {
  // e.g., "Assignment 1 Deliverables - PGPM B23 (2027): AfBD" -> "AfBD"
  const colonSplit = subject.split(':');
  if (colonSplit.length >= 2) {
    const tail = colonSplit[colonSplit.length - 1].trim();
    if (tail && tail.length <= 45 && !/^re$/i.test(tail)) {
      return tail;
    }
  }
  return '';
}

function extractSenderName_(from) {
  const match = String(from || '').match(/^"?([^"<]+)"?\s*</);
  if (match && match[1]) {
    return match[1].trim();
  }
  return String(from || '').replace(/@.*$/, '').trim() || 'Faculty';
}

function diffCalendarDays_(fromDateKey, toDateKey) {
  const d1 = new Date(fromDateKey + 'T00:00:00+05:30');
  const d2 = new Date(toDateKey + 'T00:00:00+05:30');
  return Math.round((d2.getTime() - d1.getTime()) / (24 * 60 * 60 * 1000));
}

function compareByDueAsc_(a, b) {
  if (!a.dueDate && !b.dueDate) return 0;
  if (!a.dueDate) return 1;
  if (!b.dueDate) return -1;
  return a.dueDate.getTime() - b.dueDate.getTime();
}

function compareBySubmittedDesc_(a, b) {
  const ta = a.submittedAt ? a.submittedAt.getTime() : (a.dueDate ? a.dueDate.getTime() : 0);
  const tb = b.submittedAt ? b.submittedAt.getTime() : (b.dueDate ? b.dueDate.getTime() : 0);
  return tb - ta;
}
