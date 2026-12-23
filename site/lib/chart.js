// Small SVG line charts that follow the page's colour tokens.
// Every chart comes with a one- or two-sentence summary and a "Show as table" button, and its lines differ in marker
// and dash pattern as well as color.
import { esc, raw } from './dom.js';

const nice = (max) => {
  if (max <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  const n = max / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};
const fmt = (v) => (Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}k` : Number.isInteger(v) ? String(v) : v.toFixed(1));
const val = (v) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100));
const ok = (p) => p[1] !== null && p[1] !== undefined && Number.isFinite(Number(p[1]));

// One marker shape per color role, so a line can be told apart without color.
const SHAPE = {
  demand: (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`,
  supply: (x, y, r) => `<rect x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}"/>`,
  muted: (x, y, r) => `<path d="M${x} ${y - r - 1} L${x + r + 1} ${y + r} L${x - r - 1} ${y + r} Z"/>`,
  mark: (x, y, r) => `<path d="M${x} ${y - 2 * r} L${x + 2 * r} ${y} L${x} ${y + 2 * r} L${x - 2 * r} ${y} Z"/>`,
};
const marker = (color, x, y, r = 4) => `<g class="dot c-${color}">${(SHAPE[color] || SHAPE.demand)(Number(x.toFixed(1)), Number(y.toFixed(1)), r)}</g>`;
const n1 = (v) => Number(v).toFixed(1);

/** "Market price: starts at 8 (round 1), ends at 9.5 (round 6), lowest 6, highest 9.5." for each named line. */
export function describe(series, xLabel = '', unit = '') {
  const x = (v) => `${xLabel ? `${xLabel.toLowerCase()} ` : ''}${val(v)}`;
  const u = (v) => (unit === '$' ? `$${val(v)}` : unit === '%' ? `${val(v)}%` : val(v));
  const parts = series.filter((s) => s.name).map((s) => {
    const pts = s.points.filter(ok);
    if (!pts.length) return `${s.name}: no data yet`;
    const ys = pts.map((p) => Number(p[1]));
    const a = pts[0], b = pts[pts.length - 1];
    if (pts.length === 1) return `${s.name}: ${u(ys[0])} at ${x(a[0])}`;
    const lo = Math.min(...ys), hi = Math.max(...ys);
    const range = lo === hi ? '' : `; lowest ${u(lo)}, highest ${u(hi)}`;
    return `${s.name}: from ${u(ys[0])} at ${x(a[0])} to ${u(ys[ys.length - 1])} at ${x(b[0])}${range}`;
  });
  return parts.length ? `${parts.join('. ')}.` : '';
}

function dataTable({ series, xLabel, title, tableRows }) {
  const named = series.map((s, i) => ({ ...s, name: s.name || (series.length === 1 ? title || 'Value' : `Line ${i + 1}`) }));
  let xs = [...new Set(named.flatMap((s) => s.points.filter(ok).map((p) => p[0])))].sort((a, b) => a - b);
  if (xs.length > tableRows) { const step = Math.ceil((xs.length - 1) / (tableRows - 1)); xs = xs.filter((_, i) => i % step === 0 || i === xs.length - 1); }
  const at = named.map((s) => new Map(s.points.filter(ok).map((p) => [p[0], p[1]])));
  return `<div class="scroll"><table class="mini"><caption class="sr">${esc(title || 'Chart data')}</caption>
    <thead><tr><th scope="col">${esc(xLabel || 'x')}</th>${named.map((s) => `<th scope="col">${esc(s.name)}</th>`).join('')}</tr></thead>
    <tbody>${xs.map((x) => `<tr><th scope="row">${val(x)}</th>${at.map((m) => `<td>${m.has(x) ? val(Number(m.get(x))) : '–'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

/**
 * series: [{ name, points: [[x, y], ...], color: 'demand'|'supply'|'ink'|'muted'|'mark', dashed?, dots? }]
 * refs:   [{ y, label }] horizontal reference lines
 * summary: what the chart shows, in a sentence or two (worked out from the data when left out)
 */
export function lineChart({ series, refs = [], xLabel = '', yLabel = '', height = 220, xInteger = false, title = '', yMax = null, xTicks = null, summary = null, tableRows = 14 }) {
  const W = 560, H = height, L = 46, R = 14, T = yLabel ? 28 : 14, B = 34;
  const pts = series.flatMap((s) => s.points).filter(ok);
  if (!pts.length) return raw(`<div class="chart-empty">No data yet</div>`);
  const xs = pts.map((p) => p[0]);
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 === x1) { x0 -= 1; x1 += 1; }
  const ys = [...pts.map((p) => p[1]), ...refs.map((r) => r.y)];
  let y0 = Math.min(0, ...ys), y1 = yMax && Math.max(...ys) <= yMax ? yMax : nice(Math.max(...ys) * 1.08 || 1);
  if (y0 < 0) y0 = -nice(-y0);
  const sx = (x) => L + ((x - x0) / (x1 - x0)) * (W - L - R);
  const sy = (y) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
  const ticks = 4;
  const yTicks = Array.from({ length: ticks + 1 }, (_, i) => y0 + ((y1 - y0) * i) / ticks);
  const xTickVals = xTicks ? xTicks.filter((v) => v >= x0 && v <= x1) : xInteger
    ? Array.from(new Set(xs)).sort((a, b) => a - b).filter((v, i, arr) => arr.length <= 12 || i % Math.ceil(arr.length / 12) === 0)
    : Array.from({ length: 5 }, (_, i) => x0 + ((x1 - x0) * i) / 4);
  const path = (s) => {
    let d = '', pen = false;
    for (const p of s.points) {
      if (!ok(p)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${n1(sx(p[0]))},${n1(sy(p[1]))}`; pen = true;
    }
    return d;
  };
  const cls = (s) => `c-${s.color || 'ink'}${s.dashed ? ' dashed' : ''}${s.bold ? ' bold' : ''}`;
  const withDots = (s) => s.dots || s.points.filter(ok).length < 3;
  const swatch = (s) => `<svg class="sw" viewBox="0 0 34 12" width="34" height="12" aria-hidden="true">${s.points.length > 1 || !withDots(s) ? `<path class="line ${cls(s)}" d="M1 6H33"/>` : ''}${withDots(s) ? marker(s.color || 'ink', 17, 6, 3) : ''}</svg>`;
  const legend = series.filter((s) => s.name).map((s) => `<span class="lg">${swatch(s)}${esc(s.name)}</span>`).join('');
  const text = summary ?? describe(series, xLabel, yLabel === '$' || /\$/.test(yLabel) ? '$' : yLabel.startsWith('%') ? '%' : '');
  return raw(`<figure class="chart">${title ? `<figcaption>${esc(title)}</figcaption>` : ''}
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${title || yLabel}. ${text}`)}">
    ${yTicks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}"/><text class="tick" x="${L - 6}" y="${sy(v) + 4}" text-anchor="end">${fmt(v)}</text>`).join('')}
    ${y0 < 0 ? `<line class="zero" x1="${L}" x2="${W - R}" y1="${sy(0)}" y2="${sy(0)}"/>` : ''}
    ${xTickVals.map((v) => `<text class="tick" x="${sx(v)}" y="${H - B + 16}" text-anchor="middle">${fmt(v)}</text>`).join('')}
    ${refs.map((r) => `<line class="ref" x1="${L}" x2="${W - R}" y1="${sy(r.y)}" y2="${sy(r.y)}"/><text class="ref-label" x="${W - R - 4}" y="${sy(r.y) - 5}" text-anchor="end">${esc(r.label)}</text>`).join('')}
    ${series.map((s) => `<path class="line ${cls(s)}" d="${path(s)}"/>${withDots(s) ? s.points.filter(ok).map(([x, y]) => marker(s.color || 'ink', sx(x), sy(y))).join('') : ''}`).join('')}
    ${xLabel ? `<text class="axis" x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">${esc(xLabel)}</text>` : ''}
    ${yLabel ? `<text class="axis" x="4" y="12" text-anchor="start">${esc(yLabel)}</text>` : ''}
  </svg>${legend ? `<div class="legend">${legend}</div>` : ''}
  ${text ? `<p class="chart-sum">${esc(text)}</p>` : ''}
  <details class="chart-table"><summary>Show as table</summary>${dataTable({ series, xLabel, title, tableRows })}</details></figure>`);
}

/** Plot a function y = f(x) on [x0, x1]. */
export const sample = (f, x0, x1, n = 60) => Array.from({ length: n + 1 }, (_, i) => { const x = x0 + ((x1 - x0) * i) / n; return [x, f(x)]; });
