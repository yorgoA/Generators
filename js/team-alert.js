// An alert a manager sent ("Send alert" on the Checks page), shown on top of every open screen: the
// site and the phone view (daily/). Looked for every 30 seconds and when coming back to the page.
// It stays until the person presses OK, on each device, and no longer than 12 hours.
window.TeamAlert = (function () {
  const EVERY_MS = 30000, LASTS_H = 12, SEEN = 'generators_alerts_seen';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  let box = null, shown = '', title = '', here = []; // `here`: closed on this page, when the browser cannot remember

  function seen() { try { return [...here, ...(JSON.parse(localStorage.getItem(SEEN)) || [])]; } catch (e) { return here; } }
  function close(id) {
    here.push(id);
    try { localStorage.setItem(SEEN, JSON.stringify([...new Set(seen())].slice(-50))); } catch (e) { /* private window */ }
    look();
  }
  const when = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  function show(list) {
    const ids = list.map((a) => a.id).join();
    if (ids === shown) return; // nothing new: not read out again
    shown = ids;
    box.innerHTML = list.map((a) => `<div class="team-alert"><div><b>${esc(a.title)}</b><p>${esc(a.body)}</p><small>${esc(when(a.created_at))} · ${esc(a.created_by)}</small></div><button type="button" data-seen="${esc(a.id)}">OK</button></div>`).join('');
    document.title = list.length ? `(${list.length}) ${title}` : title; // seen from another tab
  }
  async function look() {
    try {
      const list = await Store.teamAlerts(new Date(Date.now() - LASTS_H * 3600000).toISOString()), closed = new Set(seen());
      show(list.filter((a) => !closed.has(a.id)));
    } catch (e) { /* no connection right now: the next look tries again */ }
  }
  function start() {
    if (box) return;
    title = document.title;
    box = document.createElement('div');
    box.id = 'team-alerts'; box.className = 'noprint'; box.setAttribute('role', 'alert');
    box.onclick = (ev) => { const b = ev.target.closest('[data-seen]'); if (b) close(b.dataset.seen); };
    document.body.append(box);
    look();
    setInterval(look, EVERY_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
  }
  return { start, look };
})();
