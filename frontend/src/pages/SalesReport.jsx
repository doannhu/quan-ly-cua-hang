import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { CheckIcon } from '../components/icons.jsx';
import { Picker, Row, Segmented, fmt, fmtDate, useDialog } from '../components/ui.jsx';

// Selling happens in Ca 1 or Ca 2 (the "Giao ca 1-2" of Báo cáo hàng thực tế is a stock count, not a shift)
const SALE_SHIFTS = [{ value: 1, label: 'Ca 1' }, { value: 2, label: 'Ca 2' }];
const defaultShift = () => (new Date().getHours() < 14 ? 1 : 2);
const info = (title, message) => ({ title, message, actions: [{ label: 'OK', style: 'bold' }] });
let seq = 0;
const newSection = (it) => ({ key: ++seq, bigId: it?.bigCounterId || '', smallId: it?.smallCounterId || '', qty: it?.quantity ? String(it.quantity) : '' });
const qtyOf = (s) => parseInt(s.qty, 10) || 0; // blank = 0
// today as YYYY-MM-DD on this device
const localToday = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
};
const dm = (iso) => fmtDate(iso).slice(0, 5); // "06/12"

// Báo cáo bán hàng (staff): per day (picked from the calendar, today by default) and shift, the number of items sold at
// each small counter. A shift already entered opens with its numbers and is saved again with "Cập nhật". Below: that
// day and its month so far.
export default function SalesReport({ user, onBack }) {
  const [dialog, ask] = useDialog();
  const [catalog, setCatalog] = useState(null);
  const [date, setDate] = useState(localToday);
  const [mine, setMine] = useState(null); // GET /sales/mine?date=
  const [shift, setShift] = useState(defaultShift);
  const [storeId, setStoreId] = useState(() => localStorage.getItem('lastStore') || '');
  const [sections, setSections] = useState([newSection()]);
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
  const isToday = date === (mine?.today || localToday());
  const dayLabel = isToday ? 'hôm nay' : `ngày ${fmtDate(date)}`;

  const entry = mine?.entries.find((x) => x.shift === shift);
  // the shift's saved numbers fill the form (or a blank form when the shift has none yet)
  useEffect(() => {
    if (!mine) return;
    if (entry) {
      setStoreId(entry.storeId);
      setSections(entry.items.map(newSection));
    } else {
      setSections([newSection()]);
    }
  }, [mine, shift]);

  const store = catalog?.find((s) => s.id === storeId);
  const bigOf = (s) => store?.bigCounters.find((b) => b.id === s.bigId);
  const smallOf = (s) => bigOf(s)?.smallCounters.find((c) => c.id === s.smallId);
  const total = sections.reduce((t, s) => t + qtyOf(s), 0);

  const patch = (key, p) => setSections((ss) => ss.map((s) => (s.key === key ? { ...s, ...p } : s)));
  const pickStore = (id) => {
    setStoreId(id);
    localStorage.setItem('lastStore', id);
    setSections([newSection()]);
  };
  // a big counter with a single free small counter doesn't need the second pick
  const pickBig = (key, bigId) => {
    const taken = new Set(sections.filter((x) => x.key !== key).map((x) => x.smallId));
    const free = (store?.bigCounters.find((b) => b.id === bigId)?.smallCounters || []).filter((c) => !taken.has(c.id));
    patch(key, { bigId, smallId: free.length === 1 ? free[0].id : '' });
  };

  const problem = (() => {
    if (!storeId) return 'Vui lòng chọn cửa hàng';
    for (const [i, s] of sections.entries()) {
      if (!s.bigId) return `Quầy ${i + 1}: vui lòng chọn quầy lớn`;
      if (!s.smallId) return `Quầy ${i + 1}: vui lòng chọn quầy nhỏ`;
    }
    return '';
  })();

  const submit = async () => {
    setBusy(true);
    try {
      const saved = await api.put('/sales', {
        date, storeId, shift, items: sections.map((s) => ({ bigCounterId: s.bigId, smallCounterId: s.smallId, quantity: qtyOf(s) })),
      });
      setDone({ ...saved, updated: !!entry });
      loadMine();
    } catch (e) {
      ask(info('Không thể nộp', e.message));
    } finally {
      setBusy(false);
    }
  };
  const confirm = () => {
    if (problem) return ask(info('Chưa đủ thông tin', problem));
    const lines = sections.map((s) => `• ${bigOf(s).name} › ${smallOf(s).name}: ${fmt(qtyOf(s))}`).join('\n');
    ask({
      title: entry ? 'Cập nhật số bán' : 'Nộp số bán',
      message: `${fmtDate(date)} · ${store.name} · Ca ${shift}\n${lines}\nTổng: ${fmt(total)}${entry ? `\n\nSố mới sẽ thay số đã nộp lúc ${entry.time}.` : ''}`,
      actions: [{ label: 'Hủy' }, { label: entry ? 'Cập nhật' : 'Nộp', style: 'bold', onClick: submit }],
    });
  };

  if (done) {
    return (
      <main className="page center-screen">
        <div className="check"><CheckIcon size={44} /></div>
        <h1 className="center">{done.updated ? 'Đã cập nhật số bán' : 'Đã nộp số bán'}</h1>
        <p className="muted center">{fmtDate(done.date)} · {done.storeName} · Ca {done.shift}{done.editCount > 0 && ` · đã sửa ${done.editCount} lần`}</p>
        <div className="group">
          {done.items.map((it) => (
            <div key={it.smallCounterId} className="row">
              <span className="row-label">{it.bigCounterName} › {it.smallCounterName}</span>
              <b>{fmt(it.quantity)}</b>
            </div>
          ))}
          <div className="row"><b>Tổng ca</b><b>{fmt(done.total)}</b></div>
          {mine && <div className="row"><span className="row-label">Tổng tháng đến {dm(mine.to)}</span><b>{fmt(mine.monthTotal)}</b></div>}
        </div>
        <button className="btn primary block" onClick={() => setDone(null)}>Xem / sửa số bán</button>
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
        <div className="row shift-row">
          <span className="row-label">Ca làm</span>
          <Segmented options={SALE_SHIFTS} value={shift} onChange={setShift} />
        </div>
      </div>

      <div className="group">
        <Picker label="Cửa hàng" value={storeId} onChange={pickStore} placeholder={catalog ? 'Chọn…' : 'Đang tải…'}
          options={(catalog || []).map((s) => ({ value: s.id, label: s.name }))} />
      </div>

      {entry && (
        <p className="muted small sale-hint">
          Đã nộp Ca {shift} {dayLabel}{entry.enteredOn ? ` (nhập lúc ${entry.time} ngày ${dm(entry.enteredOn)})` : ` lúc ${entry.time}`}{entry.editCount > 0 ? ` · đã sửa ${entry.editCount} lần` : ''}. Sửa số rồi bấm «Cập nhật».
        </p>
      )}

      {sections.map((s, i) => {
        const big = bigOf(s);
        const small = smallOf(s);
        const taken = new Set(sections.filter((x) => x.key !== s.key).map((x) => x.smallId));
        return (
          <section key={s.key}>
            <div className="counter-head">
              <h2>Quầy {i + 1}{small ? ` · ${small.name}` : ''}</h2>
              {sections.length > 1 && (
                <button className="btn link small danger-text" onClick={() => setSections((ss) => ss.filter((x) => x.key !== s.key))}>Xóa quầy</button>
              )}
            </div>
            <div className="group">
              <Picker label="Quầy lớn" value={s.bigId} disabled={!store} onChange={(v) => pickBig(s.key, v)}
                options={(store?.bigCounters || []).map((x) => ({ value: x.id, label: x.name }))} />
              <Picker label="Quầy nhỏ" value={s.smallId} disabled={!big} onChange={(v) => patch(s.key, { smallId: v })}
                options={(big?.smallCounters || []).filter((x) => !taken.has(x.id)).map((x) => ({ value: x.id, label: x.name }))} />
              <label className="row sale-qty">
                <span className="row-label">Số lượng đã bán</span>
                <input inputMode="numeric" placeholder="0" aria-label={`Số lượng đã bán quầy ${i + 1}`} value={s.qty}
                  onChange={(e) => patch(s.key, { qty: e.target.value.replace(/\D/g, '') })} />
              </label>
            </div>
          </section>
        );
      })}

      <div className="group spaced">
        <button className="add-row" disabled={!store} onClick={() => setSections((ss) => [...ss, newSection()])}>
          <span className="plus">+</span> Thêm quầy
        </button>
      </div>

      {mine && (
        <>
          <h3 className="group-title">Đã bán {dayLabel}</h3>
          <div className="group">
            {SALE_SHIFTS.map(({ value, label }) => {
              const e = mine.entries.find((x) => x.shift === value);
              return (
                <div key={value} className="row">
                  <span className="row-label">{label}{e ? ` · ${e.storeName}` : ''}</span>
                  <span className={e ? '' : 'muted'}>{e ? fmt(e.total) : 'chưa nộp'}</span>
                </div>
              );
            })}
            <div className="row">
              <b>Tổng {isToday ? 'hôm nay' : 'ngày'}</b>
              <b>{fmt(mine.entries.reduce((t, x) => t + x.total, 0))}</b>
            </div>
          </div>

          <h3 className="group-title">Tháng {Number(month)} · từ 01/{month} đến {mine.to === mine.today ? 'hôm nay' : dm(mine.to)}</h3>
          <div className="group">
            {mine.monthByCounter.map((c) => (
              <div key={c.smallCounterId} className="row sale-sub">
                <span className="row-label">{c.name}</span>
                <span>{fmt(c.total)}</span>
              </div>
            ))}
            <div className="row">
              <b>Tổng bán tháng đến {dm(mine.to)}</b>
              <b>{fmt(mine.monthTotal)}</b>
            </div>
            <p className="muted small sale-days">{mine.monthDays} ngày có bán hàng trong tháng</p>
          </div>
        </>
      )}

      <div className="total-bar">
        <div>
          <span className="muted">{isToday ? '' : `${dm(date)} · `}Tổng bán Ca {shift}{sections.length > 1 ? ` · ${sections.length} quầy` : ''}</span>
          <strong>{fmt(total)}</strong>
        </div>
        <button className="btn primary" disabled={busy || !mine} onClick={confirm}>
          {busy ? 'Đang nộp…' : entry ? 'Cập nhật' : 'Nộp số bán'}
        </button>
      </div>
      {dialog}
    </main>
  );
}
