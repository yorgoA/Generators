// Small dependency-free SVG charts.
window.Charts = (function () {
  const W = 640, PAD_L = 46, PAD_R = 10, PAD_T = 10, PAD_B = 22;
  // The colours come from css/style.css (--c1 … --c5), so they follow light and dark.
  const COLORS = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)'];
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const short = (n) => (Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.abs(n) >= 1e4 ? Math.round(n / 1e3) + 'k' : Math.abs(n) >= 100 ? String(Math.round(n)) : String(+n.toFixed(2)));
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dlabel = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x) ? `${+x.slice(8)} ${MONTHS[+x.slice(5, 7) - 1]}` : x);

  function niceMax(v) {
    if (!(v > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }
  function frame(h, max, unit, min = 0) {
    const py = (v) => h - PAD_B - ((Math.max(v, min) - min) / (max - min)) * (h - PAD_B - PAD_T);
    let g = '';
    for (let i = 0; i <= 4; i++) {
      const v = min + ((max - min) * i) / 4, y = py(v);
      g += `<line x1="${PAD_L}" x2="${W - PAD_R}" y1="${y}" y2="${y}" class="grid"/><text x="${PAD_L - 6}" y="${y + 4}" text-anchor="end">${short(v)}</text>`;
    }
    return { py, g: g + (unit ? `<text x="4" y="10" class="u">${esc(unit)}</text>` : '') };
  }
  const legend = (series) => (series.length > 1 ? `<div class="legend">${series.map((s, i) => `<span><i style="background:${s.color || COLORS[i % 5]}"></i>${esc(s.name)}</span>`).join('')}</div>` : '');

  // series: [{ name, color?, pts: [{ x, y }] }], x values shared across series (dates sort naturally)
  function line(series, o = {}) {
    const h = o.h || 200;
    const xs = [...new Set(series.flatMap((s) => s.pts.map((p) => p.x)))].sort();
    if (xs.length < 2) return '<div class="empty">Not enough data yet.</div>';
    const ys = series.flatMap((s) => s.pts.map((p) => p.y)).filter((v) => v != null && isFinite(v));
    const max = niceMax(Math.max(...ys, o.band ? o.band[1] : 0, 0));
    const { py, g } = frame(h, max, o.unit, o.min || 0);
    const px = (i) => PAD_L + (i * (W - PAD_L - PAD_R)) / (xs.length - 1);
    const idx = new Map(xs.map((x, i) => [x, i]));
    let body = o.band ? `<rect x="${PAD_L}" width="${W - PAD_L - PAD_R}" y="${py(Math.min(o.band[1], max))}" height="${py(o.band[0]) - py(Math.min(o.band[1], max))}" fill="var(--ok)" opacity=".09"/>` : '';
    series.forEach((s, si) => {
      const col = s.color || COLORS[si % 5];
      let d = '', pen = false, dots = '';
      for (const p of [...s.pts].sort((a, b) => (a.x < b.x ? -1 : 1))) {
        if (p.y == null || !isFinite(p.y)) { pen = false; continue; }
        const x = px(idx.get(p.x)), y = py(Math.min(p.y, max));
        d += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`; pen = true;
        dots += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${xs.length > 45 ? 1.5 : 2.5}" fill="${col}"><title>${esc(s.name)} · ${dlabel(p.x)}: ${(o.fmt || short)(p.y)}</title></circle>`;
      }
      body += `<path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round"/>${dots}`;
    });
    const ticks = [0, Math.floor((xs.length - 1) / 2), xs.length - 1].map((i) => `<text x="${px(i)}" y="${h - 5}" text-anchor="${i === 0 ? 'start' : i === xs.length - 1 ? 'end' : 'middle'}">${dlabel(xs[i])}</text>`).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(o.title || 'chart')}">${g}${body}${ticks}</svg>${legend(series)}`;
  }

  // groups: [{ label, values: [n, ...] }], names: one per value
  function bars(groups, names, o = {}) {
    const h = o.h || 200;
    if (!groups.length) return '<div class="empty">Not enough data yet.</div>';
    const max = niceMax(Math.max(...groups.flatMap((gr) => gr.values.map((v) => v || 0)), 0));
    const { py, g } = frame(h, max, o.unit);
    const slot = (W - PAD_L - PAD_R) / groups.length, n = names.length, bw = Math.min(46, (slot * 0.7) / n);
    let body = '';
    groups.forEach((gr, gi) => {
      const x0 = PAD_L + gi * slot + (slot - bw * n) / 2;
      gr.values.forEach((v, vi) => {
        const y = py(v || 0);
        body += `<rect x="${(x0 + vi * bw).toFixed(1)}" y="${y.toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${Math.max(0, h - PAD_B - y).toFixed(1)}" rx="2" fill="${COLORS[vi % 5]}"><title>${esc(names[vi])} · ${esc(gr.label)}: ${(o.fmt || short)(v || 0)}</title></rect>`;
      });
      body += `<text x="${(PAD_L + gi * slot + slot / 2).toFixed(1)}" y="${h - 5}" text-anchor="middle">${esc(gr.label)}</text>`;
    });
    return `<svg class="chart" viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(o.title || 'chart')}">${g}${body}</svg>${legend(names.map((nm, i) => ({ name: nm, color: COLORS[i % 5] })))}`;
  }

  return { line, bars, COLORS };
})();
