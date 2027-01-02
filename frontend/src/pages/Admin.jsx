import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { CalendarIcon, PencilIcon, StoreIcon, TrashIcon, UsersIcon } from '../components/icons.jsx';
import { CounterBadge, Picker, SHIFTS, Segmented, counterColors, fmt, fmtDate, shiftLabel, useDialog } from '../components/ui.jsx';
import Comparison from './Comparison.jsx';
import SalesDashboard from './SalesDashboard.jsx';
import SalesTrend from './SalesTrend.jsx';
import { SALE_KINDS } from './SalesReport.jsx';

const info = (title, message) => ({ title, message, actions: [{ label: 'OK', style: 'bold' }] });
// a report row worth listing: counted something, or has a note/photos (rows left at 0 are skipped)
const shownRow = (t) => t.quantity > 0 || t.note || t.photos?.length;
// "Thứ Hai", "Chủ Nhật"… for a YYYY-MM-DD date
const weekday = (iso) => {
  const w = new Date(`${iso}T00:00:00`).toLocaleDateString('vi-VN', { weekday: 'long' });
  return w.charAt(0).toUpperCase() + w.slice(1);
};
const today = (offset = 0) => {
  const d = new Date(Date.now() - offset * 864e5);
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
};

const BackHome = ({ onBack }) => (
  <header className="nav">
    <button className="btn link back" onClick={onBack}>
      <svg width="10" height="18" viewBox="0 0 10 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 1L1 9l8 8" /></svg>
      Trang chủ
    </button>
  </header>
);

// Quản trị (admin, from the home screen): the reports — báo cáo đếm, so sánh tồn, bán hàng
export default function Admin({ onBack }) {
  const [reportView, setReportView] = useState('list'); // list | compare | sales
  const [dialog, ask] = useDialog();
  const fail = (e) => ask(info('Lỗi', e.message));

  return (
    <main className="page">
      <BackHome onBack={onBack} />
      <h1 className="page-title">Báo cáo</h1>
      <div className="view-switch">
        <Segmented options={[{ value: 'list', label: 'Báo cáo đếm' }, { value: 'compare', label: 'So sánh tồn' }, { value: 'sales', label: 'Bán hàng' }]}
          value={reportView} onChange={setReportView} />
      </div>
      {reportView === 'list' && <Reports ask={ask} fail={fail} />}
      {reportView === 'compare' && <Comparison ask={ask} fail={fail} />}
      {reportView === 'sales' && <Sales ask={ask} fail={fail} />}
      {dialog}
    </main>
  );
}

// Nhân viên và cửa hàng (admin, its own button on the home screen): staff accounts, and the stores with their counters
export function StaffStores({ onBack }) {
  const [tab, setTab] = useState('staff'); // staff | catalog
  const [dialog, ask] = useDialog();
  const fail = (e) => ask(info('Lỗi', e.message));
  return (
    <main className="page">
      <BackHome onBack={onBack} />
      <h1 className="page-title">{tab === 'staff' ? 'Nhân viên' : 'Cửa hàng'}</h1>
      <div className="view-switch">
        <Segmented options={[{ value: 'staff', label: 'Nhân viên' }, { value: 'catalog', label: 'Cửa hàng' }]} value={tab} onChange={setTab} />
      </div>
      {tab === 'staff' && <Staff ask={ask} fail={fail} />}
      {tab === 'catalog' && <Catalog ask={ask} fail={fail} />}
      {dialog}
    </main>
  );
}

/* ---------------- Bán hàng ---------------- */
// Per staff member: nữ trang + nhẫn tròn 9999 sold on the chosen day (tap to see per shift, kind and contract numbers)
// and the total from the 1st of that month to that day.
const money = (n) => `${fmt(n)}đ`;
// "Nữ trang 12 món · Nhẫn tròn 9999 5,2 chỉ" for { nuTrang, nhanTron } (numbers or { qty })
const kindLine = (x) => SALE_KINDS.map(({ key, label, unit }) => `${label} ${fmt(x?.[key]?.qty ?? x?.[key] ?? 0)} ${unit}`).join(' · ');
// one staff member's day per kind, from the day's entries
const dayKinds = (u) => Object.fromEntries(SALE_KINDS.map(({ key }) => [key, Math.round(u.entries.reduce((t, e) => t + (e[key]?.qty || 0), 0) * 1000) / 1000]));
// all staff added up per kind: nữ trang (món) and nhẫn tròn 9999 (chỉ); pick(u) gives one staff member's { nuTrang, nhanTron }
const kindTotal = (rows, pick) => Object.fromEntries(['nuTrang', 'nhanTron'].map((k) => [k, Math.round(rows.reduce((t, u) => t + (pick(u)?.[k] || 0), 0) * 1000) / 1000]));
const KindTotal = ({ k }) => (
  <span className="kind-total"><span><b>{fmt(k.nuTrang)}</b> món</span><span><b>{fmt(k.nhanTron)}</b> chỉ</span></span>
);
function Sales({ ask, fail }) {
  const [date, setDate] = useState(today());
  const [data, setData] = useState(null);
  const [check, setCheck] = useState(null); // GET /admin/sales/check: staff sales vs BC008 Ca 2, per store
  const [open, setOpen] = useState(null);
  const load = () => api.get(`/admin/sales?date=${date}`).then(setData).catch(fail);
  useEffect(() => {
    setData(null);
    setCheck(null);
    load();
    api.get(`/admin/sales/check?date=${date}`).then(setCheck).catch(fail);
  }, [date]);
  // after a change: the day's rows, the dashboard and the check again
  const reload = () => {
    load();
    api.get(`/admin/sales/check?date=${date}`).then(setCheck).catch(fail);
  };
  const isToday = date === today();
  return (
    <>
      <div className="group">
        <div className="row"><span className="row-label">Ngày</span><input type="date" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
      </div>
      {!data && <p className="muted center">Đang tải…</p>}
      {data && (
        <>
          <div className="stats sale-stats">
            <div className="stat"><span className="stat-shift">{isToday ? 'Hôm nay' : fmtDate(date)}</span><KindTotal k={kindTotal(data.rows, (u) => u.daily?.find((d) => d.date === date))} /><span className="muted">Thưởng {money(data.dayBonus)}</span></div>
            <div className="stat"><span className="stat-shift">Từ {fmtDate(data.from).slice(0, 5)} đến {fmtDate(date).slice(0, 5)}</span><KindTotal k={kindTotal(data.rows, (u) => u.monthByKind)} /><span className="muted">Thưởng {money(data.monthBonus)}</span></div>
          </div>
          <SalesDashboard data={data} date={date} isToday={isToday} />
          <SalesTrend rows={data.rows} date={date} />
          {check && <SalesCheck check={check} />}
          <DuplicateContracts rows={data.rows} date={date} />
          <h3 className="group-title">Nhân viên · bán trong ngày / cộng dồn tháng</h3>
          <div className="group">
            {!data.rows.length && <p className="muted center pad">Chưa có nhân viên</p>}
            {data.rows.map((u) => (
              <div key={u.userId}>
                <button className="row sale-user" aria-expanded={open === u.userId} disabled={!u.entries.length}
                  onClick={() => setOpen(open === u.userId ? null : u.userId)}>
                  <span className="row-label">{u.userName}</span>
                  <span className="sale-nums">
                    {SALE_KINDS.map(({ key, unit }) => (
                      <span key={key} className={`sale-kind-nums${u.entries.length ? '' : ' muted'}`}><b>{fmt(dayKinds(u)[key])}/{fmt(u.monthByKind?.[key])}</b> {unit}</span>
                    ))}
                    <span className="muted small">{money(u.dayBonus)}/{money(u.monthBonus)}</span>
                  </span>
                </button>
                {open === u.userId && (
                  <div className="sale-detail">
                    {u.entries.map((e) => <SaleEntry key={e.id} e={e} who={u.userName} date={date} ask={ask} fail={fail} onSaved={reload} />)}
                    <div className="sale-line muted">Tháng: {kindLine(u.monthByKind)}</div>
                    <div className="sale-line"><span>Thưởng ngày</span><b>{money(u.dayBonus)}</b></div>
                    <div className="sale-line"><span>Thưởng cộng dồn tháng</span><b>{money(u.monthBonus)}</b></div>
                  </div>
                )}
              </div>
            ))}
          </div>
          <DuplicateScan date={date} ask={ask} fail={fail} onChanged={reload} />
          <BonusRates rates={data.bonusRates} fail={fail} onSaved={load} />
        </>
      )}
    </>
  );
}

// One sales report (a shift) in a staff member's day, with Sửa: the admin corrects the quantities and contract numbers
// (the staff member's own first numbers stay visible under it once changed), and Xóa: the report is removed and, with
// none left that day, the staff member can send that day again.
const contractText = (list) => (list || []).join(', ');
const contractList = (text) => [...new Set(text.split(/[\s,;]+/).map((c) => c.trim()).filter(Boolean))];
function SaleEntry({ e, who, date, ask, fail, onSaved }) {
  const [form, setForm] = useState(null); // { nuTrang: { qty, contracts }, nhanTron: { qty, contracts } } as text while editing
  const [busy, setBusy] = useState(false);
  const edit = () => setForm(Object.fromEntries(SALE_KINDS.map(({ key }) => [key, { qty: String(e[key].qty ?? 0), contracts: contractText(e[key].contracts) }])));
  const set = (key, field) => (ev) => setForm({ ...form, [key]: { ...form[key], [field]: ev.target.value } });
  const save = async () => {
    const body = {};
    for (const { key, label, decimal } of SALE_KINDS) {
      const qty = Number(String(form[key].qty).replace(',', '.'));
      if (!Number.isFinite(qty) || qty < 0 || (!decimal && !Number.isInteger(qty))) {
        return fail(new Error(`${label}: số không hợp lệ${decimal ? '' : ' (số món phải là số nguyên)'}`));
      }
      body[key] = { qty, contracts: contractList(form[key].contracts) };
    }
    setBusy(true);
    try { await api.put(`/admin/sales/${e.id}`, body); setForm(null); onSaved(); } catch (err) { fail(err); } finally { setBusy(false); }
  };
  const remove = () => ask({
    title: 'Xóa báo cáo bán hàng?',
    message: `${who} · Ca ${e.shift} ngày ${fmtDate(date)}: ${kindLine(e)}. Xóa xong không khôi phục được; nhân viên sẽ nộp lại số cho ngày này.`,
    actions: [{ label: 'Hủy' }, {
      label: 'Xóa', style: 'danger',
      onClick: async () => { try { await api.del(`/admin/sales/${e.id}`); onSaved(); } catch (err) { fail(err); } },
    }],
  });
  return (
    <div className="sale-entry">
      <div className="sale-line">
        <b>Ca {e.shift} · {e.storeName}</b>
        <span className="muted">{e.enteredOn ? `nhập ${fmtDate(e.enteredOn).slice(0, 5)} ` : ''}{e.time}</span>
      </div>
      {!form && SALE_KINDS.map(({ key, label, unit }) => (
        <div key={key}>
          <div className="sale-line"><span>{label}</span><b>{fmt(e[key].qty)} {unit}</b></div>
          {e[key].contracts.length > 0 && <div className="muted sale-contracts">HĐ: {e[key].contracts.join(', ')}</div>}
        </div>
      ))}
      {form && (
        <div className="sale-edit">
          {SALE_KINDS.map(({ key, label, unit, decimal }) => (
            <div key={key} className="sale-edit-kind">
              <label className="sale-line">
                <span>{label}</span>
                <span className="sale-qty-input">
                  <input inputMode={decimal ? 'decimal' : 'numeric'} value={form[key].qty} onChange={set(key, 'qty')} aria-label={`${label} (${unit})`} />
                  <span className="sale-unit">{unit}</span>
                </span>
              </label>
              <textarea rows={2} value={form[key].contracts} onChange={set(key, 'contracts')} placeholder="Số hóa đơn, cách nhau bằng dấu phẩy"
                aria-label={`Số hóa đơn ${label}`} />
            </div>
          ))}
          <div className="sale-edit-actions">
            <button className="btn" onClick={() => setForm(null)} disabled={busy}>Hủy</button>
            <button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu'}</button>
          </div>
        </div>
      )}
      {!form && (
        <div className="sale-line sale-edit-meta">
          <span className="muted small">
            {e.editCount > 0 && `Đã sửa ${e.editCount} lần${e.editedBy ? ` · ${e.editedBy}` : ''}${e.editedAt ? ` lúc ${fmtDate(e.editedAt.slice(0, 10)).slice(0, 5)} ${e.editedAt.slice(11)}` : ''}`}
            {e.original && <><br />NV nhập: {kindLine(e.original)}</>}
          </span>
          <span className="sale-edit-btns">
            <button className="btn link sale-edit-btn" onClick={edit}><PencilIcon size={16} /> Sửa</button>
            <button className="btn link sale-edit-btn danger" onClick={remove}><TrashIcon size={16} /> Xóa</button>
          </span>
        </div>
      )}
    </div>
  );
}

// Staff who sent more than one sales report on a day, from the 1st of the month to the chosen day (a report a day is
// the rule; such days are from before it)
function DuplicateScan({ date, ask, fail, onChanged }) {
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRes(null), [date]);
  const scan = () => {
    setBusy(true);
    return api.get(`/admin/sales/duplicates?date=${date}`).then(setRes).catch(fail).finally(() => setBusy(false));
  };
  // delete one of the reports of a day reported twice (cannot be undone)
  const remove = (d, e) => ask({
    title: 'Xóa báo cáo bán hàng?',
    message: `${d.userName} · ${fmtDate(d.date)}\nCa ${e.shift} · ${e.storeName} · nộp lúc ${e.time}\n${kindLine(e)}\n\nBáo cáo bị xóa hẳn, không khôi phục được. Số của lần nộp này sẽ không còn được tính vào tổng và tiền thưởng.`,
    actions: [{ label: 'Hủy' }, {
      label: 'Xóa', style: 'danger', onClick: async () => {
        try {
          await api.del(`/admin/sales/${e.id}`);
          await scan();
          onChanged();
        } catch (err) {
          fail(err);
        }
      },
    }],
  });
  return (
    <>
      <h3 className="group-title">Nộp 2 lần trong 1 ngày</h3>
      <div className="group">
        <button className="add-row" onClick={scan} disabled={busy}>
          {busy ? 'Đang quét…' : `Quét từ 01/${date.slice(5, 7)} đến ${fmtDate(date).slice(0, 5)}`}
        </button>
        {res && !res.found.length && <p className="muted small pad">Không có nhân viên nào nộp 2 lần trong 1 ngày.</p>}
        {res?.found.map((d) => (
          <div key={`${d.userId}|${d.date}`} className="sale-detail dup-item">
            <div className="sale-line"><b>{d.userName}</b><span className="d-over">{fmtDate(d.date)} · nộp {d.count} lần</span></div>
            {d.entries.map((e) => (
              <div key={e.id} className="dup-entry">
                <div className="sale-line"><span>Ca {e.shift} · {e.storeName}</span><span className="muted">{e.enteredOn ? `nhập ${fmtDate(e.enteredOn).slice(0, 5)} ` : ''}{e.time}</span></div>
                <div className="sale-line muted">
                  <span>{kindLine(e)}</span>
                  <button className="btn link danger-text dup-del" onClick={() => remove(d, e)}>Xóa</button>
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
      {res?.found.length > 0 && <p className="muted small sale-kind-hint">Tìm thấy {res.found.length} trường hợp. Số của các lần nộp đều đang được cộng vào tổng; xóa lần nộp thừa để chỉ còn 1 báo cáo mỗi ngày.</p>}
    </>
  );
}

// Thưởng bán hàng per item of each kind (đồng); applies to every day, staff see their own bonus
function BonusRates({ rates, fail, onSaved }) {
  const [form, setForm] = useState(null); // null = not editing
  const [busy, setBusy] = useState(false);
  const digits = (v) => String(v).replace(/\D/g, '');
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/admin/sales/bonus', Object.fromEntries(SALE_KINDS.map(({ key }) => [key, Number(form[key] || 0)])));
      setForm(null);
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h3 className="group-title">Thưởng bán hàng · mỗi món nữ trang / mỗi chỉ nhẫn tròn</h3>
      <div className="group">
        {SALE_KINDS.map(({ key, label, unit }) => (
          <label key={key} className="row sale-qty">
            <span className="row-label">{label} <span className="muted small">/ {unit}</span></span>
            {form ? (
              <input inputMode="numeric" aria-label={`Thưởng mỗi ${unit} ${label}`} value={form[key] ? fmt(form[key]) : ''} placeholder="0"
                onChange={(e) => setForm({ ...form, [key]: digits(e.target.value) })} />
            ) : <b>{money(rates[key])}</b>}
          </label>
        ))}
        {form ? (
          <div className="row bonus-actions">
            <button className="btn link" onClick={() => setForm(null)} disabled={busy}>Hủy</button>
            <button className="btn primary" onClick={save} disabled={busy}>Lưu</button>
          </div>
        ) : (
          <button className="add-row" onClick={() => setForm(Object.fromEntries(SALE_KINDS.map(({ key }) => [key, String(rates[key])])))}>
            <PencilIcon size={18} /> Sửa mức thưởng
          </button>
        )}
      </div>
      <p className="muted small sale-kind-hint">Mức thưởng áp dụng cho mọi ngày, kể cả ngày đã nhập.</p>
    </>
  );
}

// Đủ / thiếu of the day's sales (admin only): per store and kind, what the staff reported sold (Ca 1 + Ca 2) against
// Bán lẻ + Bán sỉ in the BC008 uploaded for Ca 2 (So sánh tồn). Thiếu = staff reported fewer items than the system.
const saleDiff = (d, unit = '') => (d === 0 ? 'Đủ' : `${d < 0 ? 'Thiếu' : 'Dư'} ${fmt(Math.abs(d))}${unit ? ` ${unit}` : ''}`);
// Hóa đơn ghi trùng: a contract number (số hóa đơn) written on the chosen day at the same store by 2 or more staff, or
// twice in the same kind (any shift), with who wrote it each time. Built from the day's entries of GET /admin/sales.
function DuplicateContracts({ rows, date }) {
  const byStore = new Map(); // storeName -> Map(contract -> [{ userName, kind, shift, time }])
  for (const u of rows) {
    for (const e of u.entries) {
      const store = byStore.get(e.storeName) || new Map();
      byStore.set(e.storeName, store);
      for (const { key, label } of SALE_KINDS) {
        for (const c of e[key]?.contracts || []) {
          store.set(c, [...(store.get(c) || []), { userId: u.userId, userName: u.userName, key, kind: label, shift: e.shift, time: e.time }]);
        }
      }
    }
  }
  // trùng = written by 2 or more staff, or twice in the same kind; one person with it once in nữ trang and once in
  // nhẫn tròn 9999 is one invoice with both kinds, not a duplicate
  const isDup = (w) => new Set(w.map((x) => x.userId)).size > 1 || SALE_KINDS.some(({ key }) => w.filter((x) => x.key === key).length > 1);
  const found = [...byStore].flatMap(([storeName, m]) => [...m].filter(([, w]) => isDup(w))
    .map(([contract, who]) => ({ storeName, contract, who, people: new Set(who.map((x) => x.userName)).size })))
    .sort((a, b) => a.storeName.localeCompare(b.storeName, 'vi') || a.contract.localeCompare(b.contract, 'vi', { numeric: true }));
  return (
    <>
      <h3 className="group-title">Hóa đơn ghi trùng trong ngày</h3>
      <div className="group">
        {!found.length ? (
          <p className="muted small dup-none">Không có số hóa đơn nào ghi trùng ngày {fmtDate(date).slice(0, 5)}.</p>
        ) : found.map((f) => (
          <div key={`${f.storeName}|${f.contract}`} className="sale-detail dup-item dup-contract">
            <div className="sale-line">
              <b>Số HĐ {f.contract}</b>
              <span className="d-over">ghi {f.who.length} lần{f.people > 1 ? ` · ${f.people} người` : ' · cùng 1 người'}</span>
            </div>
            <div className="muted small">{f.storeName}</div>
            <ul className="dup-who">
              {f.who.map((w, i) => (
                <li key={i}><b>{w.userName}</b><span className="muted"> · {w.kind} · {shiftLabel(w.shift)}{w.time ? ` lúc ${w.time}` : ''}</span></li>
              ))}
            </ul>
          </div>
        ))}
        {found.length > 0 && <p className="muted small dup-none">Kiểm tra hóa đơn trong BC008 để biết ai thật sự bán, rồi nhắc nhân viên ghi đúng.</p>}
      </div>
    </>
  );
}

const saleCls = (d) => (d === 0 ? 'd-ok' : d < 0 ? 'd-short' : 'd-over');
function SalesCheck({ check }) {
  const [open, setOpen] = useState({}); // { [storeId|kind]: the kind's products in the file are listed }
  if (!check.stores.length) {
    return <p className="muted small sale-check-empty">Chưa có số bán hay file BC008 Ca 2 nào cho ngày {fmtDate(check.date)}.</p>;
  }
  return check.stores.map((st) => {
    return (
      <div key={st.storeId}>
        <h3 className="group-title">Kiểm tra bán hàng · {st.storeName}</h3>
        <div className="group">
          {!st.snapshot ? (
            <p className="muted small sale-check-note">
              Chưa có BC008 Ca 2 ngày {fmtDate(check.date)} — tải ở «So sánh tồn» (chọn Ca 2) để kiểm tra.
              {' '}Nhân viên đã báo: {kindLine(Object.fromEntries(st.kinds.map((k) => [k.key, k.reported])))}.
            </p>
          ) : (
            <>
              <p className="muted small sale-check-note">
                BC008 Ca 2: {st.snapshot.name}
                {st.snapshot.fromDate && st.snapshot.fromDate !== st.snapshot.toDate ? ` · file gồm nhiều ngày (${fmtDate(st.snapshot.fromDate)}–${fmtDate(st.snapshot.toDate)})` : ''}
                {' · '}{st.entries} lần nộp{st.staff.length ? ` (${st.staff.join(', ')})` : ''}
              </p>
              {st.kinds.map((k) => {
                const id = `${st.storeId}|${k.key}`;
                const unit = k.unit || (k.key === 'nhanTron' ? 'chỉ' : 'món');
                return (
                  <div key={k.key}>
                    <button className={`cmp-item sale-kind ${k.diff == null ? '' : k.diff < 0 ? 's-short' : k.diff > 0 ? 's-over' : ''}`} aria-expanded={!!open[id]}
                      onClick={() => setOpen((o) => ({ ...o, [id]: !o[id] }))}>
                      <span className="cmp-main">
                        <span className="cmp-pmv">{k.label}</span>
                        <span className="cmp-nums">HT <b>{k.system == null ? '?' : fmt(k.system)}</b> · NV <b>{fmt(k.reported)}</b> {unit} · {st.contracts[k.key]} số HĐ</span>
                      </span>
                      <span className="cmp-side">{k.diff == null ? <b className="cmp-diff muted">—</b> : <b className={`cmp-diff ${saleCls(k.diff)}`}>{saleDiff(k.diff, unit)}</b>}</span>
                    </button>
                    {k.needsReupload && (
                      <p className="small sale-check-note d-over">File BC008 này tải lên trước khi app đọc trọng lượng bán. Tải lại file Ca 2 ở «So sánh tồn» để so số chỉ.</p>
                    )}
                    {open[id] && (
                      <div className="sale-detail">
                        {!k.products.length && <span className="muted">Không có sản phẩm bán trong file</span>}
                        {k.products.map((p) => (
                          <div key={p.name} className="sale-line">
                            <span className="muted">{p.name}</span>
                            <span>{k.key === 'nhanTron' ? `${fmt(p.qty)} món · ${p.weight == null ? '?' : fmt(p.weight)} chỉ` : `${fmt(p.qty)} món`}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
    );
  });
}

/* ---------------- Reports ---------------- */
function Reports({ ask, fail }) {
  const [from, setFrom] = useState(today); // default: today only
  const [to, setTo] = useState(today());
  const [storeId, setStoreId] = useState('');
  const [stores, setStores] = useState([]);
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(null);
  const [openShift, setOpenShift] = useState({}); // { [date]: shift whose counters are listed }
  const [groupBy, setGroupBy] = useState('store'); // store: by store / counter · user: by the staff member who counted

  useEffect(() => { api.get('/stores').then(setStores).catch(fail); }, []);
  const load = useCallback(() => {
    const q = new URLSearchParams({ from, to, ...(storeId && { storeId }) });
    return api.get(`/admin/reports?${q}`).then(setList).catch(fail);
  }, [from, to, storeId]);
  useEffect(() => { setList(null); load(); }, [load]);

  // Delete one small counter's report, or every counter submitted together with it.
  const remove = (r) => {
    const others = r.submissionId ? list.filter((x) => x.submissionId === r.submissionId).length - 1 : 0;
    const del = (path) => async () => {
      try { await api.del(path); setOpen(null); await load(); } catch (e) { fail(e); }
    };
    ask({
      title: 'Xóa báo cáo?',
      message: `${r.bigCounterName} › ${r.smallCounterName}
${r.userName} · ${shiftLabel(r.shift)} · ${fmtDate(r.date)} ${r.time}
Đã xóa thì không khôi phục được.`,
      actions: [
        { label: 'Hủy' },
        { label: others ? 'Chỉ xóa quầy này' : 'Xóa', style: 'danger', onClick: del(`/admin/reports/${r.id}`) },
        ...(others ? [{ label: `Xóa cả lần nộp (${others + 1} quầy)`, style: 'danger', onClick: del(`/admin/reports/submissions/${r.submissionId}`) }] : []),
      ],
    });
  };

  const days = useMemo(() => {
    const byDay = {};
    const empty = (date) => (byDay[date] ||= { date, total: 0, shifts: { 1: [], 2: [], 3: [] } });
    // days nobody has submitted yet still show (with every counter "chưa đếm"): today, and every day of a short range
    if (list) {
      const span = (Date.parse(to) - Date.parse(from)) / 864e5;
      if (span >= 0 && span < 7) {
        for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) empty(new Date(t).toISOString().slice(0, 10));
      } else if (today() >= from && today() <= to) empty(today());
    }
    for (const r of list || []) {
      const d = (byDay[r.date] ||= { date: r.date, total: 0, shifts: { 1: [], 2: [], 3: [] } });
      d.total += r.total;
      d.shifts[r.shift].push(r);
    }
    return Object.values(byDay).sort((a, b) => b.date.localeCompare(a.date));
  }, [list, from, to]);

  const sum = (rs) => rs.reduce((s, r) => s + r.total, 0);
  const colorOf = useMemo(() => counterColors(stores), [stores]);

  // Group one shift's reports by store — every store in the catalog appears (or only the filtered one), so stores
  // nobody counted are visible too. Per store: reports in counter order, plus the small counters NOT counted yet.
  const byStore = (rs) => {
    const order = new Map();
    for (const s of stores) s.bigCounters.forEach((b, i) => order.set(b.id, i));
    const groups = new Map();
    for (const s of stores)
      if (!storeId || s.id === storeId) groups.set(s.id, { storeId: s.id, storeName: s.name, total: 0, reports: [] });
    for (const r of rs) {
      const g = groups.get(r.storeId) || { storeId: r.storeId, storeName: r.storeName, total: 0, reports: [] };
      g.total += r.total;
      g.reports.push(r);
      groups.set(r.storeId, g);
    }
    const list = [...groups.values()].sort((a, b) => a.storeName.localeCompare(b.storeName));
    for (const g of list) {
      g.reports.sort((a, b) =>
        (order.get(a.bigCounterId) ?? 99) - (order.get(b.bigCounterId) ?? 99) ||
        a.bigCounterName.localeCompare(b.bigCounterName) || a.smallCounterName.localeCompare(b.smallCounterName));
      const store = stores.find((s) => s.id === g.storeId);
      const counted = new Set(g.reports.map((r) => r.smallCounterId));
      const smalls = store ? store.bigCounters.flatMap((b) => b.smallCounters) : [];
      g.counterCount = smalls.length;
      g.countedCount = smalls.filter((c) => counted.has(c.id)).length;
      g.missing = store
        ? store.bigCounters
            .map((b) => ({ big: b, smalls: b.smallCounters.filter((c) => !counted.has(c.id)) }))
            .filter((m) => m.smalls.length)
        : [];
    }
    return list.filter((g) => g.reports.length || g.counterCount);
  };
  const toggleShift = (date, s) => setOpenShift((o) => ({ ...o, [date]: o[date] === s ? null : s }));

  // Group one shift's reports by the staff member who counted them; a counter counted together (Giao ca 1-2) is listed
  // under both people. Per person: their counters in store / counter order.
  const byUser = (rs) => {
    const order = new Map();
    for (const s of stores) s.bigCounters.forEach((b, i) => order.set(b.id, i));
    const groups = new Map();
    const add = (id, name, r) => {
      const g = groups.get(id) || { id, name, total: 0, reports: [] };
      g.total += r.total;
      g.reports.push(r);
      groups.set(id, g);
    };
    for (const r of rs) {
      add(r.userId || r.userName, r.userName, r);
      if (r.partnerName) add(r.partnerId || r.partnerName, r.partnerName, r);
    }
    const list = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    for (const g of list) {
      g.reports.sort((a, b) => a.storeName.localeCompare(b.storeName) ||
        (order.get(a.bigCounterId) ?? 99) - (order.get(b.bigCounterId) ?? 99) ||
        a.bigCounterName.localeCompare(b.bigCounterName) || a.smallCounterName.localeCompare(b.smallCounterName));
    }
    return list;
  };

  // One counted small counter; tap to see positions, photos and delete. `who`: the person whose list it is shown in
  // (in the by-staff view), so the line names the store and the other person instead of repeating the owner.
  const reportItem = (r, who) => {
    const people = who
      ? [r.storeName, ...(r.partnerName ? [`cùng ${who === r.userName ? r.partnerName : r.userName}`] : [])]
      : [`${r.userName}${r.partnerName ? ` + ${r.partnerName}` : ''}`];
    return (
      <div key={r.id} className="report counted">
        <button className="report-head" onClick={() => setOpen(open === r.id ? null : r.id)}>
          <div className="report-title">
            <div className="report-counter">
              <CounterBadge color={colorOf(r.bigCounterId)}>{r.bigCounterName}</CounterBadge>
              <b>{r.smallCounterName}</b>
              {!who && <span className="progress-pill ok">Đã đếm</span>}
            </div>
            <div className="muted small">{people.join(' · ')} · {r.time}{r.editCount > 0 && <span className="edited"> · đã sửa</span>}</div>
          </div>
          <strong>{fmt(r.total)}</strong>
        </button>
        {open === r.id && (
          <div className="report-detail">
            {r.note && <p className="counter-note-view">{r.note}</p>}
            {r.weight != null && <div className="detail-row"><span>Tổng trọng lượng (TL)</span><b>{fmt(r.weight)}</b></div>}
            {r.positions.filter(shownRow).map((t, i) => (
              <div key={i} className="detail-row">
                <span>{/^\d+$/.test(t.no) ? `Vị trí ${t.no}` : t.no}{t.note ? <span className="muted"> · {t.note}</span> : null}</span><b>{fmt(t.quantity)}</b>
                <div className="photos">
                  {t.photos.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="" /></a>)}
                </div>
              </div>
            ))}
            <button className="btn link danger-text report-delete" onClick={() => remove(r)}>
              <TrashIcon size={16} /> Xóa báo cáo
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="group">
        <div className="row"><span className="row-label">Từ ngày</span><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="row"><span className="row-label">Đến ngày</span><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
        <Picker label="Cửa hàng" value={storeId} onChange={setStoreId} placeholder="Tất cả" clearLabel="Tất cả"
          options={stores.map((s) => ({ value: s.id, label: s.name }))} />
      </div>

      {!list && <p className="muted center">Đang tải…</p>}
      {list && !days.length && <p className="muted center">Chưa có báo cáo trong khoảng này</p>}
      {list && days.length > 0 && (
        <p className="count-legend small">
          <span className="legend-dot ok" /> Đã đếm <span className="legend-dot warn" /> Chưa đếm
        </p>
      )}

      {days.map((d) => (
        <section key={d.date}>
          <div className={`day-head ${d.date === today() ? 'is-today' : ''}`}>
            <span className="day-icon"><CalendarIcon size={20} /></span>
            <span className="day-text">
              <span className="day-weekday">{weekday(d.date)}</span>
              <b className="day-date">{fmtDate(d.date)}</b>
            </span>
            {d.date === today() && <span className="today-pill">Hôm nay</span>}
            <span className="day-total"><span>Tổng</span><b>{fmt(d.total)}</b></span>
          </div>
          <div className="stats">
            {SHIFTS.map(({ value: s }) => (
              <button key={s} className={`stat stat-btn ${openShift[d.date] === s ? 'on' : ''}`}
                aria-expanded={openShift[d.date] === s} onClick={() => toggleShift(d.date, s)}>
                <span className="stat-shift">{shiftLabel(s)}</span><strong>{fmt(sum(d.shifts[s]))}</strong>
              </button>
            ))}
          </div>
          {SHIFTS.filter(({ value }) => value === openShift[d.date]).map(({ value: s }) => (
            <div className="group" key={s}>
              <div className="group-title shift-title">
                {shiftLabel(s)}
                {!d.shifts[s].length && <span className="shift-empty"> · chưa có báo cáo</span>}
              </div>
              {d.shifts[s].length > 0 && (
                <div className="group-by">
                  <Segmented options={[{ value: 'store', label: 'Theo quầy' }, { value: 'user', label: 'Theo nhân viên' }]}
                    value={groupBy} onChange={setGroupBy} />
                </div>
              )}
              {groupBy === 'user' && byUser(d.shifts[s]).map((u) => (
                <div key={u.id} className="store-block">
                  <div className="store-bar">
                    <UsersIcon size={18} />
                    <b>{u.name}</b>
                    <span className="progress-pill ok">{u.reports.length} quầy</span>
                    <span className="store-bar-total">{fmt(u.total)}</span>
                  </div>
                  {u.reports.map((r) => reportItem(r, u.name))}
                </div>
              ))}
              {groupBy === 'store' && byStore(d.shifts[s]).map((g) => (
                <div key={g.storeId} className="store-block">
                  <div className="store-bar">
                    <StoreIcon size={18} />
                    <b>{g.storeName}</b>
                    {g.counterCount > 0 && (
                      <span className={`progress-pill ${g.countedCount >= g.counterCount ? 'ok' : 'warn'}`}>
                        Đã đếm {g.countedCount}/{g.counterCount}
                      </span>
                    )}
                    <span className="store-bar-total">{fmt(g.total)}</span>
                  </div>
              {g.reports.map((r) => reportItem(r))}
                  {g.missing.length > 0 && (
                    <div className="missing">
                      <div className="missing-title">
                        {g.countedCount ? `Chưa đếm · ${g.counterCount - g.countedCount} quầy` : 'Chưa đếm quầy nào'}
                      </div>
                      {g.missing.map((m) => {
                        const whole = m.smalls.length === m.big.smallCounters.length && m.smalls.length > 1;
                        return (
                          <div key={m.big.id} className="missing-line">
                            <CounterBadge color={colorOf(m.big.id)}>{m.big.name}</CounterBadge>
                            {whole
                              ? <span className="miss-chip">cả quầy · {m.smalls.length}</span>
                              : m.smalls.map((c) => <span key={c.id} className="miss-chip">{c.name}</span>)}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </section>
      ))}
    </>
  );
}

/* ---------------- Staff ---------------- */
function Staff({ ask, fail }) {
  const [users, setUsers] = useState(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const load = useCallback(() => api.get('/users').then(setUsers).catch(fail), []);
  useEffect(() => { load(); }, [load]);

  const act = (fn) => async (...a) => { try { await fn(...a); await load(); } catch (e) { fail(e); } };

  const create = act(async (e) => {
    e.preventDefault();
    await api.post('/users', { name, password });
    setName(''); setPassword('');
    ask(info('Đã lưu', `Đã tạo tài khoản cho ${name.trim()}`));
  });
  const manage = (u) => ask({
    title: u.name,
    message: 'Chọn thao tác',
    actions: [
      { label: 'Đổi mật khẩu', onClick: () => ask({
          title: 'Mật khẩu mới', message: u.name, input: { type: 'text', placeholder: 'Mật khẩu mới' },
          actions: [{ label: 'Hủy' }, { label: 'Lưu', style: 'bold', onClick: act((pw) => api.patch(`/users/${u.id}`, { password: pw })) }],
        }) },
      { label: u.active ? 'Vô hiệu hóa' : 'Kích hoạt lại', onClick: act(() => api.patch(`/users/${u.id}`, { active: !u.active })) },
      { label: 'Xóa', style: 'danger', onClick: () => ask({
          title: `Xóa ${u.name}?`, message: 'Báo cáo cũ vẫn được giữ lại.',
          actions: [{ label: 'Hủy' }, { label: 'Xóa', style: 'danger', onClick: act(() => api.del(`/users/${u.id}`)) }],
        }) },
      { label: 'Đóng' },
    ],
  });

  return (
    <>
      <h2 className="section">Tạo tài khoản</h2>
      <form className="group" onSubmit={create}>
        <input placeholder="Tên nhân viên" value={name} onChange={(e) => setName(e.target.value)} />
        <input placeholder="Mật khẩu" value={password} onChange={(e) => setPassword(e.target.value)} />
        <div className="form-actions">
          <button className="btn primary" disabled={!name.trim() || !password}>Lưu</button>
        </div>
      </form>

      <h2 className="section">Danh sách ({users?.length ?? 0})</h2>
      <div className="group">
        {users?.map((u) => (
          <button key={u.id} className="list-item" onClick={() => manage(u)}>
            <span>{u.name}</span>
            <span className={u.active ? 'muted' : 'error'}>{u.active ? '' : 'Đã vô hiệu hóa  '}›</span>
          </button>
        ))}
        {users?.length === 0 && <p className="muted center pad">Chưa có nhân viên</p>}
      </div>
    </>
  );
}

/* ---------------- Stores / counters ---------------- */
function Actions({ onEdit, onDelete }) {
  return (
    <span className="actions">
      <button className="icon-btn" aria-label="Sửa" onClick={onEdit}><PencilIcon size={18} /></button>
      <button className="icon-btn danger" aria-label="Xóa" onClick={onDelete}><TrashIcon size={18} /></button>
    </span>
  );
}

function Catalog({ ask, fail }) {
  const [stores, setStores] = useState(null);
  const colorOf = useMemo(() => counterColors(stores), [stores]);
  const load = useCallback(() => api.get('/stores').then(setStores).catch(fail), []);
  useEffect(() => { load(); }, [load]);

  const act = (fn) => async (...a) => { try { await fn(...a); await load(); } catch (e) { fail(e); } };
  const prompt = (title, placeholder, fn) => ask({
    title, input: { placeholder },
    actions: [{ label: 'Hủy' }, { label: 'Thêm', style: 'bold', onClick: act((v) => v.trim() && fn(v.trim())) }],
  });
  const rename = (title, current, path) => ask({
    title, input: { value: current, placeholder: 'Tên mới' },
    actions: [{ label: 'Hủy' }, { label: 'Lưu', style: 'bold', onClick: act((v) => v.trim() && v.trim() !== current && api.patch(path, { name: v.trim() })) }],
  });
  const remove = (what, path) => ask({
    title: `Xóa ${what}?`, message: 'Các quầy bên trong cũng sẽ bị xóa. Báo cáo cũ vẫn được giữ lại.',
    actions: [{ label: 'Hủy' }, { label: 'Xóa', style: 'danger', onClick: act(() => api.del(path)) }],
  });

  return (
    <>
      {stores?.map((s) => (
        <section key={s.id}>
          <div className="store-head">
            <h2>{s.name}</h2>
            <Actions
              onEdit={() => rename('Sửa cửa hàng', s.name, `/admin/stores/${s.id}`)}
              onDelete={() => remove(`cửa hàng "${s.name}"`, `/admin/stores/${s.id}`)} />
          </div>
          <div className="group">
            {s.bigCounters.map((b) => (
              <div key={b.id} className="big">
                <div className="row-between">
                  <CounterBadge color={colorOf(b.id)}>{b.name}</CounterBadge>
                  <Actions
                    onEdit={() => rename('Sửa quầy lớn', b.name, `/admin/counters/${b.id}`)}
                    onDelete={() => remove(`quầy "${b.name}"`, `/admin/counters/${b.id}`)} />
                </div>
                <div className="chips">
                  {b.smallCounters.map((c) => (
                    <span key={c.id} className="chip">
                      {c.name}
                      <button aria-label="Sửa" onClick={() => rename('Sửa quầy nhỏ', c.name, `/admin/counters/${c.id}`)}><PencilIcon size={14} /></button>
                      <button aria-label="Xóa" onClick={() => remove(`quầy "${c.name}"`, `/admin/counters/${c.id}`)}>×</button>
                    </span>
                  ))}
                  <button className="chip add" onClick={() => prompt(`Quầy nhỏ trong ${b.name}`, 'Tên quầy nhỏ',
                    (name) => api.post(`/admin/stores/${s.id}/counters`, { name, parentId: b.id }))}>+ Quầy nhỏ</button>
                </div>
              </div>
            ))}
            <button className="add-row" onClick={() => prompt(`Quầy lớn trong ${s.name}`, 'Tên quầy lớn',
              (name) => api.post(`/admin/stores/${s.id}/counters`, { name }))}>
              <span className="plus">+</span> Thêm quầy lớn
            </button>
          </div>
        </section>
      ))}
      {stores?.length === 0 && <p className="muted center">Chưa có cửa hàng nào</p>}
      <div className="group spaced">
        <button className="add-row" onClick={() => prompt('Cửa hàng mới', 'Tên cửa hàng', (name) => api.post('/admin/stores', { name }))}>
          <span className="plus">+</span> Thêm cửa hàng
        </button>
      </div>
    </>
  );
}
