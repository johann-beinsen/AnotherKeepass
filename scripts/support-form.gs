/**
 * Support form backend for the AnotherKeepass website (docs/index.html#support).
 *
 * Runs as a Google Apps Script web app under the sending Gmail account. The website only sees the
 * anonymous /macros/s/<id>/exec URL; the account and its credentials never reach the browser.
 *
 * Setup (once):
 *  1. Signed in as the sending account, open https://script.google.com -> New project.
 *  2. Replace Code.gs with this file and save.
 *  3. Deploy -> New deployment -> type "Web app".
 *     Execute as: Me.  Who has access: Anyone.  -> Deploy, allow the Gmail permission.
 *  4. Copy the web app URL (ends in /exec) into data-endpoint of <form id="support-form">
 *     in docs/index.html and docs/en/index.html.
 *  After editing this file: Deploy -> Manage deployments -> edit -> Version: New version,
 *  so the URL stays the same.
 */

const TO = 'info@beinsen.eu';
const SENDER_NAME = 'AnotherKeepass Support';
const MIN_MESSAGE = 50;
const MAX_PER_HOUR = 30;          // all visitors together; protects the Gmail daily quota
const LIMITS = { subject: 120, name: 100, email: 200, topic: 40, version: 40, os: 60, message: 5000 };
const TOPICS = { question: 'Frage', bug: 'Fehler', feature: 'Wunsch', security: 'Sicherheit', other: 'Sonstiges' };

function doPost(e) {
  try {
    const p = (e && e.parameter) || {};

    // Honeypot: real visitors never see this field. Pretend success so bots learn nothing.
    if (p.website) return json({ ok: true, ticket: makeTicket() });

    const f = {};
    for (const k in LIMITS) f[k] = String(p[k] || '').trim().slice(0, LIMITS[k]);
    f.lang = p.lang === 'en' ? 'en' : 'de';
    if (!TOPICS.hasOwnProperty(f.topic)) f.topic = 'other';

    if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(f.email)) return json({ ok: false, error: 'email' });
    if (f.message.length < MIN_MESSAGE) return json({ ok: false, error: 'message' });

    if (!underRateLimit()) return json({ ok: false, error: 'busy' });

    const ticket = makeTicket();
    // e.g. "AnotherKeepass-Support [AK-261207-PD2UR] Fehler: Browser-Erweiterung verbindet sich nicht"
    const title = oneLine(f.subject) || oneLine(f.message).slice(0, 60);
    const subject = 'AnotherKeepass-Support [' + ticket + '] ' + TOPICS[f.topic] + ': ' + title;
    const body = [
      'Ticket:   ' + ticket,
      'Thema:    ' + TOPICS[f.topic],
      'Betreff:  ' + (f.subject || '-'),
      'Name:     ' + (f.name || '-'),
      'E-Mail:   ' + f.email,
      'Version:  ' + (f.version || '-'),
      'System:   ' + (f.os || '-'),
      'Sprache:  ' + f.lang,
      'Zeit:     ' + new Date().toISOString(),
      '',
      f.message,
    ].join('\n');

    MailApp.sendEmail({ to: TO, replyTo: f.email, subject: subject, body: body, name: SENDER_NAME });
    return json({ ok: true, ticket: ticket });
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: 'server' });
  }
}

// AK-YYMMDD-XXXXX, no ambiguous characters (0/O, 1/I/L).
function makeTicket() {
  const abc = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid());
  let s = '';
  for (let i = 0; i < 5; i++) s += abc[(bytes[i] + 256) % abc.length];
  return 'AK-' + Utilities.formatDate(new Date(), 'Europe/Berlin', 'yyMMdd') + '-' + s;
}

function underRateLimit() {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const cache = CacheService.getScriptCache();
    const key = 'n' + Math.floor(Date.now() / 3600000);
    const n = Number(cache.get(key) || 0);
    if (n >= MAX_PER_HOUR) return false;
    cache.put(key, String(n + 1), 3700);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function oneLine(s) { return s.replace(/\s+/g, ' ').trim(); }

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
