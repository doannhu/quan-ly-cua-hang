import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { PencilIcon } from '../components/icons.jsx';
import { Segmented, fmt, fmtDate, useDialog } from '../components/ui.jsx';
import { SALE_KINDS, SelfCheck, cleanQty, kindAmounts } from './SalesReport.jsx';

// Kiểm tra số bán hàng (staff, from the home screen). Theo tháng: every day of a month the staff member reported, written
// vs invoices per kind, and the month's totals. Theo ngày: pick a day, see the sales report sent for it and, at once, its
// nữ trang and nhẫn tròn 9999 against the PMV files the admin checked (or that the admin has no file data for that day yet).
// Chỉnh sửa: the staff member corrects their report (quantities, invoice numbers) and sends it again
// (PUT /sales/mine/:id); the first numbers are kept and shown, as with the admin's corrections.
const localToday = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
};
const weekdayOf = (iso) => {
  const w = new Date(`${iso}T00:00:00`).toLocaleDateString('vi-VN', { weekday: 'long' });
  return w.charAt(0).toUpperCase() + w.slice(1);
};

// invoice numbers typed in one box: "40, 66" / "40 66" / "40/66" -> ['40', '66'] (tokens without a digit dropped)
const contractList = (text) => [...new Set(text.split(/[\s,;/]+/).map((c) => c.trim()).filter((c) => /\d/.test(c)))];
const dm = (iso) => fmtDate(iso).slice(0, 5);

function SentEntry({ e, date, check, ask, onSaved }) {
  const [form, setForm] = useState(null); // { nuTrang: { qty, contracts }, nhanTron: … } as text while editing
  const [busy, setBusy] = useState(false);
  const edit = () => setForm(Object.fromEntries(SALE_KINDS.map(({ key }) => [key, { qty: String(e[key]?.qty ?? 0), contracts: (e[key]?.contracts || []).join(', ') }])));
  const set = (key, field, v) => setForm((f) => ({ ...f, [key]: { ...f[key], [field]: v } }));
  const body = () => Object.fromEntries(SALE_KINDS.map(({ key }) => [key, { qty: Number(form[key].qty) || 0, contracts: contractList(form[key].contracts) }]));
  const send = () => {
    const b = body();
    ask({
      title: 'Nộp lại số bán?',
      message: `Ngày ${fmtDate(date)} · Ca ${e.shift}\nTrước: ${kindAmounts(e)}\nSau: ${kindAmounts(b)}\n\nSố bạn nhập lần đầu vẫn được lưu lại để quản lý xem.`,
      actions: [{ label: 'Hủy' }, {
        label: 'Nộp lại', style: 'bold',
        onClick: async () => {
          setBusy(true);
          try { await api.put(`/sales/mine/${e.id}`, b); setForm(null); onSaved(); }
          catch (err) { ask({ title: 'Không nộp lại được', message: err.message, actions: [{ label: 'OK', style: 'bold' }] }); }
          finally { setBusy(false); }
        },
      }],
    });
  };
  // per kind, what the invoices say when it differs from what was written
  const suggest = Object.fromEntries(SALE_KINDS.map(({ key }) => [key, check?.mine?.kinds?.[key]?.ok === false ? check.mine.kinds[key].expected : null]));
  return (
    <div className="group">
      <div className="row">
        <b>Ca {e.shift} · {e.storeName}</b>
        <span className="muted small">{e.time}</span>
      </div>
      {!form && SALE_KINDS.map(({ key, label, unit }) => (
        <div key={key} className="row sale-done-row">
          <span className="row-label">
            {label}
            {e[key]?.contracts?.length > 0 && <span className="muted small sale-contracts">HĐ: {e[key].contracts.join(', ')}</span>}
          </span>
          <b>{fmt(e[key]?.qty || 0)} {unit}</b>
        </div>
      ))}
      {form && (
        <div className="sale-edit check-edit">
          {SALE_KINDS.map(({ key, label, unit, decimal }) => (
            <div key={key} className="sale-edit-kind">
              <label className="sale-line">
                <span>{label}</span>
                <span className="sale-qty-input">
                  <input inputMode={decimal ? 'decimal' : 'numeric'} value={form[key].qty} aria-label={`${label} (${unit})`}
                    onChange={(ev) => set(key, 'qty', cleanQty(ev.target.value, decimal))} />
                  <span className="sale-unit">{unit}</span>
                </span>
              </label>
              {suggest[key] != null && Number(form[key].qty) !== suggest[key] && (
                <button className="btn link check-suggest" onClick={() => set(key, 'qty', String(suggest[key]))}>
                  Dùng số theo hóa đơn: {fmt(suggest[key])} {unit}
                </button>
              )}
              <textarea rows={2} value={form[key].contracts} placeholder="Số hóa đơn, cách nhau bằng dấu phẩy" aria-label={`Số hóa đơn ${label}`}
                onChange={(ev) => set(key, 'contracts', ev.target.value)} />
            </div>
          ))}
          <div className="sale-edit-actions">
            <button className="btn" onClick={() => setForm(null)} disabled={busy}>Hủy</button>
            <button className="btn primary" onClick={send} disabled={busy}>{busy ? 'Đang nộp…' : 'Nộp lại'}</button>
          </div>
        </div>
      )}
      {!form && (
        <div className="row check-edit-row">
          <span className="muted small">
            {e.editCount > 0 && e.original
              ? `${e.editedRole === 'staff' ? 'Bạn đã sửa' : 'Quản lý đã sửa'}${e.editedAt ? ` lúc ${dm(e.editedAt.slice(0, 10))} ${e.editedAt.slice(11)}` : ''} · lần đầu: ${kindAmounts(e.original)}`
              : ''}
          </span>
          <button className="btn link sale-edit-btn" onClick={edit}><PencilIcon size={16} /> Chỉnh sửa</button>
        </div>
      )}
    </div>
  );
}

// one kind of a day or the month: written / invoices and Đủ · Dư · Thiếu (or that it could not be checked)
function KindLine({ label, unit, k, written = k.reported }) {
  return (
    <div className="mc-kind">
      <span className="mc-kind-label">{label}</span>
      <span className="mc-kind-nums">{fmt(written)}{k.expected == null ? '' : ` / ${fmt(k.expected)}`} {unit}</span>
      {k.ok == null && k.expected == null ? <span className="muted small mc-kind-state">chưa có dữ liệu</span>
        : (k.ok ?? k.diff === 0) ? <b className="d-ok mc-kind-state">✓ Đủ</b>
          : <b className={`mc-kind-state ${k.diff < 0 ? 'd-short' : 'd-over'}`}>{k.diff < 0 ? 'Ít hơn' : 'Nhiều hơn'} {fmt(Math.abs(k.diff))}</b>}
    </div>
  );
}

// the month: every day the staff member sent a report, with what they wrote and what the invoices say; tap a day to
// see it and correct it
function MonthView({ month, setMonth, today, onPick }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setData(null);
    setError('');
    api.get(`/sales/mine/pmv-month?month=${month}`).then(setData).catch((e) => setError(e.message));
  }, [month]);
  const [y, m] = month.split('-');
  return (
    <>
      {/* month picker in Vietnamese (the browser's own month box follows the phone's language) */}
      <div className="group month-pick">
        <button className="btn link month-step" aria-label="Tháng trước" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
        <b className="month-label">Tháng {Number(m)}/{y}</b>
        <button className="btn link month-step" aria-label="Tháng sau" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
      </div>
      {error && <p className="self-check-msg danger-text">{error}</p>}
      {!data && !error && <p className="muted center">Đang tải…</p>}
      {data && !data.days.length && <p className="self-check-msg self-check-none">ⓘ Bạn chưa nộp báo cáo bán hàng nào trong tháng {Number(m)}/{y}.</p>}
      {data && data.days.length > 0 && (
        <>
          <h3 className="group-title">Cả tháng {Number(m)}/{y} · {data.days.length} ngày đã nộp</h3>
          <div className={`group self-check-card ${data.wrongDays ? 'bad' : data.checkedDays ? 'ok' : 'none'}`}>
            <div className="self-check-head">
              <b>{!data.checkedDays ? 'ⓘ Chưa có ngày nào có dữ liệu để kiểm tra'
                : data.wrongDays ? `⚠ ${data.wrongDays} ngày cần kiểm tra lại số hàng bán đã nộp` : '✓ Các ngày đã kiểm tra đều đúng'}</b>
              <span className="muted small">
                Đã kiểm tra {data.checkedDays}/{data.days.length} ngày (ngày quản lý đã tải file PMV). Số: đã nộp / trên HĐ trong PMV; «Nhiều hơn», «Ít hơn» là số đã nộp so với HĐ.
              </span>
            </div>
            {SALE_KINDS.map(({ key, label, unit }) => {
              const t = data.totals[key];
              return (
                <div key={key} className="mc-total">
                  <KindLine label={label} unit={unit} written={t.checkedDays ? t.reportedChecked : t.reported}
                    k={{ expected: t.checkedDays ? t.expected : null, diff: t.diff, ok: t.checkedDays ? (key === 'nhanTron' ? Math.abs(t.diff) < 0.1 - 1e-9 : t.diff === 0) : null }} />
                  <span className="muted small">Cả tháng bạn ghi {fmt(t.reported)} {unit}{t.wrongDays ? ` · ${t.wrongDays} ngày lệch` : ''}</span>
                </div>
              );
            })}
          </div>

          <h3 className="group-title">Từng ngày · bấm để xem và sửa</h3>
          <div className="group">
            {data.days.map((d) => (
              <button key={d.date} className={`row mc-day${d.ok === false ? ' bad' : ''}`} onClick={() => onPick(d.date)}>
                <span className="mc-day-date">
                  <b>{fmtDate(d.date).slice(0, 5)}</b>
                  <span className="muted small">{weekdayOf(d.date)}</span>
                </span>
                <span className="mc-day-kinds">
                  {SALE_KINDS.map(({ key, label, unit }) => <KindLine key={key} label={SHORT[key] || label} unit={unit} k={d.kinds[key]} />)}
                </span>
                <svg className="chevron" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1 1l6 6-6 6" /></svg>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

// '2026-12' ± n months -> '2027-01'
const shiftMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const SHORT = { nhanTron: 'Nhẫn 9999' }; // short labels for the day rows
const VIEWS = [{ value: 'month', label: 'Theo tháng' }, { value: 'day', label: 'Theo ngày' }];

export default function SalesCheck({ onBack, onOpenSales }) {
  const [view, setView] = useState('month');
  const [month, setMonth] = useState(() => localToday().slice(0, 7));
  const [date, setDate] = useState(localToday);
  const [mine, setMine] = useState(null);
  const [error, setError] = useState('');
  const [check, setCheck] = useState(null); // last SelfCheck result, for "Dùng số theo hóa đơn"
  const [round, setRound] = useState(0); // bumped after sending again: reload and check again
  const [dialog, ask] = useDialog();
  useEffect(() => {
    if (view !== 'day') return;
    setMine(null);
    setError('');
    setCheck(null);
    api.get(`/sales/mine?date=${date}`).then(setMine).catch((e) => setError(e.message));
  }, [date, round, view]);
  const today = mine?.today || localToday();
  const sent = mine?.entries || [];
  const pickDay = (d) => { setDate(d); setView('day'); window.scrollTo(0, 0); };
  return (
    <main className="page">
      <header className="nav">
        <button className="btn link back" onClick={onBack}>
          <svg width="10" height="18" viewBox="0 0 10 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 1L1 9l8 8" /></svg>
          Trang chủ
        </button>
      </header>
      <h1 className="page-title">Kiểm tra số bán hàng</h1>
      <div className="view-switch">
        <Segmented options={VIEWS} value={view} onChange={(v) => { if (v === 'month') setMonth(date.slice(0, 7)); setView(v); }} />
      </div>

      {view === 'month' && <MonthView month={month} setMonth={setMonth} today={today} onPick={pickDay} />}

      {view === 'day' && (
      <>
      <div className="group">
        <label className="row">
          <span className="row-label">Ngày</span>
          <input type="date" aria-label="Ngày cần kiểm tra" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
      </div>
      <p className="muted small sale-hint">{weekdayOf(date)}, {fmtDate(date)}{date === today ? ' · hôm nay' : ''}. Đối chiếu số nữ trang và nhẫn tròn 9999 bạn đã nhập với dữ liệu PMV quản lý đã tải.</p>

      {error && <p className="self-check-msg danger-text">{error}</p>}
      {!mine && !error && <p className="muted center">Đang tải…</p>}
      {mine && !sent.length && (
        <>
          <p className="self-check-msg self-check-none">ⓘ Bạn chưa nộp báo cáo bán hàng ngày {fmtDate(date)}.</p>
          <button className="btn link block" onClick={onOpenSales}>Mở Báo cáo bán hàng</button>
        </>
      )}
      {sent.length > 0 && (
        <>
          <h3 className="group-title">Số bạn đã nhập</h3>
          {sent.map((e) => <SentEntry key={e.id} e={e} date={date} check={check} ask={ask} onSaved={() => setRound((n) => n + 1)} />)}
          <SelfCheck key={`${date}-${round}`} date={date} auto onResult={setCheck}
            fixHint="Bấm «Chỉnh sửa» ở trên để sửa và nộp lại." />
        </>
      )}
      <button className="btn link block" onClick={() => { setMonth(date.slice(0, 7)); setView('month'); }}>‹ Xem cả tháng {Number(date.slice(5, 7))}</button>
      </>
      )}
      {dialog}
    </main>
  );
}
