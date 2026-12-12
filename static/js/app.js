/* PulseHR phase one — single-page front end (vanilla JS, no CDN, CSP friendly).
 * Every value from the server is escaped with esc() before it reaches innerHTML. */
(() => {
  'use strict';

  // ------------------------------------------------------------------ helpers
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (v) => String(v ?? '').replace(/[&<>"'`]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const S = { user: null, csrf: null, org: null, office: null, pingTimer: null, tickers: [] };

  const getCookie = (n) => document.cookie.split('; ').find((c) => c.startsWith(n + '='))?.split('=')[1];
  const setCookie = (n, v, days) => {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${n}=${encodeURIComponent(v)}; Max-Age=${days * 86400}; Path=/; SameSite=Lax${secure}`;
  };

  const tzOpt = () => (S.org?.timezone ? { timeZone: S.org.timezone } : {});
  const money = (v) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(v || 0));
  const fmtDate = (iso) => (iso ? new Date(iso.length === 10 ? iso + 'T00:00:00' : iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', ...(iso.length === 10 ? {} : tzOpt()) }) : '—');
  const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', ...tzOpt() }) : '—');
  const fmtDT = (iso) => (iso ? `${fmtDate(iso)}, ${fmtTime(iso)}` : '—');
  const initials = (n) => esc((n || '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase());
  // <input type=datetime-local> works in the browser's zone; send an absolute ISO time to the server.
  const toLocalInput = (iso) => { const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const fromLocalInput = (v) => new Date(v).toISOString();
  // "Today" is the company's today (its time zone), not the browser's.
  const todayISO = () => new Date().toLocaleDateString('en-CA', tzOpt());
  const thisMonth = () => todayISO().slice(0, 7);
  const orgHour = () => Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, ...tzOpt() })) % 24;

  // ------------------------------------------------------------------ icons
  const P = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    wallet: '<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18"/><circle cx="16" cy="15" r="1.3"/>',
    check: '<path d="M20 6L9 17l-5-5"/>',
    tasks: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12l3 3 5-6"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c2.2 0 3.8 1.3 4.5 4"/>',
    map: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0119 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    cog: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
    logout: '<path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M18 6L6 18M6 6l12 12"/>',
    upload: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><path d="M17 8l-5-5-5 5"/><path d="M12 3v12"/>',
    file: '<path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9z"/><path d="M14 3v6h6"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
    pulse: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
    key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3L21 2M16 7l3 3M18 5l2 2"/>',
    print: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
    play: '<path d="M7 4l13 8-13 8z"/>',
    msg: '<path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>',
    bot: '<rect x="4" y="7" width="16" height="12" rx="4"/><path d="M12 3v4M9 12h.01M15 12h.01M9.5 16h5"/>',
    send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/>',
    building: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1"/>',
  };
  const icon = (n, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`;


  // ------------------------------------------------------------------ motion helpers
  const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = () => matchMedia('(pointer: fine)').matches;

  function shake(el) { if (!el) return; el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }

  // Scroll-reveal: elements with .reveal fade and slide in when they enter the viewport.
  let revealObs = null;
  function observeReveal(root = document) {
    const els = $$('.reveal:not(.in)', root);
    if (!('IntersectionObserver' in window) || reduceMotion()) { els.forEach((e) => e.classList.add('in')); return; }
    revealObs = revealObs || new IntersectionObserver((entries) => entries.forEach((en) => {
      if (en.isIntersecting) { en.target.classList.add('in'); revealObs.unobserve(en.target); }
    }), { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    els.forEach((e) => revealObs.observe(e));
  }

  // Confetti burst (pure DOM, no library).
  function confetti(x = innerWidth / 2, y = innerHeight / 3) {
    if (reduceMotion()) return;
    const colors = ['#5b5bf7', '#8b5cf6', '#ec4899', '#14b8a6', '#f59e0b', '#10b981'];
    const box = document.createElement('div');
    box.className = 'confetti';
    for (let i = 0; i < 70; i++) {
      const p = document.createElement('i');
      const a = Math.random() * Math.PI * 2; const v = 120 + Math.random() * 260;
      p.style.left = `${x}px`; p.style.top = `${y}px`;
      p.style.background = colors[i % colors.length];
      p.style.setProperty('--dx', `${Math.cos(a) * v}px`);
      p.style.setProperty('--dy', `${Math.sin(a) * v - 140}px`);
      p.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
      p.style.animationDelay = `${Math.random() * 80}ms`;
      if (i % 3 === 0) p.style.borderRadius = '50%';
      box.appendChild(p);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 1700);
  }
  const confettiAt = (el) => { const r = el?.getBoundingClientRect(); if (r) confetti(r.left + r.width / 2, r.top + r.height / 2); else confetti(); };

  // Spotlight glow, gentle 3D tilt and magnetic buttons (mouse users only).
  document.addEventListener('pointermove', (e) => {
    if (!finePointer() || reduceMotion()) return;
    const card = e.target.closest('.card');
    if (card) {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - r.left}px`);
      card.style.setProperty('--my', `${e.clientY - r.top}px`);
      if (card.classList.contains('tilt') || card.classList.contains('stat')) {
        const rx = ((e.clientY - r.top) / r.height - 0.5) * -6; const ry = ((e.clientX - r.left) / r.width - 0.5) * 6;
        card.style.transform = `perspective(800px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-4px)`;
      }
    }
    const mag = e.target.closest('.magnetic');
    if (mag) {
      const r = mag.getBoundingClientRect();
      mag.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.18}px, ${(e.clientY - r.top - r.height / 2) * 0.25}px)`;
    }
  }, { passive: true });
  document.addEventListener('pointerout', (e) => {
    const t = e.target.closest?.('.tilt, .stat, .magnetic');
    if (t && !t.contains(e.relatedTarget)) t.style.transform = '';
  });

  // Thin progress bar at the top while requests are in flight.
  let pending = 0;
  function loadingBar(delta) {
    pending = Math.max(0, pending + delta);
    let bar = $('#load-bar');
    if (!bar) { bar = document.createElement('div'); bar.id = 'load-bar'; document.body.appendChild(bar); }
    if (pending > 0) bar.className = 'run';
    else { bar.className = 'done'; setTimeout(() => { if (!pending) bar.className = ''; }, 400); }
  }

  // ------------------------------------------------------------------ theme
  const applyTheme = (t) => { document.documentElement.dataset.theme = t; };
  applyTheme(getCookie('hrms_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const toggleTheme = (ev) => {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    const btn = ev?.currentTarget?.getBoundingClientRect?.();
    if (document.startViewTransition && !reduceMotion() && btn) {
      document.documentElement.style.setProperty('--vx', `${btn.left + btn.width / 2}px`);
      document.documentElement.style.setProperty('--vy', `${btn.top + btn.height / 2}px`);
      document.startViewTransition(() => applyTheme(t));
    } else applyTheme(t);
    if (getCookie('hrms_consent') === 'all') setCookie('hrms_theme', t, 180);
    $$('.theme-btn').forEach((b) => { b.innerHTML = icon(t === 'dark' ? 'sun' : 'moon'); });
  };

  // ------------------------------------------------------------------ API
  async function api(path, { method = 'GET', body, form } = {}) {
    const opts = { method, headers: {}, credentials: 'same-origin' };
    if (method !== 'GET') opts.headers['X-CSRF-Token'] = S.csrf || '';
    if (form) opts.body = form;
    else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    let r;
    loadingBar(1);
    try { r = await fetch(path, opts); } catch { throw new Error('Network error. Check your connection.'); } finally { loadingBar(-1); }
    let data = null;
    try { data = await r.json(); } catch { /* empty */ }
    if (!r.ok) {
      const err = new Error((data && data.detail) || `Request failed (${r.status})`);
      err.status = r.status;
      if (r.status === 401 && !path.startsWith('/api/auth/')) { S.user = null; stopPinger(); go('#/login'); }
      if (r.status === 403 && String(err.message).includes('temporary password')) go('#/change-password');
      throw err;
    }
    return data;
  }
  const setSession = (d) => { if (d.user) S.user = d.user; if (d.csrf_token) S.csrf = d.csrf_token; if (d.org) S.org = d.org; if (d.office) S.office = d.office; };

  // ------------------------------------------------------------------ UI primitives
  function toast(msg, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    const ms = type === 'error' ? 5200 : 3400;
    el.innerHTML = `<span class="t-ico">${icon(type === 'error' ? 'alert' : type === 'success' ? 'check' : 'pulse', 16)}</span><div>${esc(msg)}</div><span class="t-bar" style="animation-duration:${ms}ms"></span>`;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, ms);
  }

  function modal({ title, body, wide = false, foot = '' }) {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
    const close = () => { wrap.classList.add('closing'); setTimeout(() => wrap.remove(), 200); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(wrap);
    setTimeout(() => $('input, textarea, select', wrap)?.focus(), 60);
    return { el: wrap, close };
  }

  function confirmBox(title, text, okLabel = 'Confirm', danger = false) {
    return new Promise((resolve) => {
      const m = modal({ title, body: `<p class="muted">${esc(text)}</p>`,
        foot: `<button class="btn ghost" data-close>Cancel</button><button class="btn ${danger ? 'danger' : ''}" data-ok>${esc(okLabel)}</button>` });
      let answered = false;
      $('[data-ok]', m.el).onclick = () => { answered = true; m.close(); resolve(true); };
      m.el.addEventListener('click', (e) => { if (!answered && (e.target === m.el || e.target.closest('[data-close]'))) resolve(false); });
    });
  }

  async function busy(btn, fn) {
    if (btn) { btn.classList.add('loading'); btn.disabled = true; }
    try { return await fn(); } catch (e) { toast(e.message, 'error'); shake(btn?.closest('form, .modal')); return undefined; }
    finally { if (btn) { btn.classList.remove('loading'); btn.disabled = false; } }
  }

  function countUp(root = document) {
    $$('[data-count]', root).forEach((el) => {
      const target = Number(el.dataset.count || 0);
      const isMoney = el.dataset.fmt === 'money';
      const dec = Number(el.dataset.dec || 0);
      const start = performance.now();
      const dur = 1100;
      const step = (t) => {
        const k = Math.min(1, (t - start) / dur);
        const v = target * (1 - Math.pow(1 - k, 3));
        el.textContent = isMoney ? money(v) : v.toFixed(dec);
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    // animate bars & rings after paint
    requestAnimationFrame(() => setTimeout(() => {
      $$('[data-w]', root).forEach((el) => { el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.w)))}%`; });
      $$('.ring .bar', root).forEach((c) => { c.style.strokeDashoffset = c.dataset.offset; });
    }, 60));
  }

  const ring = (pct, label, sub) => {
    const r = 54; const c = 2 * Math.PI * r; const off = c * (1 - Math.max(0, Math.min(100, pct)) / 100);
    return `<div class="ring"><svg width="130" height="130" viewBox="0 0 130 130"><circle class="track" cx="65" cy="65" r="${r}"/>
      <circle class="bar" cx="65" cy="65" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${c}" data-offset="${off}"/></svg>
      <div class="label"><div>${label}<small>${esc(sub)}</small></div></div></div>`;
  };

  const statusBadge = (st) => ({
    present: '<span class="badge b-green">Present</span>', working: '<span class="badge b-blue">Working</span>',
    half_day: '<span class="badge b-amber">Half day</span>', missed_checkout: '<span class="badge b-amber">No check-out</span>',
    short: '<span class="badge b-red">Short hours</span>', absent: '<span class="badge b-red">Absent</span>',
  }[st] || '<span class="badge b-gray">Not checked in</span>');

  const skeleton = (n = 3) => `<div class="stats">${'<div class="skeleton sk-card"></div>'.repeat(n)}</div><div class="skeleton" style="height:260px"></div>`;
  const empty = (ic, title, text = '') => `<div class="empty"><div class="ico">${icon(ic, 30)}</div><h4>${esc(title)}</h4><p class="small">${esc(text)}</p></div>`;
  const mapsLink = (lat, lng) => `https://www.openstreetmap.org/?mlat=${Number(lat)}&mlon=${Number(lng)}#map=17/${Number(lat)}/${Number(lng)}`;
  const distTxt = (d) => (d == null ? '' : d < 1000 ? `${Math.round(d)} m from office` : `${(d / 1000).toFixed(1)} km from office`);

  // ripple on every button
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.btn');
    if (!b) return;
    const rect = b.getBoundingClientRect();
    const s = document.createElement('span');
    const size = Math.max(rect.width, rect.height);
    s.className = 'ripple';
    s.style.width = s.style.height = `${size}px`;
    s.style.left = `${e.clientX - rect.left - size / 2}px`;
    s.style.top = `${e.clientY - rect.top - size / 2}px`;
    b.appendChild(s);
    setTimeout(() => s.remove(), 600);
  });

  // ------------------------------------------------------------------ geolocation + office-hours pinger
  function getLocation() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('This device does not support location.'));
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
        (err) => reject(new Error(err.code === 1 ? 'Location permission denied. Allow location for this site to mark attendance.' : 'Could not get your location. Try again near a window or with GPS on.')),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
      );
    });
  }

  function stopPinger() { if (S.pingTimer) clearInterval(S.pingTimer); S.pingTimer = null; updateLiveChip(); }
  function startPinger(minutes) {
    stopPinger();
    const send = async () => {
      try {
        const loc = await getLocation();
        const r = await api('/api/attendance/ping', { method: 'POST', body: loc });
        if (!r.accepted) stopPinger();
      } catch { /* silent: next tick will retry */ }
    };
    S.pingTimer = setInterval(send, Math.max(5, minutes || 15) * 60000);
    updateLiveChip();
  }
  function updateLiveChip() {
    const el = $('#live-chip');
    if (el) el.classList.toggle('hidden', !S.pingTimer);
  }
  function syncPinger(att) {
    if (S.user?.role !== 'employee') return;
    const on = att?.today && !att.today.check_out_at && att.office?.in_office_hours;
    if (on && !S.pingTimer) startPinger(att.ping_interval_minutes);
    if (!on && S.pingTimer) stopPinger();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.pingTimer) {
      getLocation().then((loc) => api('/api/attendance/ping', { method: 'POST', body: loc })).catch(() => {});
    }
  });

  // ------------------------------------------------------------------ router
  const PUBLIC = new Set(['', 'login', 'signup']);
  const go = (h) => { if (location.hash !== h) location.hash = h; else render(); };
  const parseHash = () => { const [name = '', param] = location.hash.replace(/^#\/?/, '').split('/'); return { name, param }; };

  const NAV = {
    employee: [['dashboard', 'Dashboard', 'home'], ['attendance', 'Attendance', 'clock'], ['salary', 'Salary', 'wallet'], ['tasks', 'My tasks', 'tasks'], ['profile', 'Profile', 'user']],
    hr: [['dashboard', 'Dashboard', 'home'], ['employees', 'Employees', 'users'], ['team-attendance', 'Attendance', 'map'], ['payroll', 'Payroll', 'wallet'], ['hr-tasks', 'Tasks', 'tasks'], ['settings', 'Settings', 'cog'], ['hr-team', 'HR team', 'shield']],
  };
  const TITLES = { dashboard: 'Dashboard', attendance: 'My attendance', salary: 'My salary', tasks: 'My tasks', profile: 'Profile',
    employees: 'Employees', employee: 'Employee', 'team-attendance': 'Team attendance', payroll: 'Payroll', 'hr-tasks': 'Team tasks',
    settings: 'Company settings', 'hr-team': 'HR team', 'change-password': 'Change password' };

  async function render() {
    S.tickers.forEach(clearInterval); S.tickers = [];
    const { name, param } = parseHash();
    if (S.user === null && !PUBLIC.has(name) && !S.booted) return;
    if (!S.user && !PUBLIC.has(name)) return go('#/login');
    if (S.user && (name === 'login' || name === 'signup')) return go('#/dashboard');
    if (S.user?.must_change_password && name !== 'change-password' && !PUBLIC.has(name)) return go('#/change-password');
    if (PUBLIC.has(name) || name === 'change-password') {
      document.body.classList.remove('in-app');
      document.body.classList.add('public');
      unmountChat();
      const view = { '': viewLanding, login: viewLogin, signup: viewSignup, 'change-password': viewChangePassword }[name];
      return view();
    }
    const allowed = NAV[S.user.role].map((n) => n[0]).concat(S.user.role === 'hr' ? ['employee'] : []);
    if (!allowed.includes(name)) return go('#/dashboard');
    document.body.classList.remove('public');
    shell(name);
    const v = $('#view');
    v.onclick = null;
    v.innerHTML = skeleton();
    const views = { dashboard: S.user.role === 'hr' ? viewHRDashboard : viewEmpDashboard, attendance: viewAttendance, salary: viewSalary,
      tasks: viewTasks, profile: viewProfile, employees: viewEmployees, employee: viewEmployee, 'team-attendance': viewTeamAttendance,
      payroll: viewPayroll, 'hr-tasks': viewHRTasks, settings: viewSettings, 'hr-team': viewHRTeam };
    try { await views[name](v, param); } catch (e) { if (e.status !== 401) v.innerHTML = empty('alert', 'Could not load this page', e.message); }
    v.classList.remove('page-enter'); void v.offsetWidth; v.classList.add('page-enter');
    countUp(v); observeReveal(v);
  }
  window.addEventListener('hashchange', render);

  // ------------------------------------------------------------------ shell
  function shell(active) {
    const items = NAV[S.user.role];
    if (!$('#shell')) {
      $('#app').innerHTML = `<div class="shell" id="shell">
        <aside class="sidebar"><a class="logo" href="#/dashboard"><span class="logo-mark">${icon('pulse')}</span>PulseHR</a>
          <div id="side-nav"></div><div class="spacer"></div>
          <div class="me-chip"><div class="avatar">${initials(S.user.full_name)}</div>
            <div style="min-width:0"><div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(S.user.full_name)}</div>
            <div class="small muted">${S.user.role === 'hr' ? 'HR' : esc(S.user.designation || 'Employee')}</div></div></div>
          <button class="btn ghost block" id="logout-btn" style="margin-top:.6em">${icon('logout', 18)} Sign out</button>
        </aside>
        <main class="main"><div class="topbar"><div><div class="small muted" id="company-name">${esc(S.org?.company_name || '')}</div><h1 id="page-title"></h1></div>
          <div class="actions"><span class="live-chip hidden" id="live-chip" title="Your location is shared with HR while you are checked in during office hours"><span class="dot"></span>Location on</span>
          <button class="icon-btn theme-btn" aria-label="Toggle theme">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button>
          ${S.user.role === 'hr' ? `<a class="icon-btn mobile-only" href="#/settings" aria-label="Settings">${icon('cog')}</a><a class="icon-btn mobile-only" href="#/hr-team" aria-label="HR team">${icon('shield')}</a>` : ''}
          <button class="icon-btn" id="logout-top" aria-label="Sign out">${icon('logout')}</button></div></div>
          <div id="view"></div></main>
        <nav class="bottom-nav" id="bottom-nav"></nav></div>`;
      $('.theme-btn').onclick = toggleTheme;
      const logout = async () => { try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ } S.user = null; S.csrf = null; stopPinger(); unmountChat(); toast('Signed out', 'success'); go('#/'); };
      $('#logout-btn').onclick = logout;
      $('#logout-top').onclick = logout;
      maybeCookieBanner();
      if (S.user.role === 'employee') mountChat();
    }
    $('#side-nav').innerHTML = items.map(([k, l, i], n) => `<a style="--n:${n}" class="nav-item ${k === active || (active === 'employee' && k === 'employees') ? 'active' : ''}" href="#/${k}">${icon(i)}<span>${l}</span></a>`).join('');
    $('#bottom-nav').innerHTML = items.slice(0, 5).map(([k, l, i]) => `<a class="${k === active || (active === 'employee' && k === 'employees') ? 'active' : ''}" href="#/${k}">${icon(i, 22)}<span>${l}</span></a>`).join('');
    $('#page-title').textContent = TITLES[active] || '';
    updateLiveChip();
  }

  // Cookie consent: shown on the first page after signing in.
  function maybeCookieBanner() {
    if (getCookie('hrms_consent')) return;
    const el = document.createElement('div');
    el.className = 'cookie card';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Cookie preferences');
    el.innerHTML = `<div class="ico" aria-hidden="true">🍪</div><div style="flex:1"><strong>We use cookies to keep you signed in securely</strong>
      <p class="small muted" style="margin:.3em 0 0">An essential, encrypted-in-transit session cookie (HttpOnly, Secure, SameSite) keeps you logged in and cannot be read by scripts.
      With your consent we also remember preferences such as dark mode. No advertising or tracking cookies.</p></div>
      <div class="row" style="flex-wrap:nowrap"><button class="btn ghost sm" data-c="essential">Essential only</button><button class="btn sm" data-c="all">Accept all</button></div>`;
    document.body.appendChild(el);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-c]');
      if (!b) return;
      setCookie('hrms_consent', b.dataset.c, 180);
      if (b.dataset.c === 'all') setCookie('hrms_theme', document.documentElement.dataset.theme, 180);
      el.classList.add('out');
      setTimeout(() => el.remove(), 350);
      toast(b.dataset.c === 'all' ? 'Preferences saved. Thanks!' : 'Only essential cookies will be used.', 'success');
    });
  }

  // ------------------------------------------------------------------ public pages
  function publicNav() {
    return `<nav class="public-nav pro-nav"><a class="logo" href="#/"><span class="logo-mark">${icon('pulse')}</span>PulseHR</a>
      <div class="nav-links"><a href="#/" data-scroll="features">Features</a><a href="#/" data-scroll="how">How it works</a><a href="#/" data-scroll="security">Security</a></div>
      <div class="row"><button class="icon-btn theme-btn" aria-label="Toggle theme">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button>
      <a class="btn ghost sm-hide" href="#/login">Sign in</a><a class="btn" href="#/signup">Get started</a></div></nav>`;
  }
  function bindPublic() {
    $$('.theme-btn').forEach((b) => { b.onclick = toggleTheme; });
    $$('[data-scroll]').forEach((a) => {
      a.onclick = (e) => {
        e.preventDefault();
        const go2 = () => document.getElementById(a.dataset.scroll)?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
        if (parseHash().name !== '') { location.hash = '#/'; setTimeout(go2, 350); } else go2();
      };
    });
  }

  // Product preview: an outline of the dashboard, with no data in it.
  function productPreview() {
    const tile = (ic, label) => `<div class="pv-tile"><span class="pv-ico">${icon(ic, 16)}</span><span class="pv-label">${label}</span><span class="pv-bar w60"></span></div>`;
    return `<div class="preview" aria-hidden="true"><div class="pv-chrome"><i></i><i></i><i></i><span class="pv-url">${icon('lock', 12)} your-company.onrender.com</span></div>
      <div class="pv-body"><div class="pv-side">${['home', 'users', 'map', 'wallet', 'tasks', 'cog'].map((i, k) => `<span class="${k === 0 ? 'on' : ''}">${icon(i, 16)}</span>`).join('')}</div>
        <div class="pv-main"><div class="pv-top"><span class="pv-bar w30 dark"></span><span class="pv-pill"></span></div>
          <div class="pv-tiles">${tile('users', 'Employees')}${tile('check', 'Checked in')}${tile('alert', 'Late today')}${tile('tasks', 'Open tasks')}</div>
          <div class="pv-row"><div class="pv-chart"><span class="pv-label">Check-ins this week</span>
            <svg viewBox="0 0 300 90" preserveAspectRatio="none"><path class="pv-area" d="M0 80 C40 70 60 40 100 46 S170 70 200 38 S260 18 300 24 V90 H0 Z"/><path class="pv-line" d="M0 80 C40 70 60 40 100 46 S170 70 200 38 S260 18 300 24"/></svg></div>
            <div class="pv-ring"><svg viewBox="0 0 60 60"><circle cx="30" cy="30" r="24"/><circle class="arc" cx="30" cy="30" r="24"/></svg><span class="pv-label">Attendance</span></div></div>
          <div class="pv-table">${[70, 55, 62].map((w) => `<div class="pv-tr"><span class="pv-av"></span><span class="pv-bar" style="width:${w}%"></span><span class="pv-chip"></span></div>`).join('')}</div>
        </div></div></div>`;
  }

  function viewLanding() {
    const roleCard = (ic, title, items) => `<div class="card role-card reveal"><div class="role-head"><span class="role-ico">${icon(ic, 22)}</span><h3>${title}</h3></div>
      <ul class="checklist">${items.map((t) => `<li>${icon('check', 16)}<span>${t}</span></li>`).join('')}</ul></div>`;
    $('#app').innerHTML = `${publicNav()}
      <section class="hero pro-hero"><div class="stagger">
        <span class="eyebrow"><span class="dot"></span>HR management · Web app</span>
        <h1>HR, attendance and payroll in <span class="grad-text">one secure place</span></h1>
        <p class="lead">Give every employee a login, record attendance with location during office hours, calculate salary from attendance, and track work with proof of completion.</p>
        <div class="hero-cta"><a class="btn" href="#/signup">Create your company ${icon('send', 16)}</a><a class="btn ghost" href="#/login">Sign in</a></div>
        <div class="trust">${[['shield', 'Encrypted passwords'], ['lock', 'Secure sessions'], ['map', 'Location only in office hours']].map(([i, t]) => `<span>${icon(i, 16)}${t}</span>`).join('')}</div>
      </div><div class="hero-preview">${productPreview()}</div></section>

      <section class="section" id="features"><div class="section-head reveal"><span class="kicker">Features</span><h2>Built for HR teams and their employees</h2>
        <p class="muted">Two roles, one system. Each person sees exactly what they need.</p></div>
        <div class="cols even role-grid">
          ${roleCard('shield', 'For HR', ['Create the company account and add more HR users', 'Add employees and issue login IDs with one-time passwords', 'See who checked in, who is late and where they checked in from', 'Set each employee\'s salary components: Basic, HRA, allowances, PF, tax', 'Monthly payroll summary and printable payslips', 'Review every task, open evidence files and leave comments', 'Set office hours, working days and an optional office radius'])}
          ${roleCard('user', 'For employees', ['Check in and out with location during office hours', 'Attendance calendar with present, half, late and absent days', 'Salary for the month, calculated from attendance', 'Create tasks with deadlines and priorities', 'Mark tasks complete with evidence files', 'Ask the assistant about their own attendance, pay and tasks', 'Works in any browser, on desktop or phone'])}
        </div>
        <div class="features pro-features">
        ${[['map', 'Location attendance', 'GPS check-in and check-out, limited to office hours, with distance from the office.'],
          ['wallet', 'Attendance-based salary', 'Components per employee, prorated by paid days, visible to HR and the employee.'],
          ['tasks', 'Tasks with evidence', 'Deadlines, priorities, on-time tracking and file uploads as proof of work.'],
          ['bot', 'Employee assistant', 'A chat assistant that answers from the employee\'s own records only.'],
          ['chart', 'Live HR dashboard', 'Today\'s check-ins, late arrivals, open and overdue tasks at a glance.'],
          ['key', 'Controlled access', 'HR issues every login. Employees set their own password on first sign-in.']]
          .map(([i, t, d], k) => `<div class="card feature pro-feature reveal" style="--d:${(k % 3) * 80}ms"><div class="f-ico">${icon(i, 20)}</div><h3>${t}</h3><p class="muted small">${d}</p></div>`).join('')}
        </div></section>

      <section class="section" id="how"><div class="section-head reveal"><span class="kicker">How it works</span><h2>Ready in three steps</h2></div>
        <div class="steps pro-steps">
          ${[['HR creates the company', 'Sign up as HR, then set office hours, working days and the office location.'],
            ['HR adds employees', 'Enter each employee with their salary components and share the login details.'],
            ['Employees start working', 'They check in, manage tasks and see their attendance and pay as it happens.']]
            .map(([t, d], k) => `<div class="pro-step reveal" style="--d:${k * 100}ms"><span class="step-num">${k + 1}</span><h3>${t}</h3><p class="muted small">${d}</p></div>`).join('')}
        </div></section>

      <section class="section" id="security"><div class="security-band reveal"><div><span class="kicker light">Security</span><h2>Secure by default</h2>
          <p>Built for personal data such as salaries and locations.</p></div>
        <ul class="checklist light">${['Passwords hashed with bcrypt, never stored in plain text', 'HttpOnly, Secure session cookies with automatic expiry', 'CSRF protection, rate limiting and account lockout', 'Role-based access: employees only ever see their own data', 'Uploaded files checked by type and size', 'Encrypted connection to the database (TLS)']
          .map((t) => `<li>${icon('check', 16)}<span>${t}</span></li>`).join('')}</ul></div></section>

      <section class="section"><div class="cta-band pro-cta reveal"><div><h2>Set up your company today</h2><p>Your workspace starts empty. Add your team and you're live.</p></div>
        <div class="row"><a class="btn light" href="#/signup">Create HR account</a><a class="btn outline-light" href="#/login">Sign in</a></div></div></section>
      <footer class="pro-footer"><div class="logo"><span class="logo-mark">${icon('pulse')}</span>PulseHR</div>
        <span class="muted small">Attendance · Payroll · Tasks</span><span class="muted small">© ${new Date().getFullYear()} PulseHR. All rights reserved.</span></footer>`;
    bindPublic();
    observeReveal();
  }

  function pwField(id, label, auto) {
    return `<div class="field"><label for="${id}">${label}</label><div class="pw-wrap with-ico"><span class="in-ico">${icon('lock', 18)}</span><input class="input" id="${id}" type="password" autocomplete="${auto}" required maxlength="64">
      <button type="button" data-eye="${id}" aria-label="Show password">${icon('eye', 18)}</button></div></div>`;
  }
  const textField = (id, label, ic, extra = '') => `<div class="field"><label for="${id}">${label}</label><div class="with-ico"><span class="in-ico">${icon(ic, 18)}</span><input class="input" id="${id}" ${extra}></div></div>`;
  function bindEyes(root = document) { $$('[data-eye]', root).forEach((b) => { b.onclick = () => { const i = $('#' + b.dataset.eye); i.type = i.type === 'password' ? 'text' : 'password'; b.classList.toggle('on'); }; }); }

  function authShell(title, text, form) {
    return `<div class="auth-pro">
      <aside class="auth-panel" aria-hidden="true"><div class="auth-grid"></div>
        <a class="logo light" href="#/"><span class="logo-mark">${icon('pulse')}</span>PulseHR</a>
        <div class="auth-copy"><h2>${esc(title)}</h2><p>${esc(text)}</p>
          <ul class="checklist light">${['Attendance with location during office hours', 'Salary calculated from attendance', 'Tasks with deadlines and proof of completion', 'A personal assistant for every employee']
            .map((t, k) => `<li style="--d:${200 + k * 90}ms">${icon('check', 16)}<span>${t}</span></li>`).join('')}</ul></div>
        <div class="auth-foot">${icon('shield', 16)} Encrypted sessions. Passwords are never stored in plain text.</div></aside>
      <main class="auth-side"><div class="auth-top"><a class="logo mobile-logo" href="#/"><span class="logo-mark">${icon('pulse')}</span>PulseHR</a>
        <div class="row"><button class="icon-btn theme-btn" aria-label="Toggle theme">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button><a class="btn ghost sm" href="#/">${icon('home', 16)} Home</a></div></div>
        <div class="auth-form-wrap">${form}</div>
        <p class="auth-legal small muted">By signing in you agree to your company's HR and privacy policies.</p></main></div>`;
  }

  function viewLogin() {
    $('#app').innerHTML = authShell('Welcome back', 'Sign in to manage attendance, salary and tasks for your company.', `<form class="card auth-card page-enter spot" id="login-form" novalidate>
      <div class="logo-mark auth-badge">${icon('lock', 26)}</div>
      <h2>Sign in to your account</h2><p class="muted">Employees: use the login ID and password from HR. HR: use your work email.</p>
      ${textField('l-id', 'Login ID or email', 'user', 'autocomplete="username" required maxlength="255" autofocus')}
      ${pwField('l-pw', 'Password', 'current-password')}
      <button class="btn block btn-shine" type="submit">Sign in</button>
      <p class="small muted" style="margin-top:1.2em;text-align:center">New company? <a href="#/signup">Create the HR account</a></p></form>`);
    bindPublic(); bindEyes();
    $('#login-form').onsubmit = (e) => {
      e.preventDefault();
      busy($('button[type=submit]', e.target), async () => {
        const d = await api('/api/auth/login', { method: 'POST', body: { login_id: $('#l-id').value, password: $('#l-pw').value } });
        setSession(d); await loadMe();
        toast(`Welcome, ${S.user.full_name.split(' ')[0]}!`, 'success');
        go(S.user.must_change_password ? '#/change-password' : '#/dashboard');
      });
    };
  }

  async function viewSignup() {
    $('#app').innerHTML = authShell('Create your company', 'You will be the first HR. Add your team right after.', '<div class="card auth-card skeleton" style="height:520px"></div>');
    bindPublic();
    let st = { signup_open: true, code_required: false, first_hr_pending: true };
    try { st = await api('/api/auth/signup-status'); } catch { /* show form anyway */ }
    const wrap = $('.auth-form-wrap');
    if (!st.signup_open) {
      wrap.innerHTML = `<div class="card auth-card page-enter">${empty('lock', 'HR signup is closed', 'This company already has an HR account. Ask your HR to create an account for you.')}<a class="btn block" href="#/login">Go to sign in</a></div>`;
      return;
    }
    wrap.innerHTML = `<form class="card auth-card page-enter spot" id="su-form" novalidate>
      <div class="logo-mark auth-badge">${icon('building', 26)}</div>
      <h2>Create HR account</h2><p class="muted">${st.first_hr_pending ? 'Set up your company. You will be its first HR.' : 'Join as an additional HR using the signup code.'}</p>
      ${textField('s-co', 'Company name', 'building', 'required maxlength="120"')}
      ${textField('s-name', 'Your full name', 'user', 'required maxlength="120" autocomplete="name"')}
      ${textField('s-email', 'Work email (your login)', 'msg', 'type="email" required maxlength="255" autocomplete="email"')}
      ${pwField('s-pw', 'Password (8+ characters, a letter and a number)', 'new-password')}
      <div class="progress meter"><i id="pw-meter"></i></div>
      ${st.code_required ? textField('s-code', 'HR signup code', 'key', 'required maxlength="128" autocomplete="off"') : ''}
      <button class="btn block btn-shine" type="submit">Create account</button>
      <p class="small muted" style="margin-top:1.2em;text-align:center">Already registered? <a href="#/login">Sign in</a></p></form>`;
    bindEyes(); bindMeter('#s-pw');
    $('#su-form').onsubmit = (e) => {
      e.preventDefault();
      busy($('button[type=submit]', e.target), async () => {
        const d = await api('/api/auth/hr-signup', { method: 'POST', body: {
          company_name: $('#s-co').value, full_name: $('#s-name').value, email: $('#s-email').value,
          password: $('#s-pw').value, signup_code: $('#s-code')?.value || '' } });
        setSession(d); await loadMe();
        confetti();
        toast('HR account created. Next: set office hours, then add employees.', 'success');
        go('#/settings');
      });
    };
  }

  function bindMeter(sel) {
    const input = $(sel); const bar = $('#pw-meter');
    if (!input || !bar) return;
    input.addEventListener('input', () => {
      const v = input.value; let s = 0;
      if (v.length >= 8) s += 25; if (/[A-Z]/.test(v) && /[a-z]/.test(v)) s += 25; if (/\d/.test(v)) s += 25; if (/[^A-Za-z0-9]/.test(v) || v.length >= 12) s += 25;
      bar.style.width = s + '%';
      bar.dataset.level = s <= 25 ? 'weak' : s <= 50 ? 'fair' : s <= 75 ? 'good' : 'strong';
    });
  }

  function viewChangePassword() {
    const forced = S.user?.must_change_password;
    $('#app').innerHTML = authShell(forced ? 'Almost there' : 'Keep it safe', forced ? 'Choose your own password to finish setting up your account.' : 'A new password signs you out on other devices.',
      `<form class="card auth-card page-enter spot" id="cp-form" novalidate>
      <div class="logo-mark auth-badge">${icon('key', 26)}</div>
      <h2>${forced ? 'Set your own password' : 'Change password'}</h2>
      <p class="muted">${forced ? 'You signed in with a temporary password from HR. Choose a new one to continue.' : 'You will be signed out of other devices.'}</p>
      ${pwField('cp-cur', forced ? 'Temporary password' : 'Current password', 'current-password')}
      ${pwField('cp-new', 'New password', 'new-password')}
      <div class="progress meter"><i id="pw-meter"></i></div>
      ${pwField('cp-new2', 'Repeat new password', 'new-password')}
      <button class="btn block btn-shine" type="submit">Save password</button>
      ${forced ? '' : '<a class="btn ghost block" style="margin-top:.6em" href="#/profile">Cancel</a>'}</form>`);
    bindPublic(); bindEyes(); bindMeter('#cp-new');
    $('#cp-form').onsubmit = (e) => {
      e.preventDefault();
      if ($('#cp-new').value !== $('#cp-new2').value) { shake(e.target); return toast('The new passwords do not match.', 'error'); }
      busy($('button[type=submit]', e.target), async () => {
        const d = await api('/api/auth/change-password', { method: 'POST', body: { current_password: $('#cp-cur').value, new_password: $('#cp-new').value } });
        setSession(d); toast('Password updated.', 'success'); go('#/dashboard');
      });
    };
  }

  // ------------------------------------------------------------------ employee: check-in widget
  function checkinCard(att) {
    const t = att.today; const o = att.office;
    let state = 'in'; let label = 'Check in'; let disabled = false; let hint = '';
    if (t && t.check_out_at) { state = 'done'; label = 'Day complete'; disabled = true; hint = `Worked ${t.hours ?? 0} h today.`; }
    else if (t) { state = 'out'; label = 'Check out'; hint = `Checked in at ${fmtTime(t.check_in_at)}${t.is_late ? ' (late)' : ''}.`; }
    else if (!o.is_working_day) { disabled = true; label = 'Day off'; hint = 'Today is not a working day.'; }
    else if (!o.checkin_open) { disabled = true; label = 'Closed'; hint = `Check-in opens at ${fmtTime(o.checkin_opens)} and closes at ${fmtTime(o.office_end)}.`; }
    else hint = `Office hours ${fmtTime(o.office_start)} – ${fmtTime(o.office_end)}. Your location is recorded.`;
    return `<div class="card checkin"><button class="punch ${state === 'out' ? 'out' : state === 'done' ? 'done' : ''}" id="punch" ${disabled ? 'disabled' : ''} data-state="${state}">
        <span>${icon(state === 'done' ? 'check' : state === 'out' ? 'logout' : 'map', 30)}${label}</span></button>
      <div><div class="muted small">${new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', ...tzOpt() })}</div>
        <div class="clock" id="clock">--:--:--</div><p class="muted" style="margin:.2em 0 .8em">${esc(hint)}</p>
        <div class="row">${t ? statusBadge(t.status) : ''}${t?.in_location?.distance_m != null ? `<span class="badge b-gray">${esc(distTxt(t.in_location.distance_m))}</span>` : ''}
        ${t && !t.check_out_at && o.in_office_hours ? '<span class="badge b-green">Sharing location with HR during office hours</span>' : ''}</div></div></div>`;
  }
  function bindCheckin(root, att, reload) {
    const tick = () => { const c = $('#clock', root); if (c) c.textContent = new Date().toLocaleTimeString('en-IN', { hour12: false, ...tzOpt() }); };
    tick(); S.tickers.push(setInterval(tick, 1000));
    const b = $('#punch', root);
    if (!b || b.disabled) return;
    b.onclick = async () => {
      const out = b.dataset.state === 'out';
      if (out && !(await confirmBox('Check out now?', 'This ends your working day. You cannot check in again today.', 'Check out'))) return;
      b.disabled = true; b.querySelector('span').innerHTML = `${icon('map', 30)}Locating…`;
      try {
        const loc = await getLocation();
        await api(`/api/attendance/${out ? 'check-out' : 'check-in'}`, { method: 'POST', body: loc });
        toast(out ? 'Checked out. See you tomorrow!' : 'Checked in. Have a great day!', 'success');
        confettiAt(b);
        if (out) stopPinger();
      } catch (e) { toast(e.message, 'error'); }
      reload();
    };
    syncPinger(att);
  }

  // ------------------------------------------------------------------ employee views
  async function viewEmpDashboard(v) {
    const [att, tasks, pay] = await Promise.all([api('/api/attendance/me'), api('/api/tasks/me'), api('/api/payroll/me').catch(() => null)]);
    const s = att.summary; const ts = tasks.summary;
    const upcoming = tasks.items.filter((t) => t.status !== 'completed').slice(0, 4);
    const hr = orgHour();
    const hello = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    v.innerHTML = `<h2 style="margin-bottom:1em">${hello}, <span class="grad-text">${esc(S.user.full_name.split(' ')[0])}</span> <span class="wave">👋</span></h2>
      <div class="stack stagger">${checkinCard(att)}
      <div class="stats stagger">
        <div class="card stat hover"><div class="ico">${icon('clock')}</div><div class="label">Paid days this month</div><div class="value" data-count="${s.paid_days}" data-dec="1">0</div><div class="small muted">of ${s.working_days} working days</div></div>
        <div class="card stat hover"><div class="ico">${icon('alert')}</div><div class="label">Late arrivals</div><div class="value" data-count="${s.late}">0</div><div class="small muted">${s.absent} absent so far</div></div>
        <div class="card stat hover"><div class="ico">${icon('tasks')}</div><div class="label">Open tasks</div><div class="value" data-count="${ts.pending + ts.in_progress}">0</div><div class="small muted">${ts.overdue} overdue</div></div>
        <div class="card stat hover"><div class="ico">${icon('wallet')}</div><div class="label">Salary earned so far</div><div class="value" style="font-size:1.6rem" data-count="${pay ? pay.payslip.net : 0}" data-fmt="money">0</div><div class="small muted">${pay?.has_structure ? 'net, this month' : 'salary not set up yet'}</div></div>
      </div>
      <div class="cols"><div class="card"><div class="card-head"><h3>Upcoming deadlines</h3><a class="btn soft sm" href="#/tasks">All tasks</a></div>
        ${upcoming.length ? upcoming.map((t) => `<div class="row between" style="padding:.7em 0;border-bottom:1px dashed var(--border)"><div><strong>${esc(t.title)}</strong><div class="small muted">Due ${esc(fmtDT(t.deadline))}</div></div>${t.is_overdue ? '<span class="badge b-red">Overdue</span>' : `<span class="badge b-blue countdown" data-deadline="${esc(t.deadline)}"></span>`}</div>`).join('') : empty('tasks', 'No open tasks', 'Create one from My tasks.')}</div>
      <div class="card" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1em">${ring(s.attendance_rate, `${s.attendance_rate}%`, 'attendance')}<a class="btn ghost sm" href="#/attendance">View calendar</a></div></div></div>`;
    bindCheckin(v, att, () => render());
    startCountdowns(v);
  }

  function calendar(month, items, absentDates, workingDays) {
    const [y, m] = month.split('-').map(Number);
    const first = new Date(y, m - 1, 1);
    const days = new Date(y, m, 0).getDate();
    const byDate = Object.fromEntries(items.map((i) => [i.work_date, i]));
    const absent = new Set(absentDates);
    const lead = (first.getDay() + 6) % 7; // Monday first
    const today = todayISO();
    let html = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="dow">${d}</div>`).join('');
    html += '<div></div>'.repeat(lead);
    for (let d = 1; d <= days; d++) {
      const iso = `${month}-${String(d).padStart(2, '0')}`;
      const rec = byDate[iso];
      const wd = (new Date(y, m - 1, d).getDay() + 6) % 7;
      const cls = rec ? rec.status : absent.has(iso) ? 'absent' : workingDays.includes(wd) ? '' : 'off';
      html += `<div class="d ${cls} ${iso === today ? 'today' : ''} ${rec?.is_late ? 'late' : ''}" style="animation-delay:${d * 12}ms" title="${esc(iso)}${rec ? ' · ' + esc(rec.status.replace('_', ' ')) : ''}">${d}</div>`;
    }
    return `<div class="cal">${html}</div><div class="legend"><span><i style="background:#10b981"></i>Present</span><span><i style="background:#f59e0b"></i>Half day / no check-out</span><span><i style="background:rgba(239,68,68,.4)"></i>Absent / short</span><span><i style="background:#8b5cf6"></i>Working now</span><span><i style="background:var(--bg-2)"></i>Upcoming</span></div>`;
  }

  function attendanceTable(items, showTrail = true) {
    if (!items.length) return empty('clock', 'No attendance this month');
    return `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Status</th><th>In</th><th>Out</th><th class="num">Hours</th><th>Location</th></tr></thead><tbody>
      ${items.map((r) => `<tr><td>${esc(fmtDate(r.work_date))}</td><td>${statusBadge(r.status)} ${r.is_late ? '<span class="badge b-amber">Late</span>' : ''}</td>
        <td>${esc(fmtTime(r.check_in_at))}</td><td>${esc(fmtTime(r.check_out_at))}</td><td class="num">${r.hours ?? '—'}</td>
        <td><a href="${mapsLink(r.in_location.lat, r.in_location.lng)}" target="_blank" rel="noopener noreferrer" class="small">${icon('map', 14)} In</a>
        ${r.out_location ? ` · <a href="${mapsLink(r.out_location.lat, r.out_location.lng)}" target="_blank" rel="noopener noreferrer" class="small">Out</a>` : ''}
        ${showTrail ? ` · <a href="#" class="small" data-trail="${r.id}">Trail</a>` : ''}
        <div class="small muted">${esc(distTxt(r.in_location.distance_m))}</div></td></tr>`).join('')}</tbody></table></div>`;
  }

  async function showTrail(id, who = '') {
    const m = modal({ title: `Location trail ${who}`, wide: true, body: '<div class="skeleton" style="height:340px"></div>' });
    try {
      const d = await api(`/api/attendance/${id}/trail`);
      const pts = d.points;
      if (!pts.length) { $('.modal-body', m.el).innerHTML = empty('map', 'No location points'); return; }
      const last = pts[pts.length - 1];
      const lats = pts.map((p) => p.lat); const lngs = pts.map((p) => p.lng);
      const pad = 0.004;
      const bbox = [Math.min(...lngs) - pad, Math.min(...lats) - pad, Math.max(...lngs) + pad, Math.max(...lats) + pad].map((n) => n.toFixed(6)).join(',');
      $('.modal-body', m.el).innerHTML = `<iframe class="map-frame" title="Map" loading="lazy" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin"
          src="https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${Number(last.lat)},${Number(last.lng)}"></iframe>
        <div class="table-wrap" style="margin-top:1em;max-height:240px;overflow:auto"><table><thead><tr><th>Time</th><th>Position</th><th class="num">Accuracy</th><th>From office</th></tr></thead><tbody>
        ${pts.map((p) => `<tr><td>${esc(fmtTime(p.at))}</td><td><a target="_blank" rel="noopener noreferrer" href="${mapsLink(p.lat, p.lng)}">${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}</a></td><td class="num">${p.accuracy_m != null ? Math.round(p.accuracy_m) + ' m' : '—'}</td><td>${esc(distTxt(p.distance_m) || '—')}</td></tr>`).join('')}
        </tbody></table></div>`;
    } catch (e) { $('.modal-body', m.el).innerHTML = empty('alert', 'Could not load trail', e.message); }
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-trail]');
    if (a) { e.preventDefault(); showTrail(a.dataset.trail, a.dataset.who ? '· ' + a.dataset.who : ''); }
  });

  async function viewAttendance(v, _p, month = thisMonth()) {
    const [att, cfg] = await Promise.all([api(`/api/attendance/me?month=${month}`), api('/api/settings')]);
    const s = att.summary;
    v.innerHTML = `<div class="stack stagger">${month === thisMonth() ? checkinCard(att) : ''}
      <div class="cols"><div class="card"><div class="card-head"><h3>Calendar</h3><input type="month" class="input" style="width:auto" id="att-month" value="${esc(month)}" max="${thisMonth()}"></div>
        ${calendar(att.month, att.items, s.absent_dates, cfg.settings.working_days)}</div>
      <div class="card"><div class="card-head"><h3>Summary</h3></div><div class="row" style="justify-content:center;margin-bottom:1em">${ring(s.attendance_rate, `${s.attendance_rate}%`, 'attendance')}</div>
        ${[['Present', s.present], ['Half days', s.half_day], ['Short hours', s.short], ['No check-out', s.missed_checkout], ['Absent', s.absent], ['Late arrivals', s.late], ['Paid days', s.paid_days], ['Working days in month', s.working_days]]
          .map(([l, n]) => `<div class="row between" style="padding:.45em 0;border-bottom:1px dashed var(--border)"><span class="muted">${l}</span><strong>${n}</strong></div>`).join('')}</div></div>
      <div class="card"><div class="card-head"><h3>Daily log</h3></div>${attendanceTable(att.items)}</div></div>`;
    if (month === thisMonth()) bindCheckin(v, att, () => viewAttendance(v, null, month).then(() => countUp(v)));
    $('#att-month').onchange = (e) => { if (e.target.value) viewAttendance(v, null, e.target.value).then(() => countUp(v)); };
  }

  function payslipView(d) {
    const p = d.payslip;
    const lines = (arr, cls) => arr.map((l) => `<div class="pay-line ${cls}"><strong>${esc(l.name)}</strong><span class="num">${money(l.amount)}</span>
      <div class="bar"><i data-w="${Number(l.full_amount) ? (100 * Number(l.amount)) / Number(l.full_amount) : 0}"></i></div>
      <div class="rule">${esc(l.rule)} · full month ${money(l.full_amount)}</div></div>`).join('') || '<p class="muted small">None</p>';
    if (!d.has_structure) return empty('wallet', 'Salary structure not set yet', S.user.role === 'hr' ? 'Add Basic Pay, HRA and other components in the Salary tab.' : 'HR has not set up your salary components yet.');
    return `<div class="payslip-head"><div><div class="small" style="opacity:.85">${esc(d.company)} · ${esc(new Date(p.month + '-01').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }))}</div>
        <div style="font-weight:700;margin-top:.2em">${esc(d.employee.full_name)} · ${esc(d.employee.employee_code || '')}</div></div>
        <div style="text-align:right"><div class="small" style="opacity:.85">Net pay</div><div class="net" data-count="${p.net}" data-fmt="money">₹0</div></div></div>
      <div class="stats" style="margin-top:1.2em">
        <div class="card stat"><div class="label">Working days</div><div class="value" data-count="${p.working_days}">0</div></div>
        <div class="card stat"><div class="label">Paid days</div><div class="value" data-count="${p.paid_days}" data-dec="1">0</div><div class="small muted">${p.present_days} present · ${p.half_days} half</div></div>
        <div class="card stat"><div class="label">Loss of pay days</div><div class="value" data-count="${p.lop_days}" data-dec="1">0</div></div>
        <div class="card stat"><div class="label">Gross (full month)</div><div class="value" style="font-size:1.5rem" data-count="${p.gross_full}" data-fmt="money">0</div></div>
      </div>
      <div class="cols even"><div class="card"><div class="card-head"><h3>Earnings</h3><strong>${money(p.gross)}</strong></div>${lines(p.earnings, '')}</div>
      <div class="card"><div class="card-head"><h3>Deductions</h3><strong>${money(p.total_deductions)}</strong></div>${lines(p.deductions, 'deduction')}</div></div>
      <p class="small muted" style="margin-top:1em">${icon('alert', 14)} ${esc(p.formula)}. Paid days = present + ½ × half days. Holidays and leave are not included in phase one.</p>`;
  }

  async function viewSalary(v, _p, month = thisMonth()) {
    const d = await api(`/api/payroll/me?month=${month}`);
    v.innerHTML = `<div class="row between no-print" style="margin-bottom:1em"><input type="month" class="input" style="width:auto" id="pay-month" value="${esc(month)}">
      <button class="btn ghost" id="print-btn">${icon('print', 18)} Print / PDF</button></div><div class="stagger">${payslipView(d)}</div>`;
    $('#pay-month').onchange = (e) => { if (e.target.value) viewSalary(v, null, e.target.value).then(() => countUp(v)); };
    $('#print-btn').onclick = () => window.print();
  }

  // ------------------------------------------------------------------ tasks (employee)
  function startCountdowns(root) {
    const upd = () => $$('[data-deadline]', root).forEach((el) => {
      const ms = new Date(el.dataset.deadline) - Date.now();
      if (ms <= 0) { el.textContent = 'Overdue'; el.className = 'badge b-red'; return; }
      const d = Math.floor(ms / 864e5); const h = Math.floor((ms % 864e5) / 36e5); const m = Math.floor((ms % 36e5) / 6e4);
      el.textContent = d ? `${d}d ${h}h left` : h ? `${h}h ${m}m left` : `${m}m left`;
      if (ms < 864e5) el.className = 'badge b-amber countdown';
    });
    upd(); S.tickers.push(setInterval(upd, 30000));
  }

  const evidenceLinks = (t) => t.evidence.map((e) => `<a class="file-chip" target="_blank" rel="noopener" href="/api/tasks/${t.id}/evidence/${e.id}${/\.(png|jpe?g|gif|webp|pdf)$/i.test(e.filename) ? '?inline=true' : ''}">${icon('file', 14)}${esc(e.filename)}</a>`).join('');

  function taskCard(t) {
    const prio = `<span class="prio-${esc(t.priority)}">● ${esc(t.priority)}</span>`;
    const due = t.status === 'completed'
      ? (t.completed_on_time ? '<span class="badge b-green">On time</span>' : '<span class="badge b-red">Late</span>')
      : t.is_overdue ? '<span class="badge b-red">Overdue</span>' : `<span class="badge b-blue countdown" data-deadline="${esc(t.deadline)}"></span>`;
    return `<div class="card task hover ${t.is_overdue ? 'overdue' : ''}" data-id="${t.id}">
      <div class="meta">${prio}${due}</div><h5>${esc(t.title)}</h5>${t.description ? `<p class="small muted" style="margin:0 0 .5em">${esc(t.description)}</p>` : ''}
      <div class="meta">${icon('clock', 14)} Due ${esc(fmtDT(t.deadline))}</div>
      ${t.completed_at ? `<div class="meta" style="margin-top:.3em">${icon('check', 14)} Done ${esc(fmtDT(t.completed_at))}</div>` : ''}
      ${t.completion_note ? `<p class="small" style="margin:.5em 0 0">“${esc(t.completion_note)}”</p>` : ''}
      ${t.evidence.length ? `<div style="margin-top:.4em">${evidenceLinks(t)}</div>` : ''}
      ${t.hr_comment ? `<div class="small" style="margin-top:.7em;padding:.6em .8em;border-radius:10px;background:var(--grad-soft)">${icon('msg', 14)} <strong>HR:</strong> ${esc(t.hr_comment)}</div>` : ''}
      ${t.status !== 'completed' ? `<div class="actions">${t.status === 'pending' ? `<button class="btn soft sm" data-act="start">${icon('play', 14)} Start</button>` : ''}
        <button class="btn success sm" data-act="complete">${icon('check', 14)} Complete</button>
        <button class="btn ghost sm" data-act="edit" aria-label="Edit">${icon('edit', 14)}</button>
        <button class="btn ghost sm" data-act="delete" aria-label="Delete">${icon('trash', 14)}</button></div>` : ''}</div>`;
  }

  function taskForm(t = {}) {
    const local = t.deadline ? toLocalInput(t.deadline) : '';
    return `<form id="task-form" novalidate><div class="field"><label for="t-title">Title</label><input class="input" id="t-title" maxlength="160" required value="${esc(t.title || '')}"></div>
      <div class="field"><label for="t-desc">Description</label><textarea class="input" id="t-desc" maxlength="4000">${esc(t.description || '')}</textarea></div>
      <div class="grid-2"><div class="field"><label for="t-dl">Deadline</label><input class="input" id="t-dl" type="datetime-local" required value="${esc(local)}"></div>
      <div class="field"><label for="t-pr">Priority</label><select class="input" id="t-pr">${['low', 'medium', 'high'].map((p) => `<option ${p === (t.priority || 'medium') ? 'selected' : ''}>${p}</option>`).join('')}</select></div></div></form>`;
  }

  async function viewTasks(v) {
    const d = await api('/api/tasks/me');
    const s = d.summary;
    const col = (key, label) => {
      const items = d.items.filter((t) => t.status === key);
      return `<div class="column"><h4>${label}<span class="count">${items.length}</span></h4><div class="stagger">${items.map(taskCard).join('') || `<p class="small muted" style="text-align:center;padding:1em">Nothing here</p>`}</div></div>`;
    };
    v.innerHTML = `<div class="row between" style="margin-bottom:1.2em"><div class="row">
        <span class="badge b-blue">${s.total} total</span><span class="badge b-red">${s.overdue} overdue</span><span class="badge b-green">${s.on_time} on time</span><span class="badge b-amber">${s.late} late</span></div>
        <button class="btn" id="new-task">${icon('plus', 18)} New task</button></div>
      <div class="board">${col('pending', 'To do')}${col('in_progress', 'In progress')}${col('completed', 'Completed')}</div>`;
    startCountdowns(v);
    const reload = () => viewTasks(v);
    $('#new-task').onclick = () => {
      const m = modal({ title: 'New task', body: taskForm(), foot: '<button class="btn ghost" data-close>Cancel</button><button class="btn" data-save>Create task</button>' });
      $('[data-save]', m.el).onclick = (e) => busy(e.currentTarget, async () => {
        if (!$('#t-dl', m.el).value) throw new Error('Pick a deadline.');
        await api('/api/tasks', { method: 'POST', body: { title: $('#t-title', m.el).value, description: $('#t-desc', m.el).value || null, priority: $('#t-pr', m.el).value, deadline: fromLocalInput($('#t-dl', m.el).value) } });
        m.close(); toast('Task created.', 'success'); reload();
      });
    };
    v.onclick = async (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const id = btn.closest('[data-id]').dataset.id;
      const t = d.items.find((x) => String(x.id) === id);
      const act = btn.dataset.act;
      if (act === 'start') busy(btn, async () => { await api(`/api/tasks/${id}`, { method: 'PATCH', body: { status: 'in_progress' } }); toast('Task started.', 'success'); reload(); });
      if (act === 'delete' && (await confirmBox('Delete task?', `"${t.title}" will be removed.`, 'Delete', true))) busy(btn, async () => { await api(`/api/tasks/${id}`, { method: 'DELETE' }); toast('Task deleted.'); reload(); });
      if (act === 'edit') {
        const m = modal({ title: 'Edit task', body: taskForm(t), foot: '<button class="btn ghost" data-close>Cancel</button><button class="btn" data-save>Save</button>' });
        $('[data-save]', m.el).onclick = (ev) => busy(ev.currentTarget, async () => {
          const body = { title: $('#t-title', m.el).value, description: $('#t-desc', m.el).value || null, priority: $('#t-pr', m.el).value };
          if ($('#t-dl', m.el).value !== toLocalInput(t.deadline)) body.deadline = fromLocalInput($('#t-dl', m.el).value);
          await api(`/api/tasks/${id}`, { method: 'PATCH', body }); m.close(); toast('Saved.', 'success'); reload();
        });
      }
      if (act === 'complete') completeModal(t, reload);
    };
  }

  function completeModal(t, reload) {
    const files = [];
    const m = modal({ title: `Complete: ${t.title}`, body: `<p class="muted small">Attach proof that the task is done (PDF, image, Office file, TXT, CSV or ZIP · up to 3 files · 4 MB each).</p>
      <label class="dropzone" id="dz" tabindex="0">${icon('upload', 30)}<div style="margin-top:.5em"><strong>Drop files here</strong> or click to browse</div>
      <input type="file" id="ev-file" multiple class="sr-only" accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip"></label>
      <div id="chips" style="margin:.6em 0"></div>
      <div class="field"><label for="ev-note">Completion note</label><textarea class="input" id="ev-note" maxlength="2000" placeholder="What was done?"></textarea></div>`,
    foot: '<button class="btn ghost" data-close>Cancel</button><button class="btn success" data-save>Mark complete</button>' });
    const dz = $('#dz', m.el);
    const drawChips = () => { $('#chips', m.el).innerHTML = files.map((f, i) => `<span class="file-chip">${icon('file', 14)}${esc(f.name)} <span class="muted">${(f.size / 1024).toFixed(0)} KB</span><button type="button" data-rm="${i}" aria-label="Remove">${icon('x', 14)}</button></span>`).join(''); };
    const add = (list) => { for (const f of list) { if (files.length >= 3) { toast('At most 3 files.', 'error'); break; } if (f.size > 4 * 1024 * 1024) { toast(`${f.name} is larger than 4 MB.`, 'error'); continue; } files.push(f); } drawChips(); };
    $('#ev-file', m.el).onchange = (e) => { add(e.target.files); e.target.value = ''; };
    ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); }));
    dz.addEventListener('drop', (e) => add(e.dataTransfer.files));
    $('#chips', m.el).onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) { files.splice(Number(b.dataset.rm), 1); drawChips(); } };
    $('[data-save]', m.el).onclick = (e) => busy(e.currentTarget, async () => {
      if (!files.length) throw new Error('Attach at least one evidence file.');
      const fd = new FormData();
      fd.append('note', $('#ev-note', m.el).value);
      files.forEach((f) => fd.append('files', f, f.name));
      const r = await api(`/api/tasks/${t.id}/complete`, { method: 'POST', form: fd });
      m.close(); if (r.task.completed_on_time) confetti(); toast(r.task.completed_on_time ? 'Completed on time. Nice work! 🎉' : 'Task completed (after the deadline).', 'success'); reload();
    });
  }

  async function viewProfile(v) {
    const u = S.user;
    v.innerHTML = `<div class="cols stagger"><div class="card"><div class="row" style="margin-bottom:1.2em"><div class="avatar lg">${initials(u.full_name)}</div>
        <div><h2 style="margin:0">${esc(u.full_name)}</h2><div class="muted">${esc(u.designation || '')}${u.department ? ' · ' + esc(u.department) : ''}</div></div></div>
        ${[['Login ID', u.login_id], ['Email', u.email], ['Employee code', u.employee_code], ['Phone', u.phone], ['Date of joining', u.date_of_joining ? fmtDate(u.date_of_joining) : null]]
          .filter(([, val]) => val).map(([l, val]) => `<div class="row between" style="padding:.55em 0;border-bottom:1px dashed var(--border)"><span class="muted">${l}</span><strong>${esc(val)}</strong></div>`).join('')}</div>
      <div class="card"><h3>Security & privacy</h3><p class="muted small">Your location is collected only when you check in or out, and while you are checked in during office hours. HR can see it.</p>
        <div class="stack" style="gap:.6em"><a class="btn" href="#/change-password">${icon('key', 18)} Change password</a>
        <button class="btn ghost" id="reset-cookies">🍪 Cookie preferences</button></div></div></div>`;
    $('#reset-cookies').onclick = () => { setCookie('hrms_consent', '', -1); setCookie('hrms_theme', '', -1); maybeCookieBanner(); };
  }

  // ------------------------------------------------------------------ HR views
  function sparkline(trend) {
    const w = 600; const h = 140; const max = Math.max(1, ...trend.map((t) => t.count));
    const pts = trend.map((t, i) => [(i / (trend.length - 1)) * (w - 20) + 10, h - 15 - (t.count / max) * (h - 35)]);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path class="area" d="${line} L${w - 10},${h} L10,${h} Z"/><path class="line" d="${line}"/>
      ${pts.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="4.5" fill="#fff" stroke="#8b5cf6" stroke-width="2.5"><title>${trend[i].count} checked in</title></circle>`).join('')}</svg>
      <div class="spark-labels">${trend.map((t) => `<span>${esc(new Date(t.day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' }))}</span>`).join('')}</div>`;
  }

  async function viewHRDashboard(v) {
    const [d, day] = await Promise.all([api('/api/dashboard'), api('/api/attendance/day')]);
    const s = d.stats;
    const rate = s.employees ? Math.round((100 * s.checked_in) / s.employees) : 0;
    v.innerHTML = `<div class="stats stagger">
        ${[['users', 'Employees', s.employees, ''], ['check', 'Checked in today', s.checked_in, `${rate}% of team`], ['alert', 'Late today', s.late, ''], ['clock', 'Not checked in', s.absent, ''],
          ['tasks', 'Open tasks', s.open_tasks, `${s.overdue_tasks} overdue`], ['chart', 'Completed tasks', s.completed_tasks, '']]
          .map(([i, l, n, sub]) => `<div class="card stat hover"><div class="ico">${icon(i)}</div><div class="label">${l}</div><div class="value" data-count="${n}">0</div><div class="small muted">${sub}</div></div>`).join('')}</div>
      <div class="cols stagger"><div class="card"><div class="card-head"><h3>Check-ins, last 7 days</h3><span class="badge ${d.office.in_office_hours ? 'b-green' : 'b-gray'}">${d.office.in_office_hours ? 'Office hours now' : 'Outside office hours'}</span></div>${sparkline(d.trend)}</div>
      <div class="card" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1em">${ring(rate, `${rate}%`, 'present today')}
        <div class="row"><a class="btn sm" href="#/employees">${icon('plus', 16)} Add employee</a><a class="btn ghost sm" href="#/team-attendance">Live board</a></div></div></div>
      <div class="card" style="margin-top:1.2em"><div class="card-head"><h3>Today</h3><a class="btn soft sm" href="#/team-attendance">See all</a></div>${dayTable(day.rows.slice(0, 8))}</div>`;
    if (!s.employees) $('#view').insertAdjacentHTML('afterbegin', `<div class="card" style="margin-bottom:1.2em;background:var(--grad);color:#fff"><div class="row between"><div><h3 style="margin:0">Get started</h3><p style="margin:.3em 0 0;opacity:.9">1. Check office hours in Settings. 2. Add your employees and share their login IDs.</p></div><div class="row"><a class="btn ghost" style="color:#fff;border-color:rgba(255,255,255,.5)" href="#/settings">Settings</a><a class="btn ghost" style="color:#fff;border-color:rgba(255,255,255,.5)" href="#/employees">Add employees</a></div></div></div>`);
  }

  function person(u) { return `<div class="person"><div class="avatar">${initials(u.full_name)}</div><div><strong>${esc(u.full_name)}</strong><div class="small muted">${esc(u.employee_code || '')}${u.department ? ' · ' + esc(u.department) : ''}</div></div></div>`; }

  function dayTable(rows) {
    if (!rows.length) return empty('users', 'No employees yet', 'Add employees to see their attendance here.');
    return `<div class="table-wrap"><table><thead><tr><th>Employee</th><th>Status</th><th>In</th><th>Out</th><th class="num">Hours</th><th>Last location</th></tr></thead><tbody>
      ${rows.map((r) => { const rec = r.record; const loc = r.last_location; return `<tr><td>${person(r.user)}</td><td>${statusBadge(rec?.status)} ${rec?.is_late ? '<span class="badge b-amber">Late</span>' : ''}</td>
        <td>${esc(fmtTime(rec?.check_in_at))}</td><td>${esc(fmtTime(rec?.check_out_at))}</td><td class="num">${rec?.hours ?? '—'}</td>
        <td>${loc ? `<a href="#" data-trail="${rec.id}" data-who="${esc(r.user.full_name)}">${icon('map', 14)} ${esc(fmtTime(loc.at))}</a><div class="small muted">${esc(distTxt(loc.distance_m))}</div>` : '<span class="muted">—</span>'}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  }

  async function viewTeamAttendance(v, _p, day = todayISO()) {
    const d = await api(`/api/attendance/day?day=${day}`);
    const c = d.counts;
    v.innerHTML = `<div class="row between" style="margin-bottom:1.2em"><input type="date" class="input" style="width:auto" id="day" value="${esc(day)}" max="${todayISO()}">
      <div class="row"><span class="badge b-blue">${c.total} employees</span><span class="badge b-green">${c.checked_in} checked in</span><span class="badge b-amber">${c.late} late</span><span class="badge b-red">${c.not_checked_in} not in</span></div></div>
      <div class="card stagger">${dayTable(d.rows)}<p class="small muted" style="margin:1em 0 0">${icon('map', 14)} Locations are recorded at check-in, check-out and every few minutes while an employee is checked in during office hours, as long as their PulseHR page is open.</p></div>`;
    $('#day').onchange = (e) => { if (e.target.value) viewTeamAttendance(v, null, e.target.value); };
    S.tickers.push(setInterval(() => { if (parseHash().name === 'team-attendance' && day === todayISO() && !$('.modal-backdrop')) viewTeamAttendance(v, null, day); }, 60000));
  }

  function credentialsModal(title, creds, who) {
    const m = modal({ title, body: `<p class="muted">Share these with <strong>${esc(who)}</strong> privately. The temporary password is shown only once; they must change it at first sign-in.</p>
      <div class="cred-box"><div><span>Login ID</span><strong id="c-id">${esc(creds.login_id)}</strong></div><div><span>Temporary password</span><strong id="c-pw">${esc(creds.temporary_password)}</strong></div>
      <div><span>Sign-in page</span><strong>${esc(location.origin)}</strong></div></div>`,
    foot: `<button class="btn ghost" data-copy>${icon('copy', 16)} Copy all</button><button class="btn" data-close>Done</button>` });
    $('[data-copy]', m.el).onclick = async () => {
      try { await navigator.clipboard.writeText(`PulseHR sign-in: ${location.origin}\nLogin ID: ${creds.login_id}\nTemporary password: ${creds.temporary_password}`); toast('Copied to clipboard.', 'success'); } catch { toast('Copy failed. Select the text instead.', 'error'); }
    };
  }

  function employeeForm(e = {}, isNew = true) {
    const f = (id, label, val, type = 'text', extra = '') => `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" type="${type}" value="${esc(val ?? '')}" ${extra}></div>`;
    return `<form novalidate><div class="grid-2">${f('e-name', 'Full name *', e.full_name, 'text', 'maxlength="120" required')}${f('e-email', 'Email *', e.email, 'email', 'maxlength="255" required')}</div>
      ${isNew ? `<div class="grid-2">${f('e-code', 'Employee code *', e.employee_code, 'text', 'maxlength="32" required placeholder="EMP001"')}${f('e-login', 'Login ID (default: employee code)', '', 'text', 'maxlength="64" placeholder="optional"')}</div>` : ''}
      <div class="grid-2">${f('e-dept', 'Department', e.department, 'text', 'maxlength="80"')}${f('e-desig', 'Designation', e.designation, 'text', 'maxlength="80"')}</div>
      <div class="grid-2">${f('e-phone', 'Phone', e.phone, 'tel', 'maxlength="32"')}${f('e-doj', 'Date of joining', e.date_of_joining, 'date')}</div>
      ${isNew ? `${f('e-gross', 'Monthly gross salary (₹), optional', '', 'number', 'min="0" step="100" placeholder="e.g. 50000"')}<p class="small muted" style="margin-top:-.6em">We pre-fill Basic 50%, HRA 40% of basic, conveyance, special allowance, PF 12% and professional tax. You can edit every line afterwards.</p>` : ''}</form>`;
  }
  const val = (sel, root) => { const x = $(sel, root)?.value?.trim(); return x === '' ? null : x; };

  async function viewEmployees(v, _p, q = '', inactive = false) {
    const d = await api(`/api/employees?include_inactive=${inactive}${q ? '&q=' + encodeURIComponent(q) : ''}`);
    v.innerHTML = `<div class="row between" style="margin-bottom:1.2em"><div class="row"><input class="input" style="width:min(320px,70vw)" id="emp-q" placeholder="Search name, code, email, department" value="${esc(q)}" maxlength="80">
      <label class="check"><input type="checkbox" id="emp-inactive" ${inactive ? 'checked' : ''}> Show inactive</label></div><button class="btn" id="add-emp">${icon('plus', 18)} Add employee</button></div>
      <div class="card">${d.items.length ? `<div class="table-wrap"><table><thead><tr><th>Employee</th><th>Login ID</th><th>Designation</th><th>Joined</th><th>Status</th></tr></thead><tbody class="stagger">
      ${d.items.map((u) => `<tr class="clickable" data-go="${u.id}"><td>${person(u)}</td><td><code>${esc(u.login_id)}</code></td><td>${esc(u.designation || '—')}</td><td>${esc(u.date_of_joining ? fmtDate(u.date_of_joining) : '—')}</td>
        <td>${u.is_active ? (u.must_change_password ? '<span class="badge b-amber">Awaiting first login</span>' : '<span class="badge b-green">Active</span>') : '<span class="badge b-gray">Inactive</span>'}</td></tr>`).join('')}</tbody></table></div>`
      : empty('users', q ? 'No matches' : 'No employees yet', q ? 'Try another search.' : 'Add your first employee to issue a login ID and password.')}</div>`;
    let t;
    $('#emp-q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => viewEmployees(v, null, e.target.value, inactive).then(() => { const i = $('#emp-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }), 300); };
    $('#emp-inactive').onchange = (e) => viewEmployees(v, null, q, e.target.checked);
    v.onclick = (e) => { const r = e.target.closest('[data-go]'); if (r) go(`#/employee/${r.dataset.go}`); };
    $('#add-emp').onclick = () => {
      const m = modal({ title: 'Add employee', wide: true, body: employeeForm(), foot: '<button class="btn ghost" data-close>Cancel</button><button class="btn" data-save>Create & issue login</button>' });
      $('[data-save]', m.el).onclick = (ev) => busy(ev.currentTarget, async () => {
        const body = { full_name: val('#e-name', m.el), email: val('#e-email', m.el), employee_code: val('#e-code', m.el), login_id: val('#e-login', m.el),
          department: val('#e-dept', m.el), designation: val('#e-desig', m.el), phone: val('#e-phone', m.el), date_of_joining: val('#e-doj', m.el), monthly_gross: val('#e-gross', m.el) };
        const r = await api('/api/employees', { method: 'POST', body });
        m.close(); confetti(); credentialsModal('Employee created 🎉', r.credentials, r.employee.full_name); viewEmployees(v, null, q, inactive);
      });
    };
  }

  function compRow(c = { name: '', kind: 'earning', calc: 'fixed', value: '', is_basic: false, prorate: true }) {
    return `<div class="comp-row"><input class="input" data-k="name" maxlength="60" placeholder="Component" value="${esc(c.name)}">
      <select class="input" data-k="kind"><option value="earning" ${c.kind === 'earning' ? 'selected' : ''}>Earning</option><option value="deduction" ${c.kind === 'deduction' ? 'selected' : ''}>Deduction</option></select>
      <select class="input" data-k="calc"><option value="fixed" ${c.calc === 'fixed' ? 'selected' : ''}>Fixed ₹</option><option value="percent_basic" ${c.calc === 'percent_basic' ? 'selected' : ''}>% of basic</option></select>
      <input class="input" data-k="value" type="number" min="0" step="0.01" value="${esc(c.value)}">
      <label class="check small" title="This is Basic Pay"><input type="radio" name="basic" data-k="is_basic" ${c.is_basic ? 'checked' : ''}>Basic</label>
      <label class="check small" title="Reduce by attendance"><input type="checkbox" data-k="prorate" ${c.prorate ? 'checked' : ''}>Prorate</label>
      <button type="button" class="icon-btn" data-rm aria-label="Remove">${icon('trash', 16)}</button></div>`;
  }

  async function viewEmployee(v, id, tab = 'salary') {
    const d = await api(`/api/employees/${Number(id)}`);
    const e = d.employee;
    v.innerHTML = `<a href="#/employees" class="small">← All employees</a>
      <div class="card" style="margin:1em 0 1.2em"><div class="row between"><div class="row"><div class="avatar lg">${initials(e.full_name)}</div>
        <div><h2 style="margin:0">${esc(e.full_name)}</h2><div class="muted">${esc(e.designation || '')}${e.department ? ' · ' + esc(e.department) : ''}</div>
        <div class="small muted">${esc(e.employee_code)} · <code>${esc(e.login_id)}</code> · ${esc(e.email)}${e.phone ? ' · ' + esc(e.phone) : ''}</div></div></div>
        <div class="row"><button class="btn ghost sm" id="edit-emp">${icon('edit', 16)} Edit</button><button class="btn ghost sm" id="reset-pw">${icon('key', 16)} Reset password</button>
        <button class="btn ${e.is_active ? 'danger' : 'success'} sm" id="toggle-active">${e.is_active ? 'Deactivate' : 'Activate'}</button></div></div></div>
      <div class="seg" id="tabs" style="margin-bottom:1.2em">${[['salary', 'Salary structure'], ['payslip', 'Payslip'], ['attendance', 'Attendance'], ['tasks', 'Tasks']].map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div id="tab-body"></div>`;
    $('#tabs').onclick = (ev) => { const b = ev.target.closest('[data-tab]'); if (b) viewEmployee(v, id, b.dataset.tab).then(() => countUp(v)); };
    $('#reset-pw').onclick = async () => { if (await confirmBox('Reset password?', `${e.full_name} will be signed out and must use a new temporary password.`, 'Reset')) { const r = await api(`/api/employees/${e.id}/reset-password`, { method: 'POST' }).catch((er) => toast(er.message, 'error')); if (r) credentialsModal('New temporary password', r.credentials, e.full_name); } };
    $('#toggle-active').onclick = async () => {
      if (!(await confirmBox(e.is_active ? 'Deactivate employee?' : 'Activate employee?', e.is_active ? 'They will be signed out and cannot log in. Records are kept.' : 'They will be able to sign in again.', e.is_active ? 'Deactivate' : 'Activate', e.is_active))) return;
      await busy(null, async () => { await api(`/api/employees/${e.id}`, { method: 'PATCH', body: { is_active: !e.is_active } }); toast('Updated.', 'success'); viewEmployee(v, id, tab); });
    };
    $('#edit-emp').onclick = () => {
      const m = modal({ title: 'Edit employee', wide: true, body: employeeForm(e, false), foot: '<button class="btn ghost" data-close>Cancel</button><button class="btn" data-save>Save</button>' });
      $('[data-save]', m.el).onclick = (ev) => busy(ev.currentTarget, async () => {
        await api(`/api/employees/${e.id}`, { method: 'PATCH', body: { full_name: val('#e-name', m.el), email: val('#e-email', m.el), department: val('#e-dept', m.el), designation: val('#e-desig', m.el), phone: val('#e-phone', m.el), date_of_joining: val('#e-doj', m.el) } });
        m.close(); toast('Saved.', 'success'); viewEmployee(v, id, tab);
      });
    };
    const body = $('#tab-body');
    body.classList.add('page-enter');
    if (tab === 'salary') {
      body.innerHTML = `<div class="card"><div class="card-head"><h3>Salary components (monthly)</h3><div class="row"><input class="input" type="number" min="0" step="100" id="gross" placeholder="Monthly gross" style="width:160px"><button class="btn soft sm" id="suggest">Auto-fill from gross</button></div></div>
        <p class="small muted">Mark one component as Basic. “% of basic” is calculated on full basic. “Prorate” reduces the amount by paid days ÷ working days.</p>
        <div id="comps">${(d.components.length ? d.components : []).map(compRow).join('')}</div>
        <div class="row between" style="margin-top:1em"><button class="btn ghost sm" id="add-comp">${icon('plus', 16)} Add component</button><button class="btn" id="save-comps">Save structure</button></div></div>`;
      if (!d.components.length) $('#comps').innerHTML = `<p class="muted small" id="no-comps">No components yet. Enter a monthly gross and auto-fill, or add components one by one.</p>`;
      $('#add-comp').onclick = () => { $('#no-comps')?.remove(); $('#comps').insertAdjacentHTML('beforeend', compRow()); };
      $('#comps').onclick = (ev) => { const b = ev.target.closest('[data-rm]'); if (b) b.closest('.comp-row').remove(); };
      $('#suggest').onclick = (ev) => busy(ev.currentTarget, async () => {
        const g = $('#gross').value; if (!g) throw new Error('Enter a monthly gross first.');
        const r = await api(`/api/salary-structure/suggest?gross=${encodeURIComponent(g)}`);
        $('#comps').innerHTML = r.components.map(compRow).join(''); toast('Filled. Review and save.', 'success');
      });
      $('#save-comps').onclick = (ev) => busy(ev.currentTarget, async () => {
        const comps = $$('.comp-row', body).map((row) => {
          const g = (k) => $(`[data-k="${k}"]`, row);
          return { name: g('name').value.trim(), kind: g('kind').value, calc: g('calc').value, value: g('value').value || '0', is_basic: g('is_basic').checked, prorate: g('prorate').checked };
        });
        await api(`/api/employees/${e.id}/salary-structure`, { method: 'PUT', body: { components: comps } });
        toast('Salary structure saved.', 'success');
      });
    } else if (tab === 'payslip') {
      const month = v.dataset.month || thisMonth();
      const p = await api(`/api/payroll/employee/${e.id}?month=${month}`);
      body.innerHTML = `<div class="row between" style="margin-bottom:1em"><input type="month" class="input" style="width:auto" id="ps-month" value="${esc(month)}"><button class="btn ghost no-print" id="print-btn">${icon('print', 18)} Print</button></div>${payslipView(p)}`;
      $('#ps-month').onchange = (ev) => { v.dataset.month = ev.target.value; viewEmployee(v, id, 'payslip').then(() => countUp(v)); };
      $('#print-btn').onclick = () => window.print();
    } else if (tab === 'attendance') {
      const month = v.dataset.amonth || thisMonth();
      const [a, cfg] = await Promise.all([api(`/api/attendance/employee/${e.id}?month=${month}`), api('/api/settings')]);
      body.innerHTML = `<div class="cols"><div class="card"><div class="card-head"><h3>Calendar</h3><input type="month" class="input" style="width:auto" id="am" value="${esc(month)}"></div>${calendar(a.month, a.items, a.summary.absent_dates, cfg.settings.working_days)}</div>
        <div class="card" style="display:grid;place-items:center">${ring(a.summary.attendance_rate, `${a.summary.attendance_rate}%`, `${a.summary.paid_days} paid days`)}</div></div>
        <div class="card" style="margin-top:1.2em">${attendanceTable(a.items)}</div>`;
      $('#am').onchange = (ev) => { v.dataset.amonth = ev.target.value; viewEmployee(v, id, 'attendance').then(() => countUp(v)); };
    } else {
      const t = await api(`/api/tasks?user_id=${e.id}`);
      body.innerHTML = `<div class="card">${hrTaskTable(t.items, false)}</div>`;
    }
  }

  async function viewPayroll(v, _p, month = thisMonth()) {
    const d = await api(`/api/payroll/summary?month=${month}`);
    const t = d.totals;
    v.innerHTML = `<div class="row between" style="margin-bottom:1.2em"><input type="month" class="input" style="width:auto" id="pm" value="${esc(month)}"><span class="small muted">Live calculation from attendance. Figures change until the month ends.</span></div>
      <div class="stats stagger">${[['Gross (full month)', t.gross_full], ['Gross earned', t.gross], ['Deductions', t.deductions], ['Net payable', t.net]]
        .map(([l, n]) => `<div class="card stat hover"><div class="ico">${icon('wallet')}</div><div class="label">${l}</div><div class="value" style="font-size:1.5rem" data-count="${n}" data-fmt="money">0</div></div>`).join('')}</div>
      <div class="card">${d.rows.length ? `<div class="table-wrap"><table><thead><tr><th>Employee</th><th class="num">Working</th><th class="num">Paid days</th><th class="num">LOP</th><th class="num">Gross</th><th class="num">Deductions</th><th class="num">Net</th></tr></thead><tbody>
        ${d.rows.map((r) => `<tr class="clickable" data-go="${r.user.id}"><td>${person(r.user)}</td><td class="num">${r.working_days}</td><td class="num">${r.paid_days}</td><td class="num">${r.lop_days}</td>
          <td class="num">${r.has_structure ? money(r.gross) : '<span class="badge b-amber">Not set</span>'}</td><td class="num">${money(r.deductions)}</td><td class="num"><strong>${money(r.net)}</strong></td></tr>`).join('')}</tbody></table></div>` : empty('wallet', 'No employees yet')}</div>`;
    $('#pm').onchange = (e) => { if (e.target.value) viewPayroll(v, null, e.target.value).then(() => countUp(v)); };
    v.onclick = (e) => { const r = e.target.closest('[data-go]'); if (r) { v.dataset.month = month; go(`#/employee/${r.dataset.go}`); setTimeout(() => $('[data-tab="payslip"]')?.click(), 400); } };
  }

  function hrTaskTable(items, showUser = true) {
    if (!items.length) return empty('tasks', 'No tasks here');
    return `<div class="table-wrap"><table><thead><tr>${showUser ? '<th>Employee</th>' : ''}<th>Task</th><th>Deadline</th><th>Status</th><th>Evidence</th><th></th></tr></thead><tbody>
      ${items.map((t) => `<tr>${showUser ? `<td>${person(t.user)}</td>` : ''}<td><strong>${esc(t.title)}</strong><div class="small muted prio-${esc(t.priority)}">● ${esc(t.priority)}</div>${t.hr_comment ? `<div class="small muted">${icon('msg', 12)} ${esc(t.hr_comment)}</div>` : ''}</td>
        <td>${esc(fmtDT(t.deadline))}</td>
        <td>${t.status === 'completed' ? `<span class="badge b-green">Done</span> ${t.completed_on_time ? '<span class="badge b-green">On time</span>' : '<span class="badge b-red">Late</span>'}<div class="small muted">${esc(fmtDT(t.completed_at))}</div>`
          : t.is_overdue ? '<span class="badge b-red">Overdue</span>' : t.status === 'in_progress' ? '<span class="badge b-blue">In progress</span>' : '<span class="badge b-gray">To do</span>'}</td>
        <td>${evidenceLinks(t) || '<span class="muted">—</span>'}${t.completion_note ? `<div class="small muted">“${esc(t.completion_note)}”</div>` : ''}</td>
        <td><button class="btn ghost sm" data-comment="${t.id}">${icon('msg', 14)} Comment</button></td></tr>`).join('')}</tbody></table></div>`;
  }

  async function viewHRTasks(v, _p, filter = '') {
    const d = await api(`/api/tasks${filter ? '?status=' + filter : ''}`);
    v.innerHTML = `<div class="row between" style="margin-bottom:1.2em"><div class="seg" id="tf">${[['', 'All'], ['pending', 'To do'], ['in_progress', 'In progress'], ['completed', 'Completed'], ['overdue', 'Overdue']]
      .map(([k, l]) => `<button data-f="${k}" class="${k === filter ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="row"><span class="badge b-green">${d.summary.on_time} on time</span><span class="badge b-red">${d.summary.late} late</span></div></div><div class="card stagger">${hrTaskTable(d.items)}</div>`;
    $('#tf').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) viewHRTasks(v, null, b.dataset.f); };
    v.onclick = (e) => {
      const b = e.target.closest('[data-comment]');
      if (!b) return;
      const t = d.items.find((x) => String(x.id) === b.dataset.comment);
      const m = modal({ title: `Comment on “${t.title}”`, body: `<div class="field"><label for="hc">Comment for ${esc(t.user.full_name)}</label><textarea class="input" id="hc" maxlength="2000">${esc(t.hr_comment || '')}</textarea></div>`,
        foot: '<button class="btn ghost" data-close>Cancel</button><button class="btn" data-save>Save comment</button>' });
      $('[data-save]', m.el).onclick = (ev) => busy(ev.currentTarget, async () => { await api(`/api/tasks/${t.id}/comment`, { method: 'POST', body: { comment: $('#hc', m.el).value } }); m.close(); toast('Comment saved.', 'success'); viewHRTasks(v, null, filter); });
    };
  }

  async function viewSettings(v) {
    const { settings: s } = await api('/api/settings');
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const f = (id, label, value, type = 'text', extra = '') => `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" type="${type}" value="${esc(value ?? '')}" ${extra}></div>`;
    v.innerHTML = `<form id="set-form" class="stack stagger" novalidate>
      <div class="card"><h3>Company</h3><div class="grid-2">${f('s-company', 'Company name', s.company_name, 'text', 'maxlength="120"')}${f('s-tz', 'Time zone (IANA)', s.timezone, 'text', 'maxlength="64" placeholder="Asia/Kolkata"')}</div></div>
      <div class="card"><h3>Office hours</h3><div class="grid-3">${f('s-start', 'Office starts', s.office_start, 'time')}${f('s-end', 'Office ends', s.office_end, 'time')}${f('s-early', 'Check-in opens (minutes early)', s.early_checkin_minutes, 'number', 'min="0" max="240"')}</div>
        <div class="grid-3">${f('s-grace', 'Late after (grace minutes)', s.grace_minutes, 'number', 'min="0" max="240"')}${f('s-full', 'Hours for a full day', s.full_day_hours, 'number', 'min="0.5" max="24" step="0.5"')}${f('s-half', 'Hours for a half day', s.half_day_hours, 'number', 'min="0.5" max="24" step="0.5"')}</div>
        <label class="small muted" style="font-weight:600">Working days</label><div class="seg" id="wd" style="margin-top:.4em">${days.map((d, i) => `<button type="button" data-d="${i}" class="${s.working_days.includes(i) ? 'on' : ''}">${d}</button>`).join('')}</div></div>
      <div class="card"><h3>Office location</h3><p class="small muted">Used to show how far employees are from the office. Turn on enforcement to block check-in outside the radius.</p>
        <div class="grid-3">${f('s-lat', 'Latitude', s.office_lat, 'number', 'step="any" min="-90" max="90"')}${f('s-lng', 'Longitude', s.office_lng, 'number', 'step="any" min="-180" max="180"')}${f('s-rad', 'Radius (metres)', s.geofence_radius_m, 'number', 'min="10" max="100000"')}</div>
        <div class="row between"><label class="check"><input type="checkbox" id="s-enf" ${s.enforce_geofence ? 'checked' : ''}> Only allow check-in inside the radius</label><button type="button" class="btn soft sm" id="here">${icon('map', 16)} Use my current location</button></div>
        <div style="margin-top:1em">${f('s-ping', 'Location update interval while checked in (minutes)', s.ping_interval_minutes, 'number', 'min="5" max="120"')}</div></div>
      <div class="row" style="justify-content:flex-end"><button class="btn" type="submit">Save settings</button></div></form>`;
    $('#wd').onclick = (e) => { const b = e.target.closest('[data-d]'); if (b) b.classList.toggle('on'); };
    $('#here').onclick = (e) => busy(e.currentTarget, async () => { const l = await getLocation(); $('#s-lat').value = l.lat.toFixed(6); $('#s-lng').value = l.lng.toFixed(6); if (!$('#s-rad').value) $('#s-rad').value = 200; toast(`Location set (±${l.accuracy} m).`, 'success'); });
    const num = (id) => { const x = $(id).value; return x === '' ? null : Number(x); };
    $('#set-form').onsubmit = (e) => {
      e.preventDefault();
      busy($('button[type=submit]', e.target), async () => {
        const r = await api('/api/settings', { method: 'PUT', body: {
          company_name: $('#s-company').value.trim(), timezone: $('#s-tz').value.trim(), office_start: $('#s-start').value, office_end: $('#s-end').value,
          early_checkin_minutes: num('#s-early') ?? 0, grace_minutes: num('#s-grace') ?? 0, working_days: $$('#wd .on').map((b) => Number(b.dataset.d)),
          full_day_hours: num('#s-full'), half_day_hours: num('#s-half'), office_lat: num('#s-lat'), office_lng: num('#s-lng'),
          geofence_radius_m: num('#s-rad'), enforce_geofence: $('#s-enf').checked, ping_interval_minutes: num('#s-ping') ?? 15 } });
        S.org = { ...S.org, company_name: r.settings.company_name, timezone: r.settings.timezone };
        $('#company-name').textContent = r.settings.company_name;
        toast('Settings saved.', 'success');
      });
    };
  }

  async function viewHRTeam(v) {
    const d = await api('/api/hr-users');
    v.innerHTML = `<div class="row between" style="margin-bottom:1.2em"><p class="muted" style="margin:0">HR users can manage employees, attendance, payroll and settings.</p><button class="btn" id="add-hr">${icon('plus', 18)} Add HR user</button></div>
      <div class="card"><div class="table-wrap"><table><thead><tr><th>Name</th><th>Login</th><th>Status</th></tr></thead><tbody class="stagger">
      ${d.items.map((u) => `<tr><td>${person({ ...u, employee_code: 'HR' })}</td><td><code>${esc(u.login_id)}</code></td><td>${u.must_change_password ? '<span class="badge b-amber">Awaiting first login</span>' : '<span class="badge b-green">Active</span>'}</td></tr>`).join('')}</tbody></table></div></div>
      <div class="card" style="margin-top:1.2em"><h3>${icon('key', 18)} Your account</h3><a class="btn ghost" href="#/change-password">Change my password</a></div>`;
    $('#add-hr').onclick = () => {
      const m = modal({ title: 'Add HR user', body: `<div class="field"><label for="h-name">Full name</label><input class="input" id="h-name" maxlength="120"></div><div class="field"><label for="h-email">Email (login)</label><input class="input" id="h-email" type="email" maxlength="255"></div>`,
        foot: '<button class="btn ghost" data-close>Cancel</button><button class="btn" data-save>Create</button>' });
      $('[data-save]', m.el).onclick = (ev) => busy(ev.currentTarget, async () => {
        const r = await api('/api/hr-users', { method: 'POST', body: { full_name: $('#h-name', m.el).value.trim(), email: $('#h-email', m.el).value.trim() } });
        m.close(); credentialsModal('HR user created', r.credentials, r.user.full_name); viewHRTeam(v);
      });
    };
  }

  // ------------------------------------------------------------------ chatbot (employees)
  const chat = { history: [], open: false, busy: false, started: false };
  // Bot text: escape everything first, then allow **bold**, bullet lines and line breaks.
  function botHtml(text) {
    const lines = esc(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').split('\n');
    let html = ''; let inList = false;
    for (const ln of lines) {
      const m = ln.match(/^\s*[-•]\s+(.*)$/);
      if (m) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${m[1]}</li>`; continue; }
      if (inList) { html += '</ul>'; inList = false; }
      html += (html && !html.endsWith('</ul>') ? '<br>' : '') + ln;
    }
    return html + (inList ? '</ul>' : '');
  }
  function unmountChat() { $('#chat-fab')?.remove(); $('#chat-panel')?.remove(); chat.history = []; chat.open = false; chat.started = false; }
  function mountChat() {
    if ($('#chat-fab')) return;
    const fab = document.createElement('button');
    fab.id = 'chat-fab'; fab.className = 'chat-fab'; fab.setAttribute('aria-label', 'Open HR assistant');
    fab.innerHTML = icon('msg', 26);
    fab.onclick = () => (chat.open ? closeChat() : openChat());
    document.body.appendChild(fab);
  }
  function closeChat() {
    const p = $('#chat-panel'); chat.open = false;
    $('#chat-fab').classList.remove('open'); $('#chat-fab').innerHTML = icon('msg', 26);
    if (p) { p.classList.add('closing'); setTimeout(() => p.remove(), 240); }
  }
  async function openChat() {
    chat.open = true;
    const fab = $('#chat-fab'); fab.classList.add('open'); fab.innerHTML = icon('x', 26);
    const p = document.createElement('div');
    p.id = 'chat-panel'; p.className = 'chat-panel'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'HR assistant');
    p.innerHTML = `<div class="chat-head"><div class="bot-av">${icon('bot', 22)}</div><div><strong>PulseHR Assistant</strong><small><i></i><span id="chat-mode">Online</span></small></div>
        <button class="icon-btn" id="chat-close" aria-label="Close">${icon('x', 18)}</button></div>
      <div class="chat-body" id="chat-body" aria-live="polite"></div><div class="chips" id="chat-chips"></div>
      <form class="chat-input" id="chat-form"><input class="input" id="chat-text" maxlength="1000" autocomplete="off" placeholder="Ask about attendance, salary, tasks…" aria-label="Message">
        <button class="btn" type="submit" aria-label="Send">${icon('send', 18)}</button></form>
      <div class="chat-note">Answers use only your own records. Nothing you type is shared with other employees.</div>`;
    document.body.appendChild(p);
    $('#chat-close').onclick = closeChat;
    $('#chat-form').onsubmit = (e) => { e.preventDefault(); sendChat($('#chat-text').value); };
    $('#chat-chips').onclick = (e) => { const b = e.target.closest('button'); if (b) sendChat(b.textContent); };
    const body = $('#chat-body');
    chat.history.forEach((h) => addMsg(h.role === 'user' ? 'me' : 'bot', h.content, false));
    if (!chat.started) {
      chat.started = true;
      try {
        const st = await api('/api/chatbot/status');
        $('#chat-mode').textContent = st.mode === 'ai' ? 'Online · AI' : 'Online';
        addMsg('bot', st.greeting); chat.history.push({ role: 'assistant', content: st.greeting });
        setChips(st.suggestions);
      } catch (e) { addMsg('bot', e.message); }
    } else setChips(['My attendance this month', 'What is my salary this month?']);
    body.scrollTop = body.scrollHeight;
    setTimeout(() => $('#chat-text')?.focus(), 200);
  }
  function addMsg(who, text, animate = true) {
    const body = $('#chat-body'); if (!body) return;
    const el = document.createElement('div');
    el.className = `msg ${who}`; if (!animate) el.style.animation = 'none';
    el.innerHTML = who === 'bot' ? botHtml(text) : esc(text);
    body.appendChild(el); body.scrollTop = body.scrollHeight;
  }
  function setChips(list) { const c = $('#chat-chips'); if (c) c.innerHTML = (list || []).map((x) => `<button type="button">${esc(x)}</button>`).join(''); }
  async function sendChat(text) {
    text = (text || '').trim();
    if (!text || chat.busy) return;
    chat.busy = true; $('#chat-text').value = ''; setChips([]);
    addMsg('me', text);
    const body = $('#chat-body');
    const typing = document.createElement('div');
    typing.className = 'msg bot typing'; typing.innerHTML = '<i></i><i></i><i></i>';
    body.appendChild(typing); body.scrollTop = body.scrollHeight;
    try {
      const [r] = await Promise.all([api('/api/chatbot/message', { method: 'POST', body: { message: text, history: chat.history.slice(-10) } }), sleep(450)]);
      typing.remove(); addMsg('bot', r.reply);
      chat.history.push({ role: 'user', content: text }, { role: 'assistant', content: r.reply });
      chat.history = chat.history.slice(-20);
      setChips(r.suggestions);
    } catch (e) { typing.remove(); addMsg('bot', e.message); }
    finally { chat.busy = false; $('#chat-text')?.focus(); }
  }

  // ------------------------------------------------------------------ boot
  async function loadMe() {
    try { const d = await api('/api/auth/me'); setSession(d); } catch { S.user = null; }
  }
  (async () => {
    await loadMe();
    S.booted = true;
    if (S.user?.role === 'employee' && !S.user.must_change_password) {
      api('/api/attendance/me').then(syncPinger).catch(() => {});
    }
    render();
  })();
})();
