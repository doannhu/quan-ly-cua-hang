import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { PencilIcon } from '../components/icons.jsx';
import { Chevron, fmt, fmtDate, useDialog } from '../components/ui.jsx';
import { SALE_KINDS } from './SalesReport.jsx';

// "Thứ Hai", "Chủ Nhật"… for a YYYY-MM-DD date
const weekday = (iso) => {
  const w = new Date(`${iso}T00:00:00`).toLocaleDateString('vi-VN', { weekday: 'long' });
  return w.charAt(0).toUpperCase() + w.slice(1);
};
// staff number − file number: Đủ / Thiếu / Dư, and its colour class
const saleDiff = (d, unit = '') => (d === 0 ? 'Đủ' : `${d < 0 ? 'Thiếu' : 'Dư'} ${fmt(Math.abs(d))}${unit ? ` ${unit}` : ''}`);
const saleCls = (d) => (d === 0 ? 'd-ok' : d < 0 ? 'd-short' : 'd-over');

// Đối chiếu nhẫn tròn 9999 with PMV transaction files: the admin picks the «Tra cứu giao dịch bán lẻ» and «giao dịch
// đổi bù» exports (.xlsx, one day or several); each file is read on the server (POST /admin/sales/pmv-file), then all
// their orders are checked together and kept per day for the staff's own check (POST /admin/sales/pmv-check). Per day: staff whose nhẫn tròn 9999 (chỉ) differs
// from the 9999 of the invoices they wrote (sold − bought back), with each invoice, and 9999 invoices nobody wrote.
// one invoice of a staff member: what the files say it sold
export const contractText = (c) => {
  if (!c.inFile) return 'không có trong file';
  const parts = [];
  if (c.items > 0) parts.push(`nữ trang ${fmt(c.items)} món`);
  if (c.bought > 0) parts.push(`nhẫn ${fmt(c.sold)} − ${fmt(c.bought)} = ${fmt(c.net)} chỉ`);
  else if (c.net > 0) parts.push(`nhẫn ${fmt(c.net)} chỉ`);
  return parts.join(' · ') || 'không có nữ trang / nhẫn 9999';
};
// per kind: what was written, what the invoices say, and Đủ / Thiếu / Dư (nữ trang: «chưa có» when the files lack it)
export function KindRows({ kinds, who }) {
  return SALE_KINDS.map(({ key, label, unit }) => {
    const k = kinds[key];
    return (
      <div key={key} className="sale-line pmv-kind">
        <span className="pmv-kind-label">{label}</span>
        <span className="pmv-kind-nums">{who} {fmt(k.reported)} · file {k.expected == null ? '—' : fmt(k.expected)} {unit}</span>
        {k.ok == null ? <span className="muted small">chưa có</span>
          : <b className={`cmp-diff ${k.ok ? 'd-ok' : saleCls(k.diff)}`}>{k.ok ? '✓' : saleDiff(k.diff, unit)}</b>}
      </div>
    );
  });
}
// the two upload buttons; `kind` is what the server reads from the file's header (a wrong pick is pointed out)
const PMV_SLOTS = [
  { slot: 'banLe', label: 'Giao dịch mua bán', hint: 'File «Tra cứu giao dịch bán lẻ»' },
  { slot: 'doiBu', label: 'Giao dịch đổi bù', hint: 'File «Tra cứu giao dịch đổi bù»' },
];
// one day's check: staff whose numbers are off (with each invoice and Sửa), those who are right, invoices nobody wrote
// onlyUser: just that staff member (from the month table), without the others and the unclaimed invoices
function DayResult({ d, onFix, title = true, onlyUser = null }) {
  const mine = onlyUser ? d.staff.filter((u) => u.userId === onlyUser) : d.staff;
  const wrong = mine.filter((u) => !u.ok);
  const right = mine.filter((u) => u.ok);
  return (
    <div>
      {title && <h3 className="group-title">{weekday(d.date)} {fmtDate(d.date)} · {wrong.length ? `${wrong.length} nhân viên nhập chưa đúng` : 'nhập đúng hết'}</h3>}
      <div className={title ? 'group' : 'saved-day-result'}>
        {!onlyUser && <p className="muted small pmv-day">
          {d.orders} đơn trong file · nữ trang {d.itemsKnown ? `${fmt(d.totalItems)} món` : 'chưa có (tải lại file)'} · nhẫn tròn 9999 {fmt(d.total9999)} chỉ
        </p>}
        {!d.staff.length && <p className="muted pad">Chưa nhân viên nào nộp báo cáo bán hàng ngày này.</p>}
        {wrong.map((u) => (
          <div key={u.userId} className="pmv-staff">
            <b>{u.userName}</b>
            <KindRows kinds={u.kinds} who="NV ghi" />
            <ul className="pmv-contracts">
              {u.contracts.map((c) => (
                <li key={c.raw} className={c.inFile ? '' : 'missing'}>
                  <span>HĐ {c.no}</span>
                  <span>{contractText(c)}</span>
                </li>
              ))}
            </ul>
            {u.entries.length === 1 && (
              <button className="btn link pmv-fix" onClick={() => onFix(u, d.date)}>
                <PencilIcon size={16} /> Sửa thành {SALE_KINDS.filter(({ key }) => u.kinds[key].ok === false).map(({ key, unit }) => `${fmt(u.kinds[key].expected)} ${unit}`).join(' · ')}
              </button>
            )}
          </div>
        ))}
        {right.length > 0 && (
          <p className="small pmv-ok"><span className="d-ok">✓ Đúng:</span> {right.map((u) => {
            const lech = u.kinds.nhanTron.diff ? `, lệch ${fmt(Math.abs(u.kinds.nhanTron.diff))} chỉ` : '';
            return `${u.userName} (${fmt(u.kinds.nuTrang.reported)} món · ${fmt(u.kinds.nhanTron.reported)} chỉ${lech})`;
          }).join(', ')}</p>
        )}
        {!onlyUser && d.unclaimed.length > 0 && (
          <p className="small pmv-unclaimed">
            Hóa đơn chưa nhân viên nào ghi: {d.unclaimed.map((o) => `HĐ ${o.no} (${[o.items ? `${o.items} món` : '', o.net ? `${fmt(o.net)} chỉ` : ''].filter(Boolean).join(' · ')})`).join(', ')}
          </p>
        )}
      </div>
    </div>
  );
}

// '2026-12' ± n months
const shiftMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const thisMonth = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 7);
};
const at = (s) => (s ? `${fmtDate(s.slice(0, 10)).slice(0, 5)} ${s.slice(11)}` : '');

// Từng ngày: the days of the chosen month with kept PMV data (GET /admin/sales/pmv-days); tap one to see its check again
// (GET /admin/sales/pmv-day), worked out from the kept invoices and the staff's numbers as they are now.
function SavedDays({ month, round, fail, onFix }) {
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(null); // date
  const [day, setDay] = useState(null); // its check
  const loadList = () => api.get(`/admin/sales/pmv-days?month=${month}`).then(setList).catch(fail);
  const loadDay = (date) => api.get(`/admin/sales/pmv-day?date=${date}`).then(setDay).catch(fail);
  useEffect(() => { setList(null); setOpen(null); loadList(); }, [month]);
  useEffect(() => { if (round) loadList(); }, [round]);
  useEffect(() => { setDay(null); if (open) loadDay(open); }, [open, round]);
  const [y, m] = month.split('-');
  return (
    <>
      <h3 className="group-title">Từng ngày · tháng {Number(m)}/{y}</h3>
      {!list && <p className="muted center">Đang tải…</p>}
      {list && !list.days.length && <p className="muted center pad">Tháng này chưa có ngày nào được đối chiếu.</p>}
      {list && list.days.length > 0 && (
        <div className="group">
          {list.days.map((x) => (
            <div key={x.date}>
              <button className={`row saved-day${x.wrong ? ' bad' : ''}`} aria-expanded={open === x.date} onClick={() => setOpen(open === x.date ? null : x.date)}>
                <span className="saved-day-text">
                  <b>{weekday(x.date)} {fmtDate(x.date).slice(0, 5)}</b>
                  <span className="muted small">
                    {x.orders} đơn · {x.sources.length === 2 ? 'mua bán + đổi bù' : x.sources[0] === 'doiBu' ? 'chỉ file đổi bù' : x.sources[0] === 'banLe' ? 'chỉ file mua bán' : 'file PMV'}
                    {x.updatedAt ? ` · tải ${at(x.updatedAt)}` : ''}
                  </span>
                </span>
                <span className={`saved-day-state ${!x.staff ? 'muted' : x.wrong ? 'd-over' : 'd-ok'}`}>
                  {!x.staff ? 'chưa ai nộp' : x.wrong ? `${x.wrong}/${x.staff} chưa đúng` : `✓ ${x.staff} người đúng`}
                </span>
                <Chevron open={open === x.date} />
              </button>
              {open === x.date && (
                <div className="saved-day-body">
                  {!day ? <p className="muted center">Đang tải…</p>
                    : <DayResult d={day} title={false} onFix={(u, date) => onFix(u, date, () => loadDay(date))} />}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// Tổng hợp tháng (GET /admin/sales/pmv-month): per staff member the month's days checked and off, and per kind the total
// sent vs the invoices; tap a staff member for their days, tap a day that is off to see its invoices and fix it.
function MonthSummary({ month, round, fail, onFix }) {
  const [data, setData] = useState(null);
  const [who, setWho] = useState(null); // userId opened
  const [day, setDay] = useState(null); // { date, check } opened for `who`
  const load = () => api.get(`/admin/sales/pmv-month?month=${month}`).then(setData).catch(fail);
  const openDay = (date) => api.get(`/admin/sales/pmv-day?date=${date}`).then((check) => setDay({ date, check })).catch(fail);
  useEffect(() => { setData(null); setWho(null); setDay(null); load(); }, [month]);
  useEffect(() => { if (round) { load(); if (day) openDay(day.date); } }, [round]);
  const [y, m] = month.split('-');
  if (!data) return <p className="muted center">Đang tải…</p>;
  if (!data.days.length) return <p className="muted center pad">Tháng {Number(m)}/{y} chưa có dữ liệu PMV. Chọn file của tháng này rồi bấm Đối chiếu.</p>;
  const first = data.days[0].date;
  const last = data.days[data.days.length - 1].date;
  return (
    <>
      <h3 className="group-title">Tổng hợp tháng {Number(m)}/{y}</h3>
      <div className={`group self-check-card ${data.wrongStaff ? 'bad' : 'ok'}`}>
        <div className="self-check-head">
          <b>{data.wrongStaff ? `⚠ ${data.wrongStaff}/${data.staff.length} nhân viên có ngày cần kiểm tra lại` : `✓ ${data.staff.length} nhân viên đều đúng`}</b>
          <span className="muted small">
            Dữ liệu {data.days.length} ngày ({fmtDate(first).slice(0, 5)}–{fmtDate(last).slice(0, 5)})
            {data.unclaimed ? ` · ${data.unclaimed} hóa đơn chưa ai ghi (xem ở từng ngày)` : ''}. Số: đã nộp / trên HĐ.
          </span>
        </div>
      </div>
      <div className="group">
        {data.staff.map((u) => (
          <div key={u.userId}>
            <button className={`row ms-staff${u.wrongDays ? ' bad' : ''}`} aria-expanded={who === u.userId}
              onClick={() => { setDay(null); setWho(who === u.userId ? null : u.userId); }}>
              <span className="ms-staff-text">
                <b>{u.userName}</b>
                <span className={`small ${u.wrongDays ? 'd-over' : 'd-ok'}`}>
                  {u.wrongDays ? `${u.wrongDays}/${u.checkedDays} ngày cần kiểm tra` : `✓ ${u.checkedDays} ngày đúng`}
                </span>
              </span>
              <span className="ms-staff-kinds">
                {SALE_KINDS.map(({ key, label, unit }) => {
                  const k = u.kinds[key];
                  return (
                    <span key={key} className="ms-kind">
                      <span className="muted">{key === 'nhanTron' ? 'Nhẫn' : label}</span>{' '}
                      <b>{fmt(k.reported)}/{k.checkedDays ? fmt(k.expected) : '—'}</b> {unit}
                      {k.checkedDays > 0 && k.diff !== 0 && (key !== 'nhanTron' || Math.abs(k.diff) >= 0.1) && (
                        <b className={k.diff < 0 ? 'd-short' : 'd-over'}> {k.diff > 0 ? '+' : '−'}{fmt(Math.abs(k.diff))}</b>
                      )}
                    </span>
                  );
                })}
              </span>
              <Chevron open={who === u.userId} />
            </button>
            {who === u.userId && (
              <div className="saved-day-body">
                <ul className="ms-days">
                  {u.days.map((d) => (
                    <li key={d.date}>
                      <button className={`ms-day${d.ok ? '' : ' bad'}${day?.date === d.date ? ' on' : ''}`}
                        onClick={() => (day?.date === d.date ? setDay(null) : openDay(d.date))}>
                        <span className="ms-day-date">{fmtDate(d.date).slice(0, 5)}</span>
                        <span className="ms-day-kinds">
                          {SALE_KINDS.map(({ key, unit }) => {
                            const k = d.kinds[key];
                            return (
                              <span key={key}>
                                {fmt(k.reported)}/{k.expected == null ? '—' : fmt(k.expected)} {unit}
                                {k.ok === false && <b className={k.diff < 0 ? 'd-short' : 'd-over'}> {k.diff > 0 ? '+' : '−'}{fmt(Math.abs(k.diff))}</b>}
                              </span>
                            );
                          })}
                        </span>
                        <span className={d.ok ? 'd-ok' : 'd-over'}>{d.ok ? '✓' : '⚠'}</span>
                      </button>
                      {day?.date === d.date && (
                        <DayResult d={day.check} title={false} onlyUser={u.userId} onFix={(x, date) => onFix(x, date, () => openDay(date))} />
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

export default function PmvCheck({ onBack, onChanged = () => {} }) {
  const [dialog, ask] = useDialog();
  const fail = (e) => ask({ title: 'Lỗi', message: e.message, actions: [{ label: 'OK', style: 'bold' }] });
  const [files, setFiles] = useState([]); // [{ key, slot, name, busy, kind?, orders?, error? }]
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [savedRound, setSavedRound] = useState(0); // bumped after a check or a fix: the month is read again
  const [month, setMonth] = useState(thisMonth);
  const inputs = { banLe: useRef(null), doiBu: useRef(null) };
  const ready = files.filter((f) => f.orders);
  const pick = (slot, list) => {
    setResult(null);
    for (const file of list) {
      const key = `${slot}-${file.name}-${file.size}-${file.lastModified}`;
      const base = { key, slot, name: file.name };
      setFiles((fs) => [...fs.filter((f) => f.key !== key), { ...base, busy: true }]);
      api.postFile('/admin/sales/pmv-file', file)
        .then(({ kind, orders }) => setFiles((fs) => fs.map((f) => (f.key === key ? { ...base, kind, orders } : f))))
        .catch((e) => setFiles((fs) => fs.map((f) => (f.key === key ? { ...base, error: e.message } : f))));
    }
  };
  const drop = (key) => { setResult(null); setFiles((fs) => fs.filter((x) => x.key !== key)); };
  const run = async () => {
    setBusy(true);
    try {
      const r = await api.post('/admin/sales/pmv-check', { orders: ready.flatMap((f) => f.orders.map((o) => ({ ...o, src: f.slot }))) });
      setResult(r);
      // show the month the files are about (the one with most days)
      const count = {};
      for (const d of r.days) count[d.date.slice(0, 7)] = (count[d.date.slice(0, 7)] || 0) + 1;
      const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0];
      if (top && top !== month) setMonth(top);
      setSavedRound((n) => n + 1);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const daysOf = (orders) => [...new Set(orders.map((o) => o.date))].sort().map((d) => fmtDate(d).slice(0, 5)).join(', ');
  // set the kinds that are off to what the invoices say (nữ trang only when the files gave it)
  const fix = (u, day, refresh) => {
    const e = u.entries[0];
    const to = Object.fromEntries(SALE_KINDS.map(({ key }) => [key, u.kinds[key].ok === false ? u.kinds[key].expected : e[key].qty]));
    const change = SALE_KINDS.filter(({ key }) => u.kinds[key].ok === false)
      .map(({ key, label, unit }) => `${label}: ${fmt(e[key].qty)} → ${fmt(to[key])} ${unit}`).join('\n');
    ask({
      title: 'Sửa theo file PMV?',
      message: `${u.userName} · Ca ${e.shift} ngày ${fmtDate(day)}\n${change}\n\nSố nhân viên nhập lúc đầu vẫn được giữ lại.`,
      actions: [{ label: 'Hủy' }, {
        label: 'Sửa', style: 'bold',
        onClick: async () => {
          try {
            await api.put(`/admin/sales/${e.id}`, Object.fromEntries(SALE_KINDS.map(({ key }) => [key, { qty: to[key], contracts: e[key].contracts }])));
            onChanged();
            await refresh();
            setSavedRound((n) => n + 1);
          } catch (err) { fail(err); }
        },
      }],
    });
  };
  return (
    <main className="page">
      <header className="nav">
        <button className="btn link back" onClick={onBack}>
          <svg width="10" height="18" viewBox="0 0 10 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 1L1 9l8 8" /></svg>
          Trang chủ
        </button>
      </header>
      <h1 className="page-title">Kiểm tra số bán hàng</h1>
      <div className="group month-pick">
        <button className="btn link month-step" aria-label="Tháng trước" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
        <b className="month-label">Tháng {Number(month.slice(5))}/{month.slice(0, 4)}</b>
        <button className="btn link month-step" aria-label="Tháng sau" disabled={month >= thisMonth()} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
      </div>
      <div className="group pad pmv-check">
        <p className="muted small pmv-hint">
          Tải file giao dịch mua bán và file giao dịch đổi bù (.xlsx) của PMV cho tháng {Number(month.slice(5))}: file cả tháng hoặc từng ngày. Số chỉ đúng của mỗi hóa
          đơn = nhẫn 9999 bán ra − 9999 mua vào của khách; đơn 26-12-20-000040 là hóa đơn số 40 ngày 20/12/2026.
          Nữ trang = số món bán ra (không tính nhẫn 9999 và bạc). Nhẫn tròn lệch dưới 0,1 chỉ (do làm tròn) được tính là đúng.
        </p>
        <div className="pmv-slots">
          {PMV_SLOTS.map(({ slot, label, hint }) => {
            const mine = files.filter((f) => f.slot === slot);
            return (
              <div key={slot} className="pmv-slot">
                <input ref={inputs[slot]} type="file" multiple hidden
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(e) => { pick(slot, [...e.target.files]); e.target.value = ''; }} />
                <button className="btn pmv-pick" onClick={() => inputs[slot].current?.click()}>
                  <span className="pmv-pick-label">{label}</span>
                  <span className="pmv-pick-hint">{mine.length ? 'Thêm file…' : hint}</span>
                </button>
                {mine.length > 0 && (
                  <ul className="pmv-files">
                    {mine.map((f) => (
                      <li key={f.key}>
                        <span className="pmv-file-name">{f.name}</span>
                        <span className={`small ${f.error ? 'danger-text' : 'muted'}`}>
                          {f.busy ? 'Đang đọc…' : f.error || `${f.orders.length} đơn · ngày ${daysOf(f.orders)}`}
                        </span>
                        <button className="btn link" aria-label={`Bỏ ${f.name}`} onClick={() => drop(f.key)}>Bỏ</button>
                        {f.kind && f.kind !== slot && (
                          <span className="small pmv-wrong-kind">⚠ File này có vẻ là {PMV_SLOTS.find((x) => x.slot === f.kind).label.toLowerCase()}, kiểm tra lại.</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
        <div className="pmv-actions">
          <button className="btn primary" disabled={!ready.length || busy || files.some((f) => f.busy)} onClick={run}>{busy ? 'Đang đối chiếu…' : 'Đối chiếu'}</button>
        </div>
      </div>

      {result && (
        <p className="muted small pmv-hint pmv-saved">
          ✓ Đã lưu dữ liệu {result.days.length} ngày ({result.days.map((d) => fmtDate(d.date).slice(0, 5)).join(', ')}): nhân viên tự kiểm tra
          được số đã nộp. Tải thêm file của cùng ngày thì các hóa đơn mới được gộp vào.
          {result.repeated > 0 && ` ${result.repeated} đơn có trong nhiều file, chỉ tính 1 lần.`}
          {new Set(result.days.map((d) => d.date.slice(0, 7))).size > 1 && ' File có ngày của nhiều tháng: chọn tháng ở trên để xem từng tháng.'}
        </p>
      )}
      <MonthSummary month={month} round={savedRound} fail={fail} onFix={fix} />
      <SavedDays month={month} round={savedRound} fail={fail} onFix={fix} />
      {dialog}
    </main>
  );
}
