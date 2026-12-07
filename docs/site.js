// Fills in the latest release (version, date, direct asset links) and picks the download for the
// visitor's OS. Without JS or without the GitHub API, every link still points to releases/latest.
(() => {
  const ua = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|iPod/.test(ua);
  const linux = !mobile && /Linux|X11/.test(ua);
  if (mobile) document.documentElement.classList.add('is-mobile');

  const en = document.documentElement.lang === 'en';
  const primary = document.querySelector('[data-dl="primary"]');
  if (linux && primary) {
    primary.querySelector('[data-dl-label]').textContent = en ? 'Download for Linux' : 'Für Linux herunterladen';
    primary.querySelector('[data-dl-sub]').textContent = en ? 'AppImage, preview' : 'AppImage, Vorschau';
    document.querySelector('[data-dl-other]').textContent = en ? 'Windows and other options' : 'Windows und weitere Optionen';
  }

  const mb = n => (n / 1048576).toFixed(1).replace('.', en ? '.' : ',') + ' MB';
  fetch('https://api.github.com/repos/johann-beinsen/AnotherKeepass/releases/latest')
    .then(r => r.ok ? r.json() : Promise.reject(r.status))
    .then(rel => {
      const v = rel.tag_name.replace(/^v/, '');
      const date = new Date(rel.published_at).toLocaleDateString(en ? 'en-GB' : 'de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
      const assets = {
        win: rel.assets.find(a => /-setup\.exe$/i.test(a.name)),
        linux: rel.assets.find(a => /\.AppImage$/i.test(a.name)),
        deb: rel.assets.find(a => /\.deb$/i.test(a.name)),
        rpm: rel.assets.find(a => /\.rpm$/i.test(a.name)),
        flatpak: rel.assets.find(a => /\.flatpak$/i.test(a.name)),
      };
      for (const [os, a] of Object.entries(assets)) {
        if (!a) continue;
        document.querySelectorAll(`[data-asset="${os}"]`).forEach(el => { el.href = a.browser_download_url; });
        document.querySelectorAll(`[data-size="${os}"]`).forEach(el => { el.textContent = mb(a.size); });
        document.querySelectorAll(`[data-sig="${os}"]`).forEach(el => { el.href = a.browser_download_url + '.sig'; });
      }
      const mine = assets[linux ? 'linux' : 'win'];
      if (primary && mine) primary.href = mine.browser_download_url;
      document.querySelectorAll('[data-version-line]').forEach(el => { el.textContent = en ? `Version ${v} · free, GPL-3.0` : `Version ${v} · kostenlos, GPL-3.0`; });
      document.querySelectorAll('[data-version-big]').forEach(el => { el.textContent = en ? `Version ${v} of ${date}` : `Version ${v} vom ${date}`; });
    })
    .catch(() => {});
})();

// Support form (#support). Posts to the Apps Script web app in data-endpoint, which mails the
// message and returns a ticket number. With no endpoint set, falls back to a prepared mailto link.
(() => {
  const form = document.getElementById('support-form');
  if (!form) return;
  const en = document.documentElement.lang === 'en';
  const t = en ? {
    sending: 'Sending…', send: 'Send', email: 'Please enter a valid email address.',
    message: 'Please describe the issue in at least 50 characters.', min: n => `At least 50 characters (${n} so far).`, minOk: 'Enough detail. Thanks.', subject: 'Please give a short subject.',
    ok: 'Thanks, your message has arrived. Your ticket number:',
    okNote: 'Keep it for any follow-up. I usually reply within a few days.',
    mail: 'Your email program should open with the message. Please send it from there. Ticket number:',
    busy: 'Too many requests right now. Please try again later or write to',
    fail: 'Sending did not work. Please write to', copy: 'Copy', copied: 'Copied',
  } : {
    sending: 'Wird gesendet …', send: 'Absenden', email: 'Bitte gib eine gültige E-Mail-Adresse an.',
    message: 'Bitte beschreib das Problem in mindestens 50 Zeichen.', min: n => `Mindestens 50 Zeichen (bisher ${n}).`, minOk: 'Ausführlich genug, danke.', subject: 'Bitte gib einen kurzen Betreff an.',
    ok: 'Danke, deine Nachricht ist angekommen. Deine Ticketnummer:',
    okNote: 'Gib sie bei Rückfragen an. Ich antworte meist innerhalb weniger Tage.',
    mail: 'Dein Mailprogramm sollte sich mit der Nachricht öffnen. Bitte dort absenden. Ticketnummer:',
    busy: 'Gerade zu viele Anfragen. Bitte versuch es später noch einmal oder schreib an',
    fail: 'Das Senden hat nicht geklappt. Bitte schreib direkt an', copy: 'Kopieren', copied: 'Kopiert',
  };
  const status = form.querySelector('.support-status');
  const button = form.querySelector('button[type="submit"]');
  const to = form.dataset.mailto;
  const MIN = 50;
  const count = form.querySelector('[data-count]');
  form.elements.message.addEventListener('input', () => {
    const n = form.elements.message.value.trim().length;
    count.textContent = n >= MIN ? t.minOk : t.min(n);
  });

  const localTicket = () => {
    const abc = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
    const r = crypto.getRandomValues(new Uint8Array(5));
    const d = new Date();
    const ymd = String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    return 'AK-' + ymd + '-' + Array.from(r, b => abc[b % abc.length]).join('');
  };

  const show = (kind, text, { ticket, note, mail } = {}) => {
    status.className = 'support-status ' + kind;
    status.replaceChildren();
    const p = document.createElement('p');
    p.style.margin = '0';
    p.append(text + ' ');
    if (ticket) {
      p.append(document.createElement('br'));
      const code = document.createElement('span');
      code.className = 'ticket';
      code.textContent = ticket;
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = t.copy;
      copy.addEventListener('click', () => navigator.clipboard.writeText(ticket).then(() => { copy.textContent = t.copied; }));
      p.append(code, copy);
    } else if (mail) {
      const a = document.createElement('a');
      a.href = 'mailto:' + to;
      a.textContent = to;
      p.append(a, '.');
    }
    status.append(p);
    if (note) { const n = document.createElement('p'); n.style.margin = '6px 0 0'; n.textContent = note; status.append(n); }
  };

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const f = form.elements;
    f.email.setAttribute('aria-invalid', String(!f.email.checkValidity() || !f.email.value.trim()));
    f.message.setAttribute('aria-invalid', String(f.message.value.trim().length < MIN));
    f.subject.setAttribute('aria-invalid', String(!f.subject.value.trim()));
    if (f.subject.getAttribute('aria-invalid') === 'true') { show('err', t.subject); f.subject.focus(); return; }
    if (f.email.getAttribute('aria-invalid') === 'true') { show('err', t.email); f.email.focus(); return; }
    if (f.message.getAttribute('aria-invalid') === 'true') { show('err', t.message); f.message.focus(); return; }

    const data = new URLSearchParams(new FormData(form));
    data.set('lang', en ? 'en' : 'de');
    data.set('os', navigator.userAgentData?.platform || navigator.platform || '');

    if (!form.dataset.endpoint) {
      const ticket = localTicket();
      const topic = f.topic.options[f.topic.selectedIndex].text;
      const body = `${f.message.value.trim()}\n\n--\nTicket: ${ticket}\n${en ? 'Topic' : 'Thema'}: ${topic}\nVersion: ${f.version.value || '-'}\nSystem: ${data.get('os') || '-'}`;
      location.href = `mailto:${to}?subject=${encodeURIComponent(`AnotherKeepass-Support [${ticket}] ${topic}: ${f.subject.value.trim()}`)}&body=${encodeURIComponent(body)}`;
      show('ok', t.mail, { ticket });
      return;
    }

    button.disabled = true;
    button.textContent = t.sending;
    try {
      const r = await fetch(form.dataset.endpoint, { method: 'POST', body: data });
      const res = await r.json();
      if (res.ok) { form.reset(); count.textContent = t.min(0); show('ok', t.ok, { ticket: res.ticket, note: t.okNote }); }
      else if (res.error === 'email') { show('err', t.email); f.email.focus(); }
      else if (res.error === 'message') { show('err', t.message); f.message.focus(); }
      else show('err', res.error === 'busy' ? t.busy : t.fail, { mail: true });
    } catch {
      show('err', t.fail, { mail: true });
    } finally {
      button.disabled = false;
      button.textContent = t.send;
    }
  });
})();
