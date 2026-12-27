import { useEffect, useRef, useState } from 'react';
import { Picker, fmt, fmtDate } from '../components/ui.jsx';

// Line chart of items sold per day from the 1st of the month to `date`, one line for nữ trang and one for nhẫn tròn
// 9999. Admin (GET /admin/sales rows[].daily): one staff member or all of them, picked in the sheet. Staff
// (GET /sales/mine daily, pick={false}): their own sales, no picker. Built for a phone:
// the chart takes the card's width, the readout sits above the plot (a finger on the plot would cover a floating
// tooltip), and dragging sideways moves the crosshair while scrolling up/down still scrolls the page.
const LINES = [
  { key: 'nuTrang', label: 'Nữ trang', unit: 'món', color: 'var(--series-1)' },
  { key: 'nhanTron', label: 'Nhẫn tròn 9999', unit: 'chỉ', color: 'var(--series-2)' },
];
const H = 190;
const PAD = { top: 10, right: 12, bottom: 22, left: 30 };
const pad2 = (n) => String(n).padStart(2, '0');

// "nice" y-axis: about 4 steps of 1, 2 or 5 × 10^k
function yScale(max) {
  if (max <= 0) return { top: 4, step: 1 };
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw);
  return { top: Math.ceil(max / step) * step, step };
}

export default function SalesTrend({ rows, date, pick = true }) {
  const [who, setWho] = useState(''); // '' = all staff
  const [active, setActive] = useState(null); // day number under the finger / pointer; null = the chosen day
  const box = useRef(null);
  const [w, setW] = useState(320);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => setActive(null), [date, who]);

  const people = rows.filter((u) => u.daily?.length);
  const picked = who ? rows.filter((u) => u.userId === who) : rows;
  const month = date.slice(0, 7);
  const days = Number(date.slice(8, 10));
  // per day 1..days: { nuTrang, nhanTron }, 0 for a day nobody reported
  const series = Array.from({ length: days }, () => ({ nuTrang: 0, nhanTron: 0 }));
  for (const u of picked) {
    for (const d of u.daily || []) {
      const i = Number(d.date.slice(8, 10)) - 1;
      if (d.date.startsWith(month) && i < days) for (const { key } of LINES) series[i][key] += d[key] || 0;
    }
  }
  for (const p of series) for (const { key } of LINES) p[key] = Math.round(p[key] * 1000) / 1000;
  const totals = Object.fromEntries(LINES.map(({ key }) => [key, Math.round(series.reduce((t, p) => t + p[key], 0) * 1000) / 1000]));
  const max = Math.max(0, ...series.flatMap((p) => LINES.map(({ key }) => p[key])));
  const { top, step } = yScale(max);

  const iw = w - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (day) => PAD.left + (days === 1 ? iw / 2 : ((day - 1) / (days - 1)) * iw);
  const y = (v) => PAD.top + ih - (v / top) * ih;
  const yTicks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => Math.round(i * step * 1000) / 1000);
  // day labels at least ~30px apart: 1, 1 + every, 1 + 2·every, …, and the last day
  const every = [1, 2, 3, 5, 7, 10, 15].find((n) => (iw / Math.max(days - 1, 1)) * n >= 30) || 15;
  const xTicks = [...Array.from({ length: days }, (_, i) => i + 1).filter((d) => (d - 1) % every === 0 && (d === days || days - d >= every / 2)), days]
    .filter((d, i, a) => a.indexOf(d) === i);

  const cur = active ?? days;
  const at = series[cur - 1];
  const onPoint = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * w;
    const day = days === 1 ? 1 : Math.round(((px - PAD.left) / iw) * (days - 1)) + 1;
    setActive(Math.min(days, Math.max(1, day)));
  };
  const dayLabel = (d) => `${pad2(d)}/${month.slice(5, 7)}`;
  const whoName = !pick ? 'bạn' : who ? rows.find((u) => u.userId === who)?.userName : 'Tất cả nhân viên';

  return (
    <>
      <h3 className="group-title">Số hàng bán theo ngày</h3>
      <div className="group trend">
        {pick && <Picker label="Nhân viên" sheetTitle="Xem số bán của" value={who} onChange={setWho} clearLabel="Tất cả nhân viên"
          placeholder="Tất cả nhân viên" options={people.map((u) => ({ value: u.userId, label: u.userName }))} />}
        <div className="trend-body" ref={box}>
          <div className="trend-tip" aria-live="polite">
            <span className="trend-day">Ngày {dayLabel(cur)}</span>
            {LINES.map((l) => (
              <span key={l.key} className="trend-val"><i style={{ background: l.color }} />{l.label} <b>{fmt(at[l.key])}</b> {l.unit}</span>
            ))}
          </div>
          <svg className="trend-svg" width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="img"
            aria-label={`Số hàng bán theo ngày của ${whoName}, từ 01 đến ${fmtDate(date).slice(0, 5)}: ${LINES.map((l) => `${l.label} tổng ${fmt(totals[l.key])} ${l.unit}`).join(', ')}`}
            onPointerDown={onPoint} onPointerMove={onPoint} onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}>
            {yTicks.map((t) => (
              <g key={t}>
                <line className="trend-grid" x1={PAD.left} x2={w - PAD.right} y1={y(t)} y2={y(t)} />
                <text className="trend-axis" x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end">{fmt(t)}</text>
              </g>
            ))}
            {xTicks.map((d) => (
              <text key={d} className="trend-axis" x={x(d)} y={H - 6} textAnchor="middle">{d}</text>
            ))}
            <line className="trend-cross" x1={x(cur)} x2={x(cur)} y1={PAD.top} y2={PAD.top + ih} />
            {LINES.map((l) => (
              <path key={l.key} className="trend-line" stroke={l.color}
                d={series.map((p, i) => `${i ? 'L' : 'M'}${x(i + 1).toFixed(1)},${y(p[l.key]).toFixed(1)}`).join(' ')} />
            ))}
            {days === 1 && LINES.map((l) => <circle key={l.key} cx={x(1)} cy={y(series[0][l.key])} r="3" fill={l.color} />)}
            {LINES.map((l) => (
              <circle key={l.key} className="trend-dot" cx={x(cur)} cy={y(at[l.key])} r="4.5" fill={l.color} />
            ))}
          </svg>
          <ul className="trend-legend">
            {LINES.map((l) => (
              <li key={l.key}><i style={{ background: l.color }} />{l.label}<span className="muted">· tổng {fmt(totals[l.key])} {l.unit}</span></li>
            ))}
          </ul>
          <p className="muted small trend-hint">Chạm hoặc kéo ngang trên biểu đồ để xem từng ngày.</p>
        </div>
        <details className="trend-table">
          <summary>Xem bảng theo ngày</summary>
          <table>
            <thead><tr><th>Ngày</th>{LINES.map((l) => <th key={l.key}>{l.label} ({l.unit})</th>)}</tr></thead>
            <tbody>
              {series.map((p, i) => ({ p, d: i + 1 })).filter(({ p }) => p.nuTrang || p.nhanTron).reverse().map(({ p, d }) => (
                <tr key={d}><td>{dayLabel(d)}</td>{LINES.map((l) => <td key={l.key}>{fmt(p[l.key])}</td>)}</tr>
              ))}
            </tbody>
          </table>
          {!(totals.nuTrang || totals.nhanTron) && <p className="muted small">Chưa có số bán trong tháng.</p>}
        </details>
      </div>
    </>
  );
}
