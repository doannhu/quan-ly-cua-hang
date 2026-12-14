import { useState } from 'react';
import { Segmented, fmt, fmtDate } from '../components/ui.jsx';

// Admin sales dashboard (from GET /admin/sales): staff ranked by their sales bonus (thưởng bán hàng), most first, ★ on
// the top 3, and a pie of each staff member's share of the bonus. Nữ trang (món) and nhẫn tròn 9999 (chỉ) are different
// units, so the bonus (món × rate + chỉ × rate, rates set by the admin) is what puts them on one scale. The pie shows the top 5 and folds the rest into "Khác" so it keeps
// at most 6 colours; the ranked list beside it carries every name and figure.
const PIE_SLOTS = 5;
const pct = (v, all) => (all ? Math.round((v / all) * 1000) / 10 : 0);
const fmtPct = (p) => `${p.toLocaleString('vi-VN')}%`;

// SVG path of a pie slice from angle a0 to a1 (radians, 0 = 12 o'clock, clockwise)
function slicePath(cx, cy, r, a0, a1) {
  const pt = (a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  const [x0, y0] = pt(a0);
  const [x1, y1] = pt(a1);
  return `M${cx},${cy} L${x0},${y0} A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1},${y1} Z`;
}

export default function SalesDashboard({ data, date, isToday }) {
  const [period, setPeriod] = useState('month'); // day | month
  const [hover, setHover] = useState(null); // index of the pie slice under the pointer / last tapped
  const value = (u) => (period === 'day' ? u.dayBonus : u.monthBonus) || 0; // đồng
  // per kind for the period: nữ trang (món) and nhẫn tròn 9999 (chỉ) shown apart in the ranking
  const kinds = (u) => (period === 'day' ? u.daily?.find((d) => d.date === date) : u.monthByKind) || { nuTrang: 0, nhanTron: 0 };
  const ranked = data.rows.filter((u) => value(u) > 0).sort((a, b) => value(b) - value(a) || a.userName.localeCompare(b.userName, 'vi'));
  const all = ranked.reduce((t, u) => t + value(u), 0);

  // nữ trang (món) and nhẫn tròn 9999 (chỉ) added up over a list of staff
  const kindSum = (list) => {
    const r3 = (n) => Math.round(n * 1000) / 1000;
    return { nuTrang: r3(list.reduce((t, u) => t + (kinds(u).nuTrang || 0), 0)), nhanTron: r3(list.reduce((t, u) => t + (kinds(u).nhanTron || 0), 0)) };
  };
  const kindText = (k) => `${fmt(k.nuTrang)} món & ${fmt(k.nhanTron)} chỉ`;
  const money = (n) => `${fmt(n)}đ`;
  const slices = ranked.slice(0, PIE_SLOTS).map((u, i) => ({ key: u.userId, name: u.userName, value: value(u), kinds: kindSum([u]), color: `var(--series-${i + 1})` }));
  const rest = ranked.slice(PIE_SLOTS);
  if (rest.length) {
    slices.push({ key: 'other', name: `Khác (${rest.length} người)`, value: rest.reduce((t, u) => t + value(u), 0), kinds: kindSum(rest), color: 'var(--series-other)' });
  }
  let a = 0;
  const arcs = slices.map((s) => {
    const a0 = a;
    a += (s.value / all) * 2 * Math.PI;
    return { ...s, a0, a1: a, pct: pct(s.value, all) };
  });
  const shown = hover != null && arcs[hover] ? arcs[hover] : null;
  const dayText = isToday ? 'hôm nay' : fmtDate(date).slice(0, 5);

  return (
    <>
      <h3 className="group-title">Xếp hạng bán hàng · theo thưởng</h3>
      <div className="view-switch">
        <Segmented options={[{ value: 'day', label: `Ngày ${fmtDate(date).slice(0, 5)}` }, { value: 'month', label: `Tháng đến ${fmtDate(date).slice(0, 5)}` }]}
          value={period} onChange={(v) => { setPeriod(v); setHover(null); }} />
      </div>
      {!ranked.length ? (
        <p className="muted small sale-check-empty">Chưa có số bán {period === 'day' ? dayText : 'trong tháng'}.</p>
      ) : (
        <>
          <div className="group dash-pie">
            <svg viewBox="0 0 160 160" width="160" height="160" role="img"
              aria-label={`Tỉ lệ thưởng bán hàng của từng nhân viên: ${arcs.map((s) => `${s.name} ${kindText(s.kinds)}, thưởng ${money(s.value)}, ${fmtPct(s.pct)}`).join('; ')}`}
              onMouseLeave={() => setHover(null)}>
              {arcs.length === 1 ? (
                <circle cx="80" cy="80" r="72" fill={arcs[0].color} onMouseEnter={() => setHover(0)} onClick={() => setHover(0)} />
              ) : arcs.map((s, i) => (
                <path key={s.key} d={slicePath(80, 80, hover === i ? 76 : 72, s.a0, s.a1)} fill={s.color}
                  className="dash-slice" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
              ))}
            </svg>
            <div className="dash-pie-side">
              <div className="dash-pie-tip" aria-live="polite">
                {shown ? (
                  <><b>{shown.name}</b><span>{kindText(shown.kinds)}</span><span>Thưởng {money(shown.value)} · {fmtPct(shown.pct)}</span></>
                ) : (
                  <><b>{kindText(kindSum(ranked))}</b><span>Thưởng {money(all)}</span><span className="muted">Tất cả nhân viên · {period === 'day' ? `Ngày ${dayText}` : `Từ 01 đến ${fmtDate(date).slice(0, 5)}`}</span></>
                )}
              </div>
              <ul className="dash-legend">
                {arcs.map((s, i) => (
                  <li key={s.key} className={hover === i ? 'on' : ''} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
                    <i style={{ background: s.color }} />
                    <span className="dash-legend-name">{s.name}</span>
                    <span className="muted">{fmtPct(s.pct)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="group">
            {ranked.map((u, i) => (
              <div key={u.userId} className="row dash-rank">
                <span className={`dash-pos${i < 3 ? ' top' : ''}`}>{i < 3 ? <span aria-label={`Hạng ${i + 1}`}>★</span> : i + 1}</span>
                <span className="row-label dash-who">
                  <span className="dash-name">
                    {u.userName}
                    {i < 3 && <span className="muted small"> · hạng {i + 1}</span>}
                  </span>
                  <span className="dash-kinds">
                    <span>Nữ trang <b>{fmt(kinds(u).nuTrang)}</b> món</span>
                    <span>Nhẫn tròn 9999 <b>{fmt(kinds(u).nhanTron)}</b> chỉ</span>
                  </span>
                </span>
                <span className="dash-val">
                  <b>{money(value(u))}</b>
                  <span className="muted small">{fmtPct(pct(value(u), all))}</span>
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
