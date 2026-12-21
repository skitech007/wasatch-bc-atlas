// Powder alerts: the bell on Alta's forecast page subscribes this phone to the Worker's web push
// (worker/push.js), which sends Alta's 6"+ mornings and 6"+ forecasts. On an iPhone the browser only
// offers push to the app once it's on the Home Screen (iOS 16.4+), so there the bell says so first.
//
// With alerts on, the app checks in as a page opens: a phone that has lost its subscription makes a new
// one, and one missing from the Worker's list goes back on it. On Dec 20 2026 an 8" alert went to
// no one because a second tap on the bell had turned it off, so a tap on a lit bell now opens a
// small panel (Test, Turn off) instead.
(function () {
  const KEY = 'wbca.alerts';   // 'on' or 'off': what this phone last chose
  const choice = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const choose = v => { try { localStorage.setItem(KEY, v); } catch { /* private mode */ } };
  const post = async (what, subscription, extra) => {
    const r = await fetch(`/api/push/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription, ...extra }) });
    if (!r.ok) throw new Error(r.status);
    return r.json();
  };
  const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !(ios && !installed);
  const subscribe = async (reg, key) => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) });

  const checkIn = sub => {   // once an hour at most
    try { if (Date.now() - localStorage.getItem(KEY + '.at') < 3600e3) return; } catch { /* private mode */ }
    post('subscribe', sub.toJSON(), { quiet: true }).then(() => localStorage.setItem(KEY + '.at', Date.now())).catch(() => {});
  };

  // The check-in. A new subscription needs no tap once the phone has allowed notifications
  const ready = !canPush ? Promise.resolve(null) : (async () => {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription(), key = null;
    const getKey = async () => key ||= (await fetch('/api/push/key').then(r => r.json()).catch(() => null))?.key || null;
    const allowed = Notification.permission === 'granted';
    if (allowed && !sub && choice() === 'on' && await getKey()) sub = await subscribe(reg, key).catch(() => null);
    if (allowed && sub) { choose('on'); checkIn(sub); }
    return { reg, sub: allowed ? sub : null, getKey };
  })();
  ready.catch(() => {});

  // ---------- the bell ----------
  const btn = document.getElementById('alerts-btn');
  if (!btn || (new URLSearchParams(location.search).get('r') || 'alta') !== 'alta') return;
  let toastT;
  const toast = text => {
    let el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.textContent = text; el.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2600);
  };
  const paint = on => {
    btn.innerHTML = ICON[on ? 'bellOn' : 'bell'];
    btn.setAttribute('aria-pressed', String(on));
    btn.classList.toggle('on', on);
    btn.title = on ? 'Powder alerts on' : 'Powder alerts';
  };

  // iPhone in Safari: push needs the Home Screen app
  if (ios && !installed) {
    paint(false); btn.hidden = false;
    btn.onclick = () => toast('Add to Home Screen first');
    return;
  }
  if (!canPush) return;

  const panel = document.createElement('div');
  panel.className = 'alerts-panel'; panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Powder alerts');
  panel.innerHTML = '<b>Powder alerts on</b><span>Alta 6"+</span><div><button data-do="test">Test</button><button data-do="off">Turn off</button></div>';
  document.body.appendChild(panel);
  const close = () => { panel.hidden = true; };
  const open = () => {
    const r = btn.getBoundingClientRect();
    panel.style.top = `${r.bottom + 8}px`; panel.style.right = `${Math.max(12, innerWidth - r.right)}px`;
    panel.hidden = false; panel.querySelector('button').focus({ preventScroll: true });
  };
  document.addEventListener('pointerdown', ev => { if (!panel.hidden && !panel.contains(ev.target) && !btn.contains(ev.target)) close(); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !panel.hidden) { close(); btn.focus(); } });
  window.addEventListener('scroll', close, { passive: true });

  (async () => {
    const st = await ready.catch(() => null);
    if (!st || !(await st.getKey())) return;   // no alerts on this server (local copy without the VAPID key)
    const { reg } = st;
    let { sub } = st;
    paint(!!sub);
    btn.hidden = false;
    // On, or the test: the Worker puts the phone on the list and sends it a message; the push
    // service's answer (201) says the phone can be reached
    const reach = async () => {
      sub ||= await subscribe(reg, await st.getKey());
      let { status } = await post('subscribe', sub.toJSON());
      if (status === 404 || status === 410) {   // the push service dropped this subscription: make a new one
        await sub.unsubscribe().catch(() => {});
        sub = await subscribe(reg, await st.getKey());
        ({ status } = await post('subscribe', sub.toJSON()));
      }
      if (!(status >= 200 && status < 300)) throw new Error(status);
      choose('on'); paint(true);
    };
    const busy = async (fn, failed) => {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await fn(); } catch { toast(failed); } finally { btn.disabled = false; }
    };
    btn.onclick = () => {
      if (sub) { if (panel.hidden) open(); else close(); return; }
      busy(async () => {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') { toast(perm === 'denied' ? 'Notifications are off in Settings' : 'Alerts off'); return; }
        await reach(); toast('Alerts on · Alta 6"+');
      }, 'Couldn’t turn on alerts');
    };
    panel.addEventListener('click', ev => {
      const what = ev.target.closest('[data-do]')?.dataset.do;
      if (!what) return;
      close();
      if (what === 'test') busy(async () => { await reach(); toast('Test sent'); }, 'Couldn’t reach this phone');
      else busy(async () => {
        choose('off');
        await post('unsubscribe', sub.toJSON()).catch(() => {});
        await sub.unsubscribe();
        sub = null; paint(false); toast('Alerts off');
      }, 'Couldn’t turn off alerts');
    });
  })();
})();
