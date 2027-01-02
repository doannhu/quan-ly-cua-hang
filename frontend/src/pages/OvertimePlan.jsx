import { useEffect, useState } from 'react';
import { api } from '../api.js';

// Lịch tăng ca / trái ca (staff): pick a day of the month and register the hours of tăng ca and / or trái ca (đổi
// sang ca khác). Sent any time (GET / PUT /payroll/requests); the admin sees them next to the timesheet in Tính lương and
// duyệt them. Open for last month, this month and next month until the admin công bố the month; what the admin already
// decided (the tăng ca or the trái ca of a day) is locked. The decisions show here once the month is công bố.
const dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const monthLabel = (ym) => `Tháng ${Number(ym.slice(5))}/${ym.slice(0, 4)}`;
const WEEK = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const weekdayOf = (iso) => ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(`${iso}T00:00:00`).getDay()];
const hoursText = (m) => (m ? String(Math.round((m / 60) * 100) / 100).replace('.', ',') : '');
// "2", "1,5", "1.5" or "1:30" -> minutes; "" -> 0; null if not a sensible number of hours
const parseHours = (v, max) => {
  const t = String(v || '').trim();
  if (!t) return 0;
  const m = t.match(/^(\d{1,2}):(\d{2})$/);
  const n = m ? Number(m[1]) * 60 + Number(m[2]) : Math.round(Number(t.replace(',', '.')) * 60);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
};
const hoursLabel = (m) => `${hoursText(m)} giờ`;

// the days of a month as calendar weeks starting on Monday (null = blank cell)
function weeksOf(month) {
  const [y, mo] = month.split('-').map(Number);
  const count = new Date(y, mo, 0).getDate();
  const lead = (new Date(y, mo - 1, 1).getDay() + 6) % 7;
  const cells = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

const STATUS = { yes: 'Đã duyệt', no: 'Không duyệt', pending: 'Chờ duyệt' };
// before công bố: only whether the admin has looked at it (seen); after: the decision
function Decision({ what, req, dec, seen }) {
  if (!req) return null;
  const text = !dec ? (seen ? 'Admin đã xem' : 'Chờ admin xem') : dec.status === 'yes' ? `${STATUS.yes} ${hoursLabel(dec.minutes)}` : STATUS[dec.status] || STATUS.pending;
  const tone = dec?.status === 'yes' ? 'ok' : dec?.status === 'no' ? 'short' : seen ? 'seen' : 'wait';
  return (
    <span className="small">
      {what} {hoursLabel(req)} · <span className={`ot-status ${tone}`}>{text}</span>
    </span>
  );
}

export default function OvertimePlan({ onBack }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState(null);
  const [form, setForm] = useState({ overtime: '', swap: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const load = (m) => api.get(`/payroll/requests${m ? `?month=${m}` : ''}`)
    .then((d) => { setData(d); setError(''); })
    .catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const open = (date) => {
    const x = data.days[date] || {};
    setPick(date);
    setMsg('');
    setForm({ overtime: hoursText(x.overtime), swap: hoursText(x.swap), note: x.note || '' });
  };
  const goMonth = (m) => { setPick(null); setMsg(''); load(m); };
  const overtime = parseHours(form.overtime, 720);
  const swap = parseHours(form.swap, 1440);
  const saved = pick ? data.days[pick] : null;
  const lock = (pick && data.locked[pick]) || {};
  const valid = overtime != null && swap != null;
  const changed = valid && pick && (overtime !== (saved?.overtime || 0) || swap !== (saved?.swap || 0) || form.note.trim() !== (saved?.note || ''));
  const send = async (body) => {
    setBusy(true);
    try {
      await api.put('/payroll/requests', { date: pick, ...body });
      await load(data.month);
      setMsg(body.overtime || body.swap ? `Đã gửi đăng ký ngày ${dm(pick)}` : `Đã xoá đăng ký ngày ${dm(pick)}`);
      setPick(null);
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };

  const months = data?.months || [];
  const at = months.indexOf(data?.month);
  const list = data ? Object.entries(data.days).sort(([a], [b]) => a.localeCompare(b)) : [];
  const total = (k) => list.reduce((t, [, x]) => t + (x[k] || 0), 0);
  return (
    <main className="page">
      <header className="nav">
        <button className="btn link back" onClick={onBack}>
          <svg width="10" height="18" viewBox="0 0 10 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 1L1 9l8 8" /></svg>
          Trang chủ
        </button>
      </header>
      <h1 className="page-title">Lịch tăng ca, trái ca</h1>
      {error && <p className="center d-warn">{error}</p>}
      {!data && !error && <p className="muted center">Đang tải…</p>}
      {data && (
        <>
          <div className="group month-pick">
            <button className="btn link month-step" aria-label="Tháng trước" disabled={at <= 0} onClick={() => goMonth(months[at - 1])}>‹</button>
            <b className="month-label">{monthLabel(data.month)}</b>
            <button className="btn link month-step" aria-label="Tháng sau" disabled={at < 0 || at >= months.length - 1} onClick={() => goMonth(months[at + 1])}>›</button>
          </div>
          <p className={`small center ot-hint${data.editable ? ' muted' : ' d-warn'}`}>
            {data.published ? 'Lương tháng này đã công bố, không sửa được nữa.'
              : data.editable ? 'Chọn ngày rồi nhập số giờ tăng ca, trái ca. Gửi lúc nào cũng được, admin sẽ duyệt khi tính lương.'
                : data.months.includes(data.month) ? 'Lương tháng này đã chốt, không sửa được nữa.' : 'Tháng này không còn đăng ký được.'}
          </p>

          <div className="group pad ot-cal">
            {WEEK.map((w) => <span key={w} className="ot-week muted small">{w}</span>)}
            {weeksOf(data.month).flat().map((d, i) => {
              if (!d) return <span key={i} />;
              const x = data.days[d];
              const lk = data.locked[d] || {};
              const locked = lk.overtime && lk.swap;
              return (
                <button key={d} className={`ot-day${x ? ' has' : ''}${pick === d ? ' on' : ''}${d === data.today ? ' today' : ''}`}
                  disabled={!data.editable || locked} onClick={() => open(d)} aria-label={`Ngày ${dm(d)}${locked ? ' (admin đã duyệt)' : ''}`}>
                  <b>{Number(d.slice(8))}</b>
                  {x?.overtime > 0 && <span className="ot-mark tc">+{hoursText(x.overtime)}</span>}
                  {x?.swap > 0 && <span className="ot-mark sw">⇄{hoursText(x.swap)}</span>}
                </button>
              );
            })}
          </div>
          <p className="muted small center ot-legend"><span className="ot-mark tc">+</span> tăng ca · <span className="ot-mark sw">⇄</span> trái ca (đổi sang ca khác) · số giờ</p>

          {pick && (
            <div className="group pad ot-form">
              <b>{weekdayOf(pick)} {dm(pick)}</b>
              <label className="rb-line">
                <span>Tăng ca</span>
                <span className="rb-pct">
                  <input className="pay-time" inputMode="decimal" placeholder="0" value={form.overtime} disabled={lock.overtime}
                    onChange={(e) => setForm({ ...form, overtime: e.target.value.slice(0, 5) })} aria-label="Số giờ tăng ca" />
                  <span className="muted small pay-unit">giờ</span>
                </span>
              </label>
              <label className="rb-line">
                <span>Trái ca <span className="muted small">(đổi sang ca khác)</span></span>
                <span className="rb-pct">
                  <input className="pay-time" inputMode="decimal" placeholder="0" value={form.swap} disabled={lock.swap}
                    onChange={(e) => setForm({ ...form, swap: e.target.value.slice(0, 5) })} aria-label="Số giờ trái ca" />
                  <span className="muted small pay-unit">giờ</span>
                </span>
              </label>
              <input className="ot-note" placeholder="Ghi chú cho admin (không bắt buộc)" maxLength={200} value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })} aria-label="Ghi chú" />
              {(lock.overtime || lock.swap) && (
                <span className="muted small">Admin đã xem {lock.overtime ? 'tăng ca' : 'trái ca'} ngày này nên phần đó không sửa được.</span>
              )}
              {!valid && <span className="small d-warn">Số giờ không hợp lệ (ví dụ 2, 1,5 hay 1:30)</span>}
              <span className="ot-actions">
                <button className="btn link" onClick={() => setPick(null)}>Huỷ</button>
                {saved && !lock.overtime && !lock.swap && <button className="btn link danger-text" disabled={busy} onClick={() => send({ overtime: 0, swap: 0 })}>Xoá</button>}
                <button className="btn confirm" disabled={busy || !changed || (!overtime && !swap && !saved)}
                  onClick={() => send({ overtime, swap, note: form.note.trim() })}>
                  {busy ? 'Đang gửi…' : 'Gửi'}
                </button>
              </span>
            </div>
          )}
          {msg && <p className="small center ot-msg">{msg}</p>}

          <h3 className="group-title">
            Đã đăng ký{list.length ? ` · ${list.length} ngày` : ''}
            {total('overtime') > 0 && ` · tăng ca ${hoursLabel(total('overtime'))}`}
            {total('swap') > 0 && ` · trái ca ${hoursLabel(total('swap'))}`}
          </h3>
          <div className="group">
            {list.map(([d, x]) => {
              const dec = data.decisions?.[d];
              return (
                <button key={d} className="row rb-row ot-row" disabled={!data.editable || (data.locked[d]?.overtime && data.locked[d]?.swap)} onClick={() => open(d)}>
                  <span className="pay-day-date">{weekdayOf(d)} {dm(d)}</span>
                  <span className="rb-name">
                    <Decision what="Tăng ca" req={x.overtime} dec={data.decisions ? dec?.overtime || { status: 'pending' } : null} seen={data.locked[d]?.overtime} />
                    <Decision what="Trái ca" req={x.swap} dec={data.decisions ? dec?.swap || { status: 'pending' } : null} seen={data.locked[d]?.swap} />
                    {x.note && <span className="muted small">{x.note}</span>}
                  </span>
                </button>
              );
            })}
            {!list.length && <p className="muted small pad">Chưa đăng ký ngày nào tháng này.</p>}
          </div>
        </>
      )}
    </main>
  );
}
