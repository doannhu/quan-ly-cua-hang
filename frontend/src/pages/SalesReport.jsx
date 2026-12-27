import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { CheckIcon } from '../components/icons.jsx';
import { Picker, Row, Segmented, fmt, fmtDate, useDialog } from '../components/ui.jsx';
import SalesTrend from './SalesTrend.jsx';

// Selling happens in Ca 1 or Ca 2 (the "Giao ca 1-2" of Báo cáo hàng thực tế is a stock count, not a shift)
const SALE_SHIFTS = [{ value: 1, label: 'Ca 1' }, { value: 2, label: 'Ca 2' }];
// the two kinds staff enter: nữ trang = every other kind of gold, counted in items (món); Nhẫn tròn 9999 counted by
// weight in chỉ (may be a decimal, e.g. 5.2). The two units are never added together.
export const SALE_KINDS = [
  { key: 'nuTrang', label: 'Nữ trang', unit: 'món', qtyLabel: 'Số món đã bán', hint: 'Tất cả các loại vàng, trừ nhẫn tròn 9999 · tính theo số món' },
  { key: 'nhanTron', label: 'Nhẫn tròn 9999', unit: 'chỉ', qtyLabel: 'Số chỉ đã bán', hint: 'Tính theo trọng lượng (chỉ), ví dụ 5.2', decimal: true },
];
// "12 món · 5,2 chỉ" for { nuTrang, nhanTron } (numbers or { qty })
export const kindAmounts = (x) => SALE_KINDS.map(({ key, unit }) => `${fmt(x?.[key]?.qty ?? x?.[key] ?? 0)} ${unit}`).join(' · ');
const defaultShift = () => (new Date().getHours() < 14 ? 1 : 2);
const info = (title, message) => ({ title, message, actions: [{ label: 'OK', style: 'bold' }] });
let seq = 0;
const contractRow = (value = '', fresh = false) => ({ key: ++seq, value, fresh });
// form state of one kind: { qty: '12', contracts: [{ key, value }] } (always at least one contract row)
const kindForm = (saved) => ({
  qty: saved?.qty ? String(saved.qty) : '',
  contracts: saved?.contracts?.length ? saved.contracts.map((c) => contractRow(c)) : [contractRow()],
});
const emptyForm = () => ({ nuTrang: kindForm(), nhanTron: kindForm() });
const round3 = (n) => Math.round(n * 1000) / 1000;
const qtyOf = (k) => round3(parseFloat(k.qty) || 0); // blank = 0
// what the quantity box keeps: digits only, or for a decimal kind digits with one "." (a typed "," counts as ".")
// and at most 3 decimals
export const cleanQty = (v, decimal) => {
  if (!decimal) return v.replace(/\D/g, '');
  const [int, ...rest] = v.replace(/,/g, '.').replace(/[^\d.]/g, '').split('.');
  return rest.length ? `${int || '0'}.${rest.join('').slice(0, 3)}` : int;
};
const contractsOf = (k) => k.contracts.map((c) => c.value.trim()).filter(Boolean);
// today as YYYY-MM-DD on this device
const localToday = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
};
const dm = (iso) => fmtDate(iso).slice(0, 5); // "06/12"
// "Thứ Năm, 18/12/2026" and how far it is from today ("hôm nay", "hôm qua", "3 ngày trước"): the sales day is shown big
// before and after sending, as staff often leave the calendar on the wrong day
const weekdayOf = (iso) => {
  const w = new Date(`${iso}T00:00:00`).toLocaleDateString('vi-VN', { weekday: 'long' });
  return w.charAt(0).toUpperCase() + w.slice(1);
};
const daysBefore = (iso, today) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${iso}T00:00:00Z`)) / 864e5);
const relDay = (iso, today) => ({ 0: 'hôm nay', 1: 'hôm qua' })[daysBefore(iso, today)] ?? `${daysBefore(iso, today)} ngày trước`;
function SaleDay({ date, today, prefix = 'Số bán của ngày' }) {
  const past = date !== today;
  return (
    <span className={`sale-day${past ? ' past' : ''}`}>
      <span className="sale-day-label">{prefix}</span>
      <span className="sale-day-date">{weekdayOf(date)}, {fmtDate(date)}</span>
      <span className="sale-day-rel">{past ? `⚠ ${relDay(date, today)}` : 'Hôm nay'}</span>
    </span>
  );
}

// Kiểm tra số bán đã nhập: the staff member's nữ trang (món) and nhẫn tròn 9999 (chỉ) of the day against the PMV files the admin checked
// (GET /sales/mine/pmv), only their own invoices. No file data for that day yet: says so.
// auto: check at once (the Kiểm tra số bán hàng page) instead of waiting for the button
// one invoice as the PMV files have it
const invoiceText = (c) => {
  if (!c.inFile) return 'chưa có trong dữ liệu';
  const parts = [];
  if (c.items > 0) parts.push(`nữ trang ${fmt(c.items)} món`);
  if (c.bought > 0) parts.push(`nhẫn bán ${fmt(c.sold)} − mua ${fmt(c.bought)} = ${fmt(c.net)} chỉ`);
  else if (c.net > 0) parts.push(`nhẫn ${fmt(c.net)} chỉ`);
  return parts.join(' · ') || 'không có nữ trang / nhẫn 9999';
};
export function SelfCheck({ date, auto = false, onResult, fixHint = 'Cần sửa thì vào «Kiểm tra số bán hàng» ở trang chủ để chỉnh sửa và nộp lại.' }) {
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(auto);
  const run = async () => {
    setBusy(true);
    try {
      const r = await api.get(`/sales/mine/pmv?date=${date}`);
      setRes(r);
      onResult?.(r);
    } catch (e) { setRes({ error: e.message }); } finally { setBusy(false); }
  };
  useEffect(() => { if (auto) run(); }, []);
  const m = res?.mine;
  return (
    <div className="self-check">
      <button className="btn self-check-btn" onClick={run} disabled={busy}>
        {busy ? 'Đang kiểm tra…' : res ? 'Kiểm tra lại' : 'Kiểm tra số bán đã nhập'}
      </button>
      {res?.error && <p className="self-check-msg danger-text">{res.error}</p>}
      {res && !res.error && !res.available && (
        <p className="self-check-msg self-check-none">ⓘ Chưa có thông tin từ admin để kiểm tra ngày {fmtDate(date)}. Bạn thử lại sau khi quản lý tải file PMV của ngày này.</p>
      )}
      {res?.available && !m && <p className="self-check-msg self-check-none">ⓘ Bạn chưa nộp báo cáo bán hàng ngày {fmtDate(date)}.</p>}
      {m && (
        <div className={`group self-check-card ${m.ok ? 'ok' : 'bad'}`}>
          <div className="self-check-head">
            <b>{m.ok ? '✓ Số bán nhập đúng' : '⚠ Kiểm tra lại số hàng bán đã nộp'}</b>
            <span className="muted small">Theo dữ liệu PMV quản lý tải{res.updatedAt ? ` lúc ${dm(res.updatedAt.slice(0, 10))} ${res.updatedAt.slice(11)}` : ''}</span>
          </div>
          {SALE_KINDS.map(({ key, label, unit }) => {
            const k = m.kinds[key];
            return (
              <div key={key} className="self-check-kind">
                <div className="self-check-kind-head">
                  <b>{label}</b>
                  {k.ok == null ? <span className="muted small">chưa kiểm tra được</span>
                    : k.ok ? <b className="d-ok">✓ Đúng</b>
                      : <b className={k.diff < 0 ? 'd-short' : 'd-over'}>⚠ Cần kiểm tra</b>}
                </div>
                {k.ok === false && (
                  <p className={`self-check-diff ${k.diff < 0 ? 'd-short' : 'd-over'}`}>
                    Số đã nộp {k.diff < 0 ? 'ít' : 'nhiều'} hơn số trên HĐ trong PMV {fmt(Math.abs(k.diff))} {unit}
                  </p>
                )}
                <div className="self-check-kind-nums muted small">
                  Bạn ghi <b>{fmt(k.reported)} {unit}</b> · theo hóa đơn <b>{k.expected == null ? '—' : `${fmt(k.expected)} ${unit}`}</b>
                  {key === 'nhanTron' && k.ok && k.diff !== 0 && ` · lệch ${fmt(Math.abs(k.diff))} chỉ do làm tròn (dưới 0,1 chỉ nên tính là đúng)`}
                </div>
              </div>
            );
          })}
          {m.contracts.length > 0 && (
            <ul className="pmv-contracts self-check-list">
              {m.contracts.map((c) => (
                <li key={c.raw} className={c.inFile ? '' : 'missing'}>
                  <span>HĐ {c.no}</span>
                  <span>{invoiceText(c)}</span>
                </li>
              ))}
            </ul>
          )}
          {res.itemsKnown === false && (
            <p className="small self-check-foot self-check-partial">Dữ liệu ngày này được tải trước khi app đọc số món nữ trang; nữ trang sẽ kiểm tra được khi quản lý tải lại file.</p>
          )}
          {res.sources?.length === 1 && (
            <p className="small self-check-foot self-check-partial">
              Quản lý mới tải file {res.sources[0] === 'doiBu' ? 'giao dịch đổi bù' : 'giao dịch mua bán'} của ngày này; hóa đơn
              {res.sources[0] === 'doiBu' ? ' mua bán' : ' đổi bù'} có thể chưa có trong dữ liệu.
            </p>
          )}
          {!m.ok && <p className="muted small self-check-foot">Nữ trang = số món bán ra; nhẫn tròn = số chỉ 9999 bán ra − 9999 mua vào của khách. {fixHint}</p>}
        </div>
      )}
    </div>
  );
}

// Báo cáo bán hàng (staff): per day (picked from the calendar, today by default) the nữ trang sold (món) and the nhẫn
// tròn 9999 sold (chỉ), each with its invoice numbers. One report per day (Ca 1 or Ca 2), sent once: a day already reported
// shows what was sent, read-only. Below: the month so far and the bonus.
export default function SalesReport({ user, onBack }) {
  const [dialog, ask] = useDialog();
  const [catalog, setCatalog] = useState(null);
  const [date, setDate] = useState(localToday);
  const [mine, setMine] = useState(null); // GET /sales/mine?date=
  const [shift, setShift] = useState(defaultShift);
  const [storeId, setStoreId] = useState(() => localStorage.getItem('lastStore') || '');
  const [form, setForm] = useState(emptyForm);
  const [now, setNow] = useState(new Date());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  const loadMine = () => api.get(`/sales/mine?date=${date}`).then(setMine).catch((e) => ask(info('Lỗi', e.message)));
  useEffect(() => {
    api.get('/stores').then(setCatalog).catch((e) => ask(info('Lỗi', e.message)));
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { setMine(null); loadMine(); }, [date]);
  const today = mine?.today || localToday();
  const isToday = date === today;
  const dayLabel = isToday ? 'hôm nay' : `ngày ${fmtDate(date)}`;

  const sent = mine?.entries || []; // reports already sent for the day (more than one only from before the rule)
  useEffect(() => { setForm(emptyForm()); }, [date]);

  const store = catalog?.find((s) => s.id === storeId);
  const formAmounts = Object.fromEntries(SALE_KINDS.map(({ key }) => [key, qtyOf(form[key])]));
  const pickStore = (id) => {
    setStoreId(id);
    localStorage.setItem('lastStore', id);
  };
  const patchKind = (key, fn) => setForm((f) => ({ ...f, [key]: fn(f[key]) }));
  const setContract = (key, rk, value) =>
    patchKind(key, (k) => ({ ...k, contracts: k.contracts.map((c) => (c.key === rk ? { ...c, value } : c)) }));
  const addContract = (key) => patchKind(key, (k) => ({ ...k, contracts: [...k.contracts, contractRow('', true)] }));
  const removeContract = (key, rk) =>
    patchKind(key, (k) => {
      const rest = k.contracts.filter((c) => c.key !== rk);
      return { ...k, contracts: rest.length ? rest : [contractRow()] };
    });

  const problem = (() => {
    if (!storeId) return 'Vui lòng chọn cửa hàng';
    for (const { key, label } of SALE_KINDS) {
      const list = contractsOf(form[key]);
      const dup = list.find((c, i) => list.indexOf(c) !== i);
      if (dup) return `${label}: số hóa đơn «${dup}» ghi 2 lần`;
      if (list.length && !qtyOf(form[key])) return `${label}: có số hóa đơn nhưng chưa nhập ${key === 'nhanTron' ? 'số chỉ' : 'số món'}`;
    }
    return '';
  })();

  const submit = async () => {
    setBusy(true);
    try {
      const body = { date, storeId, shift };
      for (const { key } of SALE_KINDS) body[key] = { qty: qtyOf(form[key]), contracts: contractsOf(form[key]) };
      const saved = await api.put('/sales', body);
      setDone(saved);
      loadMine();
    } catch (e) {
      ask(info('Không thể nộp', e.message));
    } finally {
      setBusy(false);
    }
  };
  const confirm = () => {
    if (problem) return ask(info('Chưa đủ thông tin', problem));
    const lines = SALE_KINDS.map(({ key, label, unit }) => {
      const list = contractsOf(form[key]);
      return `• ${label}: ${fmt(qtyOf(form[key]))} ${unit}${list.length ? `\n   HĐ: ${list.join(', ')}` : ''}`;
    }).join('\n');
    ask({
      title: 'Nộp số bán',
      message: (
        <>
          <SaleDay date={date} today={today} />
          {`${store.name} · Ca ${shift}\n${lines}\n\n`}
          {isToday ? '' : 'Kiểm tra lại: đúng ngày bán chưa? Sai ngày thì bấm Hủy rồi đổi ngày trên lịch.\n'}
          Mỗi ngày chỉ nộp 1 lần, nộp rồi không sửa được.
        </>
      ),
      actions: [{ label: 'Hủy' }, { label: 'Nộp', style: 'bold', onClick: submit }],
    });
  };

  if (done) {
    return (
      <main className="page center-screen">
        <div className="check"><CheckIcon size={44} /></div>
        <h1 className="center">Đã nộp số bán</h1>
        <SaleDay date={done.date} today={today} prefix="Đã nộp cho ngày" />
        <p className="muted center">{done.storeName} · Ca {done.shift}</p>
        <div className="group">
          {SALE_KINDS.map(({ key, label, unit }) => (
            <div key={key} className="row sale-done-row">
              <span className="row-label">
                {label}
                {done[key].contracts.length > 0 && <span className="muted small sale-contracts">HĐ: {done[key].contracts.join(', ')}</span>}
              </span>
              <b>{fmt(done[key].qty)} {unit}</b>
            </div>
          ))}
        </div>
        <button className="btn primary block" onClick={() => setDone(null)}>Xem báo cáo bán hàng</button>
        <button className="btn link block" onClick={onBack}>Về trang chủ</button>
      </main>
    );
  }

  const month = date.slice(5, 7);
  return (
    <main className="page">
      <header className="nav">
        <button className="btn link back" onClick={onBack}>
          <svg width="10" height="18" viewBox="0 0 10 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 1L1 9l8 8" /></svg>
          Trang chủ
        </button>
      </header>
      <h1 className="page-title">Báo cáo bán hàng</h1>

      <div className="group">
        <Row label="Nhân viên"><span>{user.name}</span></Row>
        <label className="row">
          <span className="row-label">Ngày</span>
          <input type="date" aria-label="Ngày bán" value={date} max={mine?.today || localToday()}
            onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        <Row label="Thời gian"><span>{now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span></Row>
        {mine && !sent.length && (
          <div className="row shift-row">
            <span className="row-label">Ca làm</span>
            <Segmented options={SALE_SHIFTS} value={shift} onChange={setShift} />
          </div>
        )}
      </div>

      {!mine && <p className="muted center">Đang tải…</p>}
      {mine && !sent.length && <SaleDay date={date} today={today} prefix="Đang nhập số bán cho ngày" />}

      {sent.length > 0 && (
        <>
          <p className="muted small sale-hint">Đã nộp báo cáo bán hàng {dayLabel}. Mỗi ngày chỉ nộp 1 lần; cần sửa thì vào «Kiểm tra số bán hàng» ở trang chủ.</p>
          {sent.map((e) => (
            <div key={e.id} className="group">
              <div className="row">
                <b>Ca {e.shift} · {e.storeName}</b>
                <span className="muted small">{e.enteredOn ? `nhập ${dm(e.enteredOn)} ` : ''}{e.time}</span>
              </div>
              {SALE_KINDS.map(({ key, label, unit }) => (
                <div key={key} className="row sale-done-row">
                  <span className="row-label">
                    {label}
                    {e[key]?.contracts?.length > 0 && <span className="muted small sale-contracts">HĐ: {e[key].contracts.join(', ')}</span>}
                  </span>
                  <b>{fmt(e[key]?.qty || 0)} {unit}</b>
                </div>
              ))}
              {e.editCount > 0 && e.original && (
                <p className="muted small sale-edited-note">
                  {e.editedRole === 'staff' ? 'Bạn đã sửa' : 'Quản lý đã sửa'}{e.editedAt ? ` lúc ${dm(e.editedAt.slice(0, 10))} ${e.editedAt.slice(11)}` : ''}. Số nhập lần đầu: {kindAmounts(e.original)}
                </p>
              )}
            </div>
          ))}
          <SelfCheck key={date} date={date} />
        </>
      )}

      {mine && !sent.length && (
        <div className="group">
          <Picker label="Cửa hàng" value={storeId} onChange={pickStore} placeholder={catalog ? 'Chọn…' : 'Đang tải…'}
            options={(catalog || []).map((s) => ({ value: s.id, label: s.name }))} />
        </div>
      )}

      {mine && !sent.length && SALE_KINDS.map(({ key, label, hint, decimal, unit, qtyLabel }) => {
        const k = form[key];
        return (
          <section key={key}>
            <div className="counter-head"><h2>{label}</h2></div>
            {hint && <p className="muted small sale-kind-hint">{hint}</p>}
            <div className="group">
              <label className="row sale-qty">
                <span className="row-label">{qtyLabel}</span>
                <span className="sale-qty-input">
                  <input inputMode={decimal ? 'decimal' : 'numeric'} placeholder={decimal ? '0.0' : '0'} aria-label={`${qtyLabel} ${label}`} value={k.qty}
                    onChange={(e) => patchKind(key, (x) => ({ ...x, qty: cleanQty(e.target.value, decimal) }))} />
                  <span className="muted sale-unit">{unit}</span>
                </span>
              </label>
              <div className="group-title sale-contract-title">Số hóa đơn</div>
              {k.contracts.map((c, i) => (
                <div key={c.key} className="row sale-contract">
                  <span className="muted small sale-contract-no">{i + 1}</span>
                  <input aria-label={`Số hóa đơn ${label} ${i + 1}`} placeholder="Nhập số hóa đơn" maxLength={40} value={c.value} autoFocus={c.fresh}
                    onChange={(e) => setContract(key, c.key, e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addContract(key); } }} />
                  {(k.contracts.length > 1 || c.value) && (
                    <button className="pos-del" aria-label={`Xóa số hóa đơn ${i + 1}`} onClick={() => removeContract(key, c.key)}>×</button>
                  )}
                </div>
              ))}
              <button className="add-row" aria-label={`Thêm số hóa đơn ${label}`} title="Thêm số hóa đơn" onClick={() => addContract(key)}>
                <span className="plus">+</span>
              </button>
            </div>
          </section>
        );
      })}

      {mine && (
        <>
          <h3 className="group-title">Tháng {Number(month)} · từ 01/{month} đến {mine.to === mine.today ? 'hôm nay' : dm(mine.to)}</h3>
          <div className="group">
            {SALE_KINDS.map(({ key, label, unit }) => (
              <div key={key} className="row">
                <span className="row-label">{label}</span>
                <b>{fmt(mine.monthByKind[key])} {unit}</b>
              </div>
            ))}
          </div>
          {mine.daily && <SalesTrend rows={[{ userId: 'me', userName: 'Bạn', daily: mine.daily }]} date={mine.to} pick={false} />}

          {mine.top?.length > 0 && (
            <>
              <h3 className="group-title">Top 3 bán hàng · tháng {Number(month)}</h3>
              <div className="group">
                {mine.top.map((u, i) => (
                  <div key={i} className={`row dash-rank${u.me ? ' top-me' : ''}`}>
                    <span className="dash-pos top"><span aria-label={`Hạng ${i + 1}`}>★</span></span>
                    <span className="row-label dash-who">
                      <span className="dash-name">
                        {u.userName}
                        <span className="muted small"> · hạng {i + 1}{u.me ? ' · Bạn' : ''}</span>
                      </span>
                      <span className="dash-kinds">
                        {SALE_KINDS.map(({ key, label, unit }) => (
                          <span key={key}>{label} <b>{fmt(u[key])}</b> {unit}</span>
                        ))}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
              <p className="muted small sale-kind-hint">Xếp theo thưởng bán hàng từ 01/{month} đến {mine.to === mine.today ? 'hôm nay' : dm(mine.to)}.</p>
            </>
          )}

          {mine.bonus && (
            <>
              <h3 className="group-title">Thưởng bán hàng</h3>
              <div className="group sale-bonus">
                <div className="row">
                  <span className="row-label">{isToday ? 'Hôm nay' : `Ngày ${dm(date)}`}</span>
                  <b>{fmt(mine.bonus.day)}đ</b>
                </div>
                <div className="row">
                  <span className="row-label">Thưởng đến hiện tại</span>
                  <b>{fmt(mine.bonus.month)}đ</b>
                </div>
              </div>
              <p className="muted small sale-kind-hint">
                Mức thưởng: {SALE_KINDS.map(({ key, label, unit }) => `${label} ${fmt(mine.bonus.rates[key])}đ/${unit}`).join(' · ')}
              </p>
            </>
          )}
        </>
      )}

      {mine && !sent.length && (
        <div className="total-bar">
          <div>
            <span className="muted">{isToday ? '' : `${dm(date)} · `}Tổng bán Ca {shift}</span>
            <strong className="sale-total-amounts">{kindAmounts(formAmounts)}</strong>
          </div>
          <button className="btn primary" disabled={busy} onClick={confirm}>
            {busy ? 'Đang nộp…' : 'Nộp số bán'}
          </button>
        </div>
      )}
      {dialog}
    </main>
  );
}
