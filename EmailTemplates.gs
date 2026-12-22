/**
 * EmailTemplates.gs
 * Clean, mobile-friendly HTML + plain-text email formatters for:
 *   1. Daily Class & URL Reminder
 *   2. 7-Day Assignment & Deadline Digest
 */

/**
 * Builds subject, HTML body, and plain-text body for the Daily Class Email.
 *
 * @param {Array<Object>} classes Sorted merged classes for today.
 * @param {Date=} now Reference current timestamp.
 * @returns {{ subject: string, htmlBody: string, plainText: string }}
 */
function buildDailyClassEmail(classes, now) {
  const refNow = now || new Date();
  const dateDisplay = formatInTz(refNow, 'EEE, dd MMM yyyy');
  const first = classes[0];
  const firstStartStr = formatInTz(first.start, 'h:mm a');
  const minsUntilFirst = Math.round((first.startMs - refNow.getTime()) / 60000);

  const subject = '[SPJIMR] Today\'s Classes (' + classes.length + ') - First class at ' + firstStartStr + ' IST';

  let timingHint = '';
  if (minsUntilFirst >= 60) {
    const hrs = Math.floor(minsUntilFirst / 60);
    const remMins = minsUntilFirst % 60;
    timingHint = 'Starts in ' + hrs + ' hr' + (hrs === 1 ? '' : 's') +
      (remMins > 0 ? ' ' + remMins + ' mins' : '');
  } else if (minsUntilFirst > 1) {
    timingHint = 'Starts in ' + minsUntilFirst + ' mins';
  } else if (minsUntilFirst >= -10) {
    timingHint = 'Starting now';
  } else {
    timingHint = 'Started at ' + firstStartStr + ' IST';
  }

  const nextReminderLine = 'Next class reminder: ' + getNextClassReminderText(refNow);

  const firstTimeRange = formatInTz(first.start, 'h:mm a') + ' – ' + formatInTz(first.end, 'h:mm a') + ' IST';
  const firstActionHtml = first.joinUrl
    ? '<a href="' + escapeAttr_(first.joinUrl) + '" style="display:inline-block;background:#1a73e8;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:6px;">' +
      escapeHtml_(getJoinButtonLabel_(first.joinUrl)) + ' &rarr;</a>'
    : '<span style="display:inline-block;background:#fef3c7;color:#92400e;font-size:13px;font-weight:600;padding:6px 12px;border-radius:6px;">Link not posted yet</span>';

  const rowsHtml = classes.map(function (cls, idx) {
    const timeStr = formatInTz(cls.start, 'h:mm a') + ' – ' + formatInTz(cls.end, 'h:mm a');
    const sourceTags = cls.sourceCalendars.map(function (lbl) {
      return '<span style="display:inline-block;background:#eef2ff;color:#3730a3;font-size:11px;padding:2px 7px;border-radius:10px;margin-right:4px;">' +
        escapeHtml_(lbl) + '</span>';
    }).join('');

    const linkCell = cls.joinUrl
      ? '<a href="' + escapeAttr_(cls.joinUrl) + '" style="color:#1a73e8;font-weight:600;text-decoration:none;">' +
        escapeHtml_(getJoinButtonLabel_(cls.joinUrl)) + '</a>'
      : '<span style="color:#9ca3af;font-style:italic;">Link not posted yet</span>';

    const rowBg = idx % 2 === 0 ? '#ffffff' : '#f9fafb';
    return '<tr style="background:' + rowBg + ';">' +
      '<td style="padding:12px 10px;border-bottom:1px solid #e5e7eb;white-space:nowrap;font-size:13px;color:#111827;vertical-align:top;">' + escapeHtml_(timeStr) + '</td>' +
      '<td style="padding:12px 10px;border-bottom:1px solid #e5e7eb;font-size:14px;color:#111827;vertical-align:top;">' +
        '<div style="font-weight:600;margin-bottom:4px;">' + escapeHtml_(cls.title) + '</div>' +
        '<div>' + sourceTags + '</div>' +
      '</td>' +
      '<td style="padding:12px 10px;border-bottom:1px solid #e5e7eb;font-size:13px;vertical-align:top;white-space:nowrap;">' + linkCell + '</td>' +
    '</tr>';
  }).join('');

  const htmlBody = wrapEmailLayout_(
    'Today\'s Class Schedule',
    dateDisplay + ' &bull; ' + classes.length + ' session' + (classes.length === 1 ? '' : 's'),
    '<div style="background:#eff6ff;border:1px solid #bfdbfe;border-left:4px solid #1a73e8;border-radius:8px;padding:16px;margin-bottom:20px;">' +
      '<div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#1e40af;margin-bottom:6px;">Next Up &bull; ' + escapeHtml_(timingHint) + '</div>' +
      '<div style="font-size:18px;font-weight:700;color:#111827;margin-bottom:4px;">' + escapeHtml_(first.title) + '</div>' +
      '<div style="font-size:14px;color:#374151;margin-bottom:12px;">' + escapeHtml_(firstTimeRange) + ' &bull; ' + escapeHtml_(first.sourceCalendars.join(' + ')) + '</div>' +
      firstActionHtml +
    '</div>' +
    '<h2 style="font-size:15px;font-weight:700;color:#111827;margin:0 0 10px 0;">Full Schedule Today</h2>' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">' +
      '<thead>' +
        '<tr style="background:#f3f4f6;text-align:left;">' +
          '<th style="padding:10px;font-size:12px;font-weight:700;color:#4b5563;border-bottom:1px solid #e5e7eb;">Time (IST)</th>' +
          '<th style="padding:10px;font-size:12px;font-weight:700;color:#4b5563;border-bottom:1px solid #e5e7eb;">Course / Calendar</th>' +
          '<th style="padding:10px;font-size:12px;font-weight:700;color:#4b5563;border-bottom:1px solid #e5e7eb;">Class Link</th>' +
        '</tr>' +
      '</thead>' +
      '<tbody>' + rowsHtml + '</tbody>' +
    '</table>' +
    renderNextScheduleBanner_(nextReminderLine)
  );

  const plainLines = [
    'SPJIMR Study Assistant — Today\'s Classes (' + dateDisplay + ')',
    '============================================================',
    'NEXT UP (' + timingHint + '): ' + first.title,
    'Time: ' + firstTimeRange,
    'Join: ' + (first.joinUrl || 'Link not posted yet'),
    '',
    'FULL SCHEDULE:',
    ''
  ];

  classes.forEach(function (cls, idx) {
    const t = formatInTz(cls.start, 'h:mm a') + ' - ' + formatInTz(cls.end, 'h:mm a') + ' IST';
    plainLines.push((idx + 1) + '. ' + t + ' | ' + cls.title + ' [' + cls.sourceCalendars.join(', ') + ']');
    plainLines.push('   Link: ' + (cls.joinUrl || 'Link not posted yet'));
  });
  plainLines.push('');
  const builtWithLine = getBuiltWithLovePlainLine_();
  if (builtWithLine) plainLines.push(builtWithLine);
  plainLines.push(nextReminderLine);

  return {
    subject: subject,
    htmlBody: htmlBody,
    plainText: plainLines.join('\n')
  };
}

/**
 * Builds subject, HTML body, and plain-text body for the Assignment & Deadline Digest.
 *
 * @param {{ urgent: Array<Object>, upcoming: Array<Object>, submitted: Array<Object>, stats: Object }} digestData
 * @param {Date=} now
 * @param {Date=} nextDigestDate
 * @returns {{ subject: string, htmlBody: string, plainText: string }}
 */
function buildAssignmentDigestEmail(digestData, now, nextDigestDate) {
  const refNow = now || new Date();
  const dateDisplay = formatInTz(refNow, 'EEE, dd MMM yyyy');
  const urgent = digestData.urgent || [];
  const upcoming = digestData.upcoming || [];
  const submitted = digestData.submitted || [];
  const hideSubmissions = Boolean(
    (digestData.stats && digestData.stats.broadcastMode) ||
    (isBroadcastMode('ASSIGNMENT') && CONFIG.PRIVACY && CONFIG.PRIVACY.HIDE_PERSONAL_SUBMISSIONS)
  );

  const subject = '[SPJIMR] Deadlines Digest - ' + urgent.length + ' Pending, ' + upcoming.length + ' Upcoming';

  const urgentDays = CONFIG.ASSIGNMENT_DIGEST.URGENT_WINDOW_DAYS || 7;
  const lookaheadDays = CONFIG.ASSIGNMENT_DIGEST.CALENDAR_LOOKAHEAD_DAYS || 45;
  const intervalDays = CONFIG.ASSIGNMENT_DIGEST.INTERVAL_DAYS || 7;

  const summaryBar =
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:20px;">' +
      '<tr>' +
        renderStatCard_('Due <= ' + urgentDays + ' Days', urgent.length, '#dc2626', '#fef2f2') +
        '<td width="10"></td>' +
        renderStatCard_('Upcoming (' + urgentDays + '–' + lookaheadDays + 'd)', upcoming.length, '#2563eb', '#eff6ff') +
        (hideSubmissions
          ? ''
          : '<td width="10"></td>' + renderStatCard_('Submitted', submitted.length, '#16a34a', '#f0fdf4')) +
      '</tr>' +
    '</table>';

  const sections = [
    summaryBar,
    renderDigestSection_(
      '1. Urgent / Due Within ' + CONFIG.ASSIGNMENT_DIGEST.URGENT_WINDOW_DAYS + ' Days (Pending)',
      urgent,
      '#dc2626',
      'No urgent pending deadlines in the next ' + CONFIG.ASSIGNMENT_DIGEST.URGENT_WINDOW_DAYS + ' days.'
    ),
    renderDigestSection_(
      '2. Upcoming Later (' + CONFIG.ASSIGNMENT_DIGEST.URGENT_WINDOW_DAYS + '–' + CONFIG.ASSIGNMENT_DIGEST.CALENDAR_LOOKAHEAD_DAYS + ' Days)',
      upcoming,
      '#2563eb',
      'No additional deadlines detected in the next ' + CONFIG.ASSIGNMENT_DIGEST.CALENDAR_LOOKAHEAD_DAYS + ' days.'
    )
  ];

  if (!hideSubmissions) {
    sections.push(
      renderDigestSection_(
        '3. Recently Submitted',
        submitted,
        '#16a34a',
        'No Wisenet or Turnitin submission receipts found in the past ' + CONFIG.ASSIGNMENT_DIGEST.GMAIL_LOOKBACK_DAYS + ' days.'
      )
    );
  }

  const nextDigestLine = 'Next deadlines digest: ' + getNextAssignmentDigestText(refNow, nextDigestDate);
  sections.push(renderNextScheduleBanner_(nextDigestLine));

  const subtitleSource = CONFIG.ASSIGNMENT_DIGEST.SCAN_CALENDAR_FOR_DEADLINES
    ? 'Shared batch deliverables (' + CONFIG.ASSIGNMENT_DIGEST.GMAIL_LOOKBACK_DAYS + 'd lookback, +' + CONFIG.ASSIGNMENT_DIGEST.CALENDAR_LOOKAHEAD_DAYS + 'd ahead)'
    : 'Shared batch deliverables from Wisenet &amp; Faculty emails (' + CONFIG.ASSIGNMENT_DIGEST.GMAIL_LOOKBACK_DAYS + 'd lookback)';

  const htmlBody = wrapEmailLayout_(
    intervalDays + '-Day Assignment & Deadline Digest',
    'Generated ' + dateDisplay + ' &bull; ' + subtitleSource,
    sections.join('')
  );

  const plainLines = [
    'SPJIMR Deadlines Digest (' + dateDisplay + ')',
    '============================================================',
    'Urgent (<=' + urgentDays + ' days): ' + urgent.length + ' | Upcoming: ' + upcoming.length + (hideSubmissions ? '' : ' | Submitted: ' + submitted.length),
    ''
  ];

  appendPlainSection_(plainLines, '1. URGENT / DUE WITHIN ' + urgentDays + ' DAYS (PENDING)', urgent);
  appendPlainSection_(plainLines, '2. UPCOMING LATER (' + urgentDays + '-' + lookaheadDays + ' DAYS)', upcoming);
  if (!hideSubmissions) {
    appendPlainSection_(plainLines, '3. RECENTLY SUBMITTED', submitted);
  }
  const builtWithLine = getBuiltWithLovePlainLine_();
  if (builtWithLine) plainLines.push(builtWithLine);
  plainLines.push(nextDigestLine);

  return {
    subject: subject,
    htmlBody: htmlBody,
    plainText: plainLines.join('\n')
  };
}

function getBuiltWithLovePlainLine_() {
  const url = String(CONFIG.GITHUB_REPO_URL || '').trim();
  if (!url) return '';
  return 'Built with ❤️ — Source on GitHub: ' + url;
}

function renderNextScheduleBanner_(text) {
  const repoUrl = String(CONFIG.GITHUB_REPO_URL || '').trim();
  const repoHtml = repoUrl
    ? '<div style="margin-bottom:6px;color:#475569;">' +
        'Built with <span style="color:#e11d48;">&#10084;&#65039;</span> &bull; Source on ' +
        '<a href="' + escapeAttr_(repoUrl) + '" style="color:#1a73e8;font-weight:600;text-decoration:none;">GitHub</a> ' +
        '<span style="color:#64748b;">(' + escapeHtml_(repoUrl.replace(/^https?:\/\//i, '')) + ')</span>' +
      '</div>'
    : '';

  return '<div style="margin-top:16px;padding:10px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;font-size:12px;color:#334155;">' +
    repoHtml +
    '<div><strong>Schedule:</strong> ' + escapeHtml_(text) + '</div>' +
  '</div>';
}

function renderStatCard_(label, count, color, bg) {
  return '<td style="background:' + bg + ';border:1px solid #e5e7eb;border-radius:8px;padding:12px;text-align:center;">' +
    '<div style="font-size:22px;font-weight:700;color:' + color + ';">' + count + '</div>' +
    '<div style="font-size:12px;color:#4b5563;margin-top:2px;">' + escapeHtml_(label) + '</div>' +
  '</td>';
}

function renderDigestSection_(heading, items, accentColor, emptyMessage) {
  let bodyHtml = '';
  if (!items || items.length === 0) {
    bodyHtml = '<div style="padding:12px 14px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;color:#6b7280;font-size:13px;">' +
      escapeHtml_(emptyMessage) + '</div>';
  } else {
    bodyHtml = items.map(function (item) {
      const badgeHtml = renderStatusBadge_(item.status);
      const dueStr = item.status === 'Submitted'
        ? (item.submittedAt ? 'Submitted ' + formatInTz(item.submittedAt, 'EEE, dd MMM yyyy @ h:mm a') + ' IST' : 'Submission confirmed')
        : (item.dueDate ? formatInTz(item.dueDate, 'EEE, dd MMM yyyy @ h:mm a') + ' IST' : 'Check email for exact deadline');

      const metaParts = [];
      if (item.course) metaParts.push(item.course);
      if (item.description) metaParts.push(item.description);
      if (item.source) metaParts.push('Source: ' + item.source);

      const linkHtml = item.url
        ? ' &bull; <a href="' + escapeAttr_(item.url) + '" style="color:#1a73e8;text-decoration:none;font-weight:600;">' +
          escapeHtml_(getDigestLinkLabel_(item.url)) + ' &rarr;</a>'
        : '';

      return '<div style="border:1px solid #e5e7eb;border-left:4px solid ' + accentColor + ';border-radius:8px;padding:12px 14px;margin-bottom:10px;background:#ffffff;">' +
        '<div style="margin-bottom:4px;">' + badgeHtml +
          '<span style="font-size:14px;font-weight:700;color:#111827;vertical-align:middle;">' + escapeHtml_(item.title) + '</span>' +
        '</div>' +
        '<div style="font-size:13px;font-weight:600;color:#374151;margin-bottom:4px;">' + escapeHtml_(dueStr) + '</div>' +
        '<div style="font-size:12px;color:#6b7280;">' + escapeHtml_(metaParts.join(' • ')) + linkHtml + '</div>' +
      '</div>';
    }).join('');
  }

  return '<div style="margin-bottom:22px;">' +
    '<h2 style="font-size:15px;font-weight:700;color:#111827;margin:0 0 10px 0;">' + escapeHtml_(heading) + '</h2>' +
    bodyHtml +
  '</div>';
}

function renderStatusBadge_(status) {
  const styles = {
    'Due Soon': { bg: '#fee2e2', fg: '#991b1b' },
    'Pending': { bg: '#fef3c7', fg: '#92400e' },
    'Feedback': { bg: '#e0e7ff', fg: '#3730a3' },
    'Submitted': { bg: '#dcfce7', fg: '#166534' }
  };
  const s = styles[status] || styles['Pending'];
  return '<span style="display:inline-block;background:' + s.bg + ';color:' + s.fg +
    ';font-size:11px;font-weight:700;padding:2px 8px;border-radius:10px;margin-right:8px;vertical-align:middle;">' +
    escapeHtml_(status || 'Pending') + '</span>';
}

function appendPlainSection_(lines, title, items) {
  lines.push(title);
  lines.push('------------------------------------------------------------');
  if (!items || items.length === 0) {
    lines.push('  (None)');
    lines.push('');
    return;
  }
  items.forEach(function (item, idx) {
    const dt = item.status === 'Submitted'
      ? (item.submittedAt ? formatInTz(item.submittedAt, 'EEE, dd MMM yyyy @ h:mm a') : 'Confirmed')
      : (item.dueDate ? formatInTz(item.dueDate, 'EEE, dd MMM yyyy @ h:mm a') : 'See email');
    lines.push((idx + 1) + '. [' + (item.status || 'Pending') + '] ' + item.title + (item.course ? ' (' + item.course + ')' : ''));
    lines.push('   When: ' + dt + ' | Source: ' + (item.source || 'SPJIMR'));
    if (item.url) lines.push('   Link: ' + item.url);
  });
  lines.push('');
}

function wrapEmailLayout_(title, subtitleHtml, innerHtml) {
  return '<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;">' +
    '<div style="max-width:640px;margin:20px auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;">' +
      '<div style="background:#111827;color:#ffffff;padding:18px 22px;">' +
        '<div style="font-size:18px;font-weight:700;">' + escapeHtml_(title) + '</div>' +
        '<div style="font-size:13px;color:#d1d5db;margin-top:4px;">' + subtitleHtml + '</div>' +
      '</div>' +
      '<div style="padding:20px 22px;">' + innerHtml + '</div>' +
      '<div style="background:#f9fafb;border-top:1px solid #e5e7eb;padding:12px 22px;font-size:11px;color:#6b7280;">' +
        'SPJIMR Study Assistant &bull; Running on Google Apps Script (Asia/Kolkata)' +
      '</div>' +
    '</div>' +
  '</body></html>';
}

function getJoinButtonLabel_(url) {
  if (/zoom\.us/i.test(url)) return 'Join Zoom';
  if (/meet\.google\.com/i.test(url)) return 'Join Meet';
  if (/teams\.microsoft\.com/i.test(url)) return 'Join Teams';
  return 'Join Class';
}

function getDigestLinkLabel_(url) {
  if (/(zoom\.us|meet\.google\.com|teams\.microsoft\.com)/i.test(url)) {
    return getJoinButtonLabel_(url);
  }
  return 'Open';
}

function escapeHtml_(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr_(str) {
  return escapeHtml_(str);
}
