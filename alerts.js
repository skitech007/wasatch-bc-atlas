// Powder alerts: the bell on Alta's forecast page subscribes this phone to the Worker's web push
// (worker/push.js), which sends Alta's 6"+ mornings and 6"+ forecasts. On an iPhone the browser only
// offers push to the app once it's on the Home Screen (iOS 16.4+), so there the bell says so first.
(function () {
  const btn = document.getElementById('alerts-btn');
  if (!btn || (new URLSearchParams(location.search).get('r') || 'alta') !== 'alta') return;
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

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
  const post = (what, subscription) => fetch(`/api/push/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription }) });
  const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));

  // iPhone in Safari: push needs the Home Screen app
  if (ios && !installed) {
    paint(false); btn.hidden = false;
    btn.onclick = () => toast('Add to Home Screen first');
    return;
  }
  if (!canPush) return;

  (async () => {
    const key = await fetch('/api/push/key').then(r => r.json()).catch(() => null);
    if (!key?.key) return;   // no alerts on this server (local copy without the VAPID key)
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    paint(!!sub && Notification.permission === 'granted');
    btn.hidden = false;
    btn.onclick = async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        if (sub) {
          await post('unsubscribe', sub.toJSON()).catch(() => {});
          await sub.unsubscribe();
          sub = null; paint(false); toast('Alerts off');
          return;
        }
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') { toast(perm === 'denied' ? 'Notifications are off in Settings' : 'Alerts off'); return; }
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key.key) });
        const r = await post('subscribe', sub.toJSON());
        if (!r.ok) throw new Error(r.status);
        paint(true); toast('Alerts on · Alta 6"+');
      } catch {
        toast('Couldn’t turn on alerts');
      } finally {
        btn.disabled = false;
      }
    };
  })();
})();
