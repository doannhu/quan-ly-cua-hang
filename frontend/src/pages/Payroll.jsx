import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { CalendarIcon, UploadIcon } from '../components/icons.jsx';
import { Chevron, useDialog } from '../components/ui.jsx';

// Tính lương (admin, from the home screen): upload the attendance export (bảng chấm công .xlsx), set the rates, and
// read each employee's pay for the month (GET /admin/payroll). No shift schedule: the shift of a day comes from the
// check-in time. Days that are short of the shift, miss a punch, or run past the end of the shift wait for the admin:
// «Xin phép» counts the full shift, «Tăng ca» pays the time after the shift as overtime.
const money = (n) => `${Math.round(n || 0).toLocaleString('vi-VN')}đ`;
const hours = (n) => `${(n || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} giờ`;
const dm = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
const weekday = (iso) => ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(`${iso}T00:00:00`).getDay()];
const stamp = (s) => (s ? new Date(s).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const monthLabel = (ym) => `Tháng ${Number(ym.slice(5))}/${ym.slice(0, 4)}`;
const digits = (v) => v.replace(/[^\d]/g, '').slice(0, 10);

// the rates and shift times (PUT /admin/payroll/settings)
const MONEY_FIELDS = [
  { key: 'baseRate', label: 'Lương giờ cơ bản', unit: 'đ/giờ' },
  { key: 'allowancePerDay', label: 'Phụ cấp mỗi ngày công', unit: 'đ' },
  { key: 'insurance', label: 'BHXH trừ mỗi tháng', unit: 'đ' },
];
const NUM_FIELDS = [
  { key: 'seniorityPct', label: 'Thâm niên: cộng mỗi năm', unit: '%' },
  { key: 'probationPct', label: 'Thử việc: lương giờ bằng', unit: '%' },
  { key: 'overtimePct', label: 'Tăng ca (so với lương giờ)', unit: '%' },
  { key: 'doubleFromDay', label: 'Gấp đôi từ ngày công thứ', unit: '' },
  { key: 'holidayMultiplier', label: 'Ngày lễ nhân', unit: 'lần' },
];
const TIME_FIELDS = [
  { get: (s) => s.shifts[1].start, set: (s, v) => ({ ...s, shifts: { ...s.shifts, 1: { ...s.shifts[1], start: v } } }), label: 'Ca 1 bắt đầu' },
  { get: (s) => s.shifts[1].end, set: (s, v) => ({ ...s, shifts: { ...s.shifts, 1: { ...s.shifts[1], end: v } } }), label: 'Ca 1 kết thúc' },
  { get: (s) => s.shifts[2].start, set: (s, v) => ({ ...s, shifts: { ...s.shifts, 2: { ...s.shifts[2], start: v } } }), label: 'Ca 2 bắt đầu' },
  { get: (s) => s.shifts[2].end, set: (s, v) => ({ ...s, shifts: { ...s.shifts, 2: { ...s.shifts[2], end: v } } }), label: 'Ca 2 kết thúc' },
  { get: (s) => s.ca2From, set: (s, v) => ({ ...s, ca2From: v }), label: 'Chấm vào từ giờ này là Ca 2' },
  { get: (s) => s.ca2FullTo, set: (s, v) => ({ ...s, ca2FullTo: v }), label: 'Ca 2 ra từ giờ này tính đủ ca' },
];

function Settings({ settings, month, locked, onSaved, fail }) {
  const toForm = (s) => ({ ...s, ...Object.fromEntries([...MONEY_FIELDS, ...NUM_FIELDS].map(({ key }) => [key, String(s[key])])) });
  const [form, setForm] = useState(() => toForm(settings));
  const [open, setOpen] = useState(!settings.baseRate);
  const [busy, setBusy] = useState(false);
  const [day, setDay] = useState('');
  useEffect(() => setForm(toForm(settings)), [settings]);
  const num = (v) => Number(String(v).replace(',', '.'));
  const body = {
    ...Object.fromEntries([...MONEY_FIELDS, ...NUM_FIELDS].map(({ key }) => [key, num(form[key])])),
    shifts: form.shifts, ca2From: form.ca2From, ca2FullTo: form.ca2FullTo,
  };
  const valid = [...MONEY_FIELDS, ...NUM_FIELDS].every(({ key }) => form[key] !== '' && Number.isFinite(num(form[key])));
  const changed = valid && JSON.stringify(body) !== JSON.stringify({
    ...Object.fromEntries([...MONEY_FIELDS, ...NUM_FIELDS].map(({ key }) => [key, settings[key]])),
    shifts: settings.shifts, ca2From: settings.ca2From, ca2FullTo: settings.ca2FullTo,
  });
  const save = async () => {
    setBusy(true);
    try { await api.put('/admin/payroll/settings', body); await onSaved(); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const holidays = (settings.holidays || []).filter((d) => month && d.startsWith(month));
  const setHolidays = async (dates) => {
    try { await api.put('/admin/payroll/holidays', { month, dates }); setDay(''); await onSaved(); } catch (e) { fail(e); }
  };
  return (
    <>
      <h3 className="group-title">Cách tính</h3>
      <div className="group">
        <button className="row rate-shift-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="rb-name">
            <b>{settings.baseRate ? `Lương giờ ${money(settings.baseRate)}` : 'Chưa nhập lương giờ cơ bản'}</b>
            <span className="muted small">
              Ca 1 {settings.shifts[1].start}–{settings.shifts[1].end} · Ca 2 {settings.shifts[2].start}–{settings.shifts[2].end}
              {' '}· từ ngày công {settings.doubleFromDay} ×2 · lễ ×{settings.holidayMultiplier} · thử việc {settings.probationPct}%
            </span>
          </span>
          <Chevron open={open} />
        </button>
        {open && (
          <div className="saved-day-body pay-set">
            {MONEY_FIELDS.map(({ key, label, unit }) => (
              <label key={key} className="rb-line">
                <span>{label}</span>
                <span className="rb-pct">
                  <input className="pay-money" inputMode="numeric" value={form[key] ? Number(form[key]).toLocaleString('vi-VN') : form[key]}
                    onChange={(e) => setForm({ ...form, [key]: digits(e.target.value) })} />
                  <span className="muted small pay-unit">{unit}</span>
                </span>
              </label>
            ))}
            {NUM_FIELDS.map(({ key, label, unit }) => (
              <label key={key} className="rb-line">
                <span>{label}</span>
                <span className="rb-pct">
                  <input inputMode="decimal" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value.replace(/[^\d.,]/g, '').slice(0, 5) })} />
                  <span className="muted small pay-unit">{unit}</span>
                </span>
              </label>
            ))}
            {TIME_FIELDS.map((f) => (
              <label key={f.label} className="rb-line">
                <span>{f.label}</span>
                <input type="time" className="pay-time" value={f.get(form)} onChange={(e) => e.target.value && setForm(f.set(form, e.target.value))} />
              </label>
            ))}
            <button className="btn primary block rb-save" disabled={busy || !changed} onClick={save}>
              {busy ? 'Đang lưu…' : changed ? 'Lưu và tính lại' : 'Đã lưu'}
            </button>
            {month && (
              <fieldset className="pay-holidays" disabled={locked}>
                <b>Ngày lễ {monthLabel(month).toLowerCase()}</b>
                <div className="chips">
                  {holidays.map((d) => (
                    <span key={d} className="chip">{dm(d)}<button aria-label={`Bỏ ngày lễ ${dm(d)}`} onClick={() => setHolidays(holidays.filter((x) => x !== d))}>×</button></span>
                  ))}
                  <input type="date" className="pay-time" aria-label="Thêm ngày lễ" value={day}
                    min={`${month}-01`} max={`${month}-31`} onChange={(e) => setDay(e.target.value)} />
                  <button className="chip add" disabled={!day || !day.startsWith(month) || holidays.includes(day)} onClick={() => setHolidays([...holidays, day])}>+ Thêm</button>
                </div>
              </fieldset>
            )}
            {locked && <p className="small d-warn rb-hint">{monthLabel(month)} đã khoá sổ: đổi cách tính không làm thay đổi lương tháng này.</p>}
            <p className="muted small rb-hint">
              Mỗi ngày chỉ áp một hệ số cao nhất: ngày lễ ×{settings.holidayMultiplier}, từ ngày công thứ {settings.doubleFromDay} của
              nhân viên ×2, còn lại ×1. Giờ vào và ra làm tròn xuống 5 phút, chỉ tính trong giờ ca.
            </p>
          </div>
        )}
      </div>
    </>
  );
}

// the admin's decision on a flagged day: yes / no, tap again to undo
function Decide({ label, status, onSet }) {
  return (
    <span className="pay-decide">
      <button className={`rb-step tone-green${status === 'yes' ? ' on' : ''}`} onClick={() => onSet(status === 'yes' ? null : true)}>{label}</button>
      <button className={`rb-step tone-red${status === 'no' ? ' on' : ''}`} onClick={() => onSet(status === 'no' ? null : false)}>Không</button>
    </span>
  );
}

// "8", "7,5", "7.5" or "7:30" -> minutes; null if not a sensible number of hours
const parseHours = (v) => {
  const t = String(v || '').trim();
  const m = t.match(/^(\d{1,2}):(\d{2})$/);
  const n = m ? Number(m[1]) * 60 + Number(m[2]) : Math.round(Number(t.replace(',', '.')) * 60);
  return Number.isFinite(n) && n >= 1 && n <= 1440 ? n : null;
};

const hoursText = (m) => String(Math.round((m / 60) * 100) / 100).replace('.', ',');

// A day with only the check-in or only the check-out: the employee came, the admin confirms how many hours (suggested
// from the punch and the shift).
function HalfDay({ d, onSet }) {
  const [edit, setEdit] = useState(d.dayStatus === 'pending');
  const [val, setVal] = useState(hoursText(d.manual ? d.minutes : d.suggestMinutes));
  useEffect(() => { setEdit(d.dayStatus === 'pending'); setVal(hoursText(d.manual ? d.minutes : d.suggestMinutes)); }, [d.dayStatus, d.minutes, d.suggestMinutes]);
  const mins = parseHours(val);
  const what = d.missing === 'in' ? `Chỉ có giờ ra ${d.out}` : `Chỉ có giờ vào ${d.in}`;
  if (!edit) {
    return (
      <div className="pay-ask">
        <span className="small">{what} · đã xác nhận {hours(d.minutes / 60)}</span>
        <button className="btn link" onClick={() => setEdit(true)}>Sửa</button>
      </div>
    );
  }
  return (
    <div className="pay-ask pay-hours">
      <span className={`small${d.dayStatus === 'pending' ? ' d-warn' : ''}`}>{what} · xác nhận số giờ làm</span>
      <span className="pay-hours-edit">
        <input className="pay-time" inputMode="decimal" value={val} onChange={(ev) => setVal(ev.target.value.slice(0, 5))} aria-label="Số giờ làm" />
        <span className="small">giờ</span>
        {d.dayStatus === 'worked' && <button className="btn link" onClick={() => setEdit(false)}>Huỷ</button>}
        <button className="btn confirm" disabled={!mins} onClick={() => onSet(mins)}>Xác nhận</button>
      </span>
    </div>
  );
}

// Hours approved (tăng ca or trái ca): the admin can pay fewer (or more) hours than the default — the time after the
// shift / the hours the employee registered.
function ApprovedHours({ label, minutes, manual, hint, resetLabel, onSet }) {
  const [val, setVal] = useState(hoursText(minutes));
  useEffect(() => setVal(hoursText(minutes)), [minutes]);
  const mins = parseHours(val);
  return (
    <div className="pay-ask pay-hours">
      <span className="small">{label}{hint ? ` (${hint})` : ''}</span>
      <span className="pay-hours-edit">
        <input className="pay-time" inputMode="decimal" value={val} onChange={(ev) => setVal(ev.target.value.slice(0, 5))} aria-label={label} />
        <span className="small">giờ</span>
        {manual && <button className="btn link" onClick={() => onSet(true)}>{resetLabel}</button>}
        {mins && mins !== minutes && <button className="btn confirm" onClick={() => onSet(mins)}>Xác nhận</button>}
      </span>
    </div>
  );
}
const otHint = (d) => [d.in && d.out ? `máy chấm ${hoursText(d.otActual)} giờ` : '', d.otRequested ? `đăng ký ${hoursText(d.otRequested)} giờ` : ''].filter(Boolean).join(', ');

// A day with no punch at all: nghỉ, or quên chấm công — then the admin types the hours worked. A day the uploaded
// files do not reach yet (noFile, e.g. 31/12 when the file stops at 30/12) opens straight on the hours box.
function MissingDay({ d, noFile, onSet }) {
  const [edit, setEdit] = useState(noFile && d.dayStatus === 'pending');
  const [val, setVal] = useState(() => hoursText(d.manual ? d.minutes : d.shiftMinutes));
  const open = () => { setVal(hoursText(d.manual ? d.minutes : d.shiftMinutes)); setEdit(true); };
  const mins = parseHours(val);
  const what = noFile ? 'Chưa có trong file chấm công' : 'Không có giờ chấm công';
  const status = d.dayStatus === 'off' ? 'Nghỉ' : d.dayStatus === 'worked' ? `Đi làm ${hours(d.minutes / 60)} (admin nhập)`
    : noFile ? 'nhập số giờ làm' : 'nghỉ hay quên chấm công?';
  return (
    <>
      <div className="pay-ask">
        <span className={`small${d.dayStatus === 'pending' ? ' d-warn' : ''}`}>{what} · {status}</span>
        <span className="pay-decide">
          <button className={`rb-step tone-orange${d.dayStatus === 'off' ? ' on' : ''}`} onClick={() => { setEdit(false); onSet(d.dayStatus === 'off' ? null : 'off'); }}>Nghỉ</button>
          <button className={`rb-step tone-green${d.dayStatus === 'worked' || edit ? ' on' : ''}`} onClick={() => (edit ? setEdit(false) : open())}>Đi làm</button>
        </span>
      </div>
      {edit && (
        <div className="pay-ask pay-hours">
          <label className="small">Số giờ làm
            <input className="pay-time" inputMode="decimal" value={val} onChange={(ev) => setVal(ev.target.value.slice(0, 5))} aria-label="Số giờ làm" autoFocus />
          </label>
          <span>
            {d.dayStatus === 'worked' && <button className="btn link" onClick={() => { setEdit(false); onSet(null); }}>Bỏ</button>}
            <button className="btn confirm" disabled={!mins} onClick={() => { setEdit(false); onSet(mins); }}>Xác nhận</button>
          </span>
        </div>
      )}
    </>
  );
}

function Employee({ e, month, range, alert, accounts, probationPct, overtimePct, locked, onChanged, fail }) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(e.startDate || '');
  useEffect(() => setStart(e.startDate || ''), [e.startDate]);
  const t = e.totals;
  const note = async (date, kind, value) => {
    try { await api.put('/admin/payroll/notes', { month, code: e.code, date, kind, value }); await onChanged(); } catch (err) { fail(err); }
  };
  // days outside the uploaded files: the admin types the hours for those one by one
  const noFile = (date) => !!range && (date < range.from || date > range.to);
  // days in the files with no punch at all, still undecided -> one tap marks them all nghỉ
  const blank = e.days.filter((d) => d.missing === 'both' && d.dayStatus === 'pending' && !noFile(d.date)).map((d) => d.date);
  const restOff = async () => {
    try { await api.put('/admin/payroll/notes/off', { month, code: e.code, dates: blank }); await onChanged(); } catch (err) { fail(err); }
  };
  const saveEmployee = async (body) => {
    try { await api.put(`/admin/payroll/employees/${encodeURIComponent(e.code)}`, body); await onChanged(); } catch (err) { fail(err); }
  };
  const saveStart = () => saveEmployee({ startDate: start || null });
  const [busy, setBusy] = useState(false);
  const setOfficial = async (on) => { setBusy(true); await saveEmployee({ official: on }); setBusy(false); };
  const setInsurance = async (on) => { setBusy(true); await saveEmployee({ insurance: on }); setBusy(false); };
  // phụ cấp chức danh: each extra job and its amount per month; + adds a row, × removes one, Lưu saves the list
  const toRows = (list) => list.map((x) => ({ title: x.title, amount: String(x.amount) }));
  const [roles, setRoles] = useState(() => toRows(e.roles));
  const savedRoles = JSON.stringify(e.roles);
  useEffect(() => setRoles(toRows(e.roles)), [savedRoles]);
  const filled = roles.filter((x) => x.title.trim() || Number(x.amount || 0) > 0);
  const nextRoles = filled.map((x) => ({ title: x.title.trim(), amount: Number(x.amount || 0) }));
  const rolesValid = nextRoles.every((x) => x.title && x.amount > 0);
  const rolesChanged = JSON.stringify(nextRoles) !== savedRoles;
  const setRole = (i, patch) => setRoles(roles.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const saveRoles = () => saveEmployee({ roles: nextRoles });
  const b = e.bonus;
  // why someone gets no thưởng
  const noBonus = !e.account ? 'chưa gắn tài khoản' : e.sharedAccount ? 'tài khoản này đã tính thưởng ở tên khác'
    : 'không có trong danh sách bầu chọn hoặc không nộp báo cáo bán hàng tháng này';
  return (
    <>
      <button className="row rb-row pay-emp" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="rb-name">
          <b>{e.name}{e.probation && <em className="pay-tag pay-probation">Thử việc</em>}{!e.paysInsurance && <em className="pay-tag pay-noins">Không BHXH</em>}{e.roles.map((x, i) => <em key={i} className="pay-tag pay-noins">{x.title}</em>)}</b>
          <span className="muted small">
            {t.workDays} ngày công · {hours(t.hours)}{t.overtimeHours > 0 && ` · tăng ca ${hours(t.overtimeHours)}`}
            {t.swapHours > 0 && ` · trái ca ${hours(t.swapHours)}`}{t.offDays > 0 && ` · nghỉ ${t.offDays}`}
            {t.bonus > 0 && ` · thưởng ${money(t.bonus)}`}
          </span>
          {t.requests > 0 && <span className="small ot-reqs">{t.requests} ngày nhân viên đăng ký tăng ca / trái ca</span>}
          {t.pending > 0 && <span className="small d-warn">{t.pending} ngày chờ xác nhận</span>}
        </span>
        <b className="rb-total">{money(t.net)}</b>
        <Chevron open={open} />
      </button>
      {open && (
        <fieldset className="saved-day-body pay-detail" disabled={locked}>
          <div className="rb-line">
            <span>Ngày vào làm <span className="muted small">(thâm niên {e.years} năm)</span></span>
            <span className="pay-start">
              <input type="date" className="pay-time" value={start} onChange={(ev) => setStart(ev.target.value)} aria-label="Ngày vào làm" />
              {start !== (e.startDate || '') && <button className="btn link" onClick={saveStart}>Lưu</button>}
            </span>
          </div>
          <div className="rb-line">
            <span>Tài khoản <span className="muted small">{e.linked === 'auto' ? '(tự khớp theo tên)' : ''}</span></span>
            <select className="pay-account" aria-label="Tài khoản của nhân viên" value={e.linked === 'manual' ? (e.account?.id || 'none') : ''}
              onChange={(ev) => saveEmployee({ userId: ev.target.value || null })}>
              <option value="">{e.linked === 'auto' ? `${e.account.name} (tự khớp)` : 'Tự khớp theo tên (không thấy)'}</option>
              {accounts.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              <option value="none">Không có tài khoản</option>
            </select>
          </div>
          <div className="rb-line">
            <span>Nhân viên chính thức <span className="muted small">{e.probation ? `(tắt: thử việc, lương giờ ${probationPct}%)` : ''}</span></span>
            <button type="button" role="switch" aria-checked={!e.probation} aria-label="Nhân viên chính thức"
              className={`switch${e.probation ? '' : ' on'}`} disabled={busy} onClick={() => setOfficial(e.probation)}>
              <span />
            </button>
          </div>
          <div className="rb-line">
            <span>Trừ BHXH <span className="muted small">{e.paysInsurance ? '' : '(tắt: không trừ bảo hiểm)'}</span></span>
            <button type="button" role="switch" aria-checked={e.paysInsurance} aria-label="Trừ BHXH"
              className={`switch${e.paysInsurance ? ' on' : ''}`} disabled={busy} onClick={() => setInsurance(!e.paysInsurance)}>
              <span />
            </button>
          </div>
          <div className="pay-role">
            <span className="pay-role-head">
              <span>Phụ cấp chức danh <span className="muted small">(việc nhận thêm, mỗi tháng)</span></span>
              <button className="btn link pay-role-add" disabled={roles.length >= 10} onClick={() => setRoles([...roles, { title: '', amount: '' }])}
                aria-label="Thêm chức danh">+ Thêm</button>
            </span>
            {roles.map((x, i) => (
              <span key={i} className="pay-role-edit">
                <input className="pay-role-title" placeholder="Việc nhận thêm, ví dụ: Thủ quỹ" maxLength={100} value={x.title}
                  onChange={(ev) => setRole(i, { title: ev.target.value })} aria-label={`Chức danh ${i + 1}`} />
                <span className="rb-pct">
                  <input className="pay-money" inputMode="numeric" placeholder="0" value={x.amount ? Number(x.amount).toLocaleString('vi-VN') : ''}
                    onChange={(ev) => setRole(i, { amount: digits(ev.target.value) })} aria-label={`Số tiền chức danh ${i + 1}`} />
                  <span className="muted small pay-unit">đ</span>
                </span>
                <button className="btn link danger-text pay-role-del" onClick={() => setRoles(roles.filter((_, j) => j !== i))} aria-label={`Xoá chức danh ${i + 1}`}>×</button>
              </span>
            ))}
            {!roles.length && <span className="muted small">Chưa có. Bấm + Thêm để thêm việc nhận thêm và số tiền.</span>}
            {rolesChanged && (
              <span className="pay-role-save">
                {!rolesValid && <span className="small d-warn">Mỗi chức danh cần tên việc và số tiền</span>}
                <button className="btn confirm" disabled={!rolesValid} onClick={saveRoles}>Lưu</button>
              </span>
            )}
          </div>
          <div className="rb-line"><span>Lương giờ{e.probation ? ` (thử việc ${probationPct}%)` : ''}</span><b>{money(e.rate)}</b></div>
          <div className="rb-line"><span>Lương giờ công ({hours(t.hours - t.swapHours)})</span><b>{money(t.regularPay)}</b></div>
          {t.doublePay > 0 && <div className="rb-line muted small"><span>· trong đó ×2 ({hours(t.doubleHours)})</span><span>{money(t.doublePay)}</span></div>}
          {t.holidayPay > 0 && <div className="rb-line muted small"><span>· trong đó ngày lễ ({hours(t.holidayHours)})</span><span>{money(t.holidayPay)}</span></div>}
          {t.overtimePay > 0 && <div className="rb-line"><span>Tăng ca ({hours(t.overtimeHours)})</span><b>{money(t.overtimePay)}</b></div>}
          {t.swapPay > 0 && <div className="rb-line"><span>Trái ca ({hours(t.swapHours)})</span><b>{money(t.swapPay)}</b></div>}
          {t.allowance > 0 && <div className="rb-line"><span>Phụ cấp ({t.workDays} ngày)</span><b>{money(t.allowance)}</b></div>}
          {t.roleAllowance > 0 && e.roles.map((x, i) => (
            <div key={i} className="rb-line"><span>Phụ cấp chức danh ({x.title})</span><b>{money(x.amount)}</b></div>
          ))}
          {b ? (
            <>
              <div className="rb-line"><span>Thưởng bán hàng cá nhân (70% của {money(b.salesBonus)})</span><b>{money(b.own)}</b></div>
              <div className="rb-line"><span>Quỹ chung chia đều</span><b>{money(b.equal)}</b></div>
              <div className="rb-line">
                <span>Thưởng bình chọn <span className="muted small">({b.estimated ? `chưa ai chấm, tính ${b.usedPoints}` : b.points} điểm)</span></span>
                <b>{money(b.rating)}</b>
              </div>
            </>
          ) : <div className="rb-line muted small"><span>Thưởng</span><span>Không có · {noBonus}</span></div>}
          {t.insurance > 0 && <div className="rb-line"><span>BHXH</span><b>−{money(t.insurance)}</b></div>}
          {!e.paysInsurance && <div className="rb-line muted small"><span>BHXH</span><span>Không trừ</span></div>}
          <div className="rb-line rb-strong"><span>Thực nhận</span><b>{money(t.net)}</b></div>
          {blank.length > 0 && (
            <button className="btn block pay-rest-off" onClick={restOff}>
              Các ngày không chấm công còn lại là nghỉ ({blank.length} ngày)
            </button>
          )}
          <div className="pay-days">
            {e.days.map((d) => (
              <div key={d.date} className={`pay-day${d.flags.length || d.dayStatus === 'pending' ? ' warn' : ''}${d.dayStatus === 'off' ? ' off' : ''}${d.request ? ' req' : ''}`}>
                <div className="pay-day-head">
                  <span className="pay-day-date">{weekday(d.date)} {dm(d.date)}</span>
                  <span className="muted small">
                    {d.missing === 'both' ? '—' : <>Ca {d.shift} · {d.in || '…'}–{d.out || '…'}{d.from && ` → ${d.from}–${d.to}`}</>}
                  </span>
                  <span className="pay-day-pay">
                    {d.holiday ? <em className="pay-tag">Lễ</em> : d.double ? <em className="pay-tag">×2</em> : null}
                    {d.dayStatus === 'off' ? 'Nghỉ' : d.dayStatus === 'pending' ? '?' : hours(d.minutes / 60)}
                  </span>
                </div>
                {d.missing === 'both' && <MissingDay d={d} noFile={noFile(d.date)} onSet={(v) => note(d.date, 'day', v)} />}
                {(d.missing === 'in' || d.missing === 'out') && <HalfDay d={d} onSet={(v) => note(d.date, 'day', v)} />}
                {d.request && (
                  <p className="small pay-note ot-reqs">
                    Nhân viên đăng ký{d.otRequested > 0 && ` tăng ca ${hours(d.otRequested / 60)}`}{d.otRequested > 0 && d.swapRequested > 0 && ' ·'}
                    {d.swapRequested > 0 && ` trái ca ${hours(d.swapRequested / 60)}`}
                    {d.request.note && <> · «{d.request.note}»</>}
                    {d.request.at && <span className="muted"> · gửi {stamp(d.request.at)}</span>}
                  </p>
                )}
                {d.otMinutes > 0 && <p className="small pay-note">+ tăng ca {hours(d.otMinutes / 60)} · {money(d.otPay)}</p>}
                {d.swapMinutes > 0 && <p className="small pay-note">trong đó trái ca {hours(d.swapMinutes / 60)} tính {Math.round(d.swapMult * 100)}% · {money(d.swapPay)}</p>}
                {d.flags.map((f) => <p key={f} className="small d-warn pay-note">{f}</p>)}
                {d.info.map((f) => <p key={f} className="muted small pay-note">{f}</p>)}
                {d.leaveAlert && (
                  <div className="pay-ask">
                    <span className="small">Vào muộn {d.lateMinutes}′ · về sớm {d.earlyMinutes}′. Xin phép (tính đủ ca)?</span>
                    <Decide label="Xin phép" status={d.leaveStatus} onSet={(v) => note(d.date, 'leave', v)} />
                  </div>
                )}
                {d.overtimeAlert && (
                  <div className="pay-ask">
                    <span className={`small${d.overtimeStatus === 'pending' ? ' d-warn' : ''}`}>
                      {d.extraMinutes > 0 ? `Ra sau ca ${d.extraMinutes}′` : d.out ? 'Không ra sau ca' : 'Không có giờ ra'}
                      {d.otRequested > 0 && `, đăng ký ${hours(d.otRequested / 60)}`}. Tính tăng ca?
                    </span>
                    <Decide label="Tăng ca" status={d.overtimeStatus} onSet={(v) => note(d.date, 'overtime', v)} />
                  </div>
                )}
                {d.overtimeAlert && d.overtimeStatus === 'yes' && (
                  <ApprovedHours label="Số giờ tăng ca cho phép" minutes={d.otMinutes} manual={d.otManual} hint={otHint(d)}
                    resetLabel={d.otRequested ? 'Mặc định' : 'Tính đủ'} onSet={(v) => note(d.date, 'overtime', v)} />
                )}
                {d.swapStatus && (
                  <div className="pay-ask">
                    <span className={`small${d.swapStatus === 'pending' ? ' d-warn' : ''}`}>
                      Trái ca (đổi ca) {hours(d.swapRequested / 60)}. Duyệt tính {overtimePct}%?
                    </span>
                    <Decide label="Duyệt" status={d.swapStatus} onSet={(v) => note(d.date, 'swap', v)} />
                  </div>
                )}
                {d.swapStatus === 'yes' && (
                  <ApprovedHours label="Số giờ trái ca duyệt" minutes={d.swapApproved} manual={d.swapManual}
                    hint={d.swapManual ? `đăng ký ${hoursText(d.swapRequested)} giờ` : ''} resetLabel="Theo đăng ký" onSet={(v) => note(d.date, 'swap', v)} />
                )}
                {d.swapStatus === 'yes' && d.swapApproved > d.minutes && (
                  <p className="small d-warn pay-note">Trái ca duyệt nhiều hơn giờ làm trong ngày: chỉ tính {hours(d.minutes / 60)}</p>
                )}
              </div>
            ))}
          </div>
          <p className="muted small rb-hint">
            Ngày không chấm công: chọn Nghỉ, hoặc Đi làm rồi nhập số giờ (ví dụ 8, 7,5 hay 7:30). Ngày chưa có trong file
            chấm công: nhập số giờ rồi Xác nhận, hoặc chọn Nghỉ. Ngày chỉ có giờ vào hoặc
            giờ ra: xác nhận số giờ làm (đã gợi ý theo giờ chấm và ca). Hỏi xin phép
            khi muộn + sớm quá {alert} phút, hỏi tăng ca khi ở lại sau ca quá {alert} phút hoặc khi nhân viên đăng ký; chọn Tăng ca
            rồi sửa được số giờ cho phép (mặc định theo máy chấm, có đăng ký thì không quá số giờ đăng ký). Trái ca duyệt: số giờ
            đó trong ngày tính {overtimePct}% lương giờ thay cho ×1.
          </p>
        </fieldset>
      )}
    </>
  );
}

// Thưởng of the month: 70% of each person's thưởng bán hàng is theirs, 30% goes into the quỹ chung — 2/3 shared
// equally, 1/3 by bầu chọn points (computed by the server, GET /admin/payroll -> bonus)
function BonusFund({ bonus }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <h3 className="group-title">Thưởng tháng</h3>
      <div className="group">
        <button className="row rate-shift-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="rb-name">
            <b>Quỹ chung {money(bonus.fund)}</b>
            <span className="muted small">
              {bonus.people.length} người nộp báo cáo bán hàng · chia đều {money(bonus.equalEach)}/người · bình chọn {money(bonus.perPoint)}/điểm
            </span>
            {bonus.unpaid.length > 0 && <span className="small d-warn">Chưa gắn vào bảng lương: {bonus.unpaid.map((p) => p.name).join(', ')}</span>}
          </span>
          <Chevron open={open} />
        </button>
        {open && (
          <div className="saved-day-body pay-set">
            <div className="rb-line"><span>Tổng thưởng bán hàng{bonus.upTo ? ` (đến ${dm(bonus.upTo)})` : ''}</span><b>{money(bonus.salesTotal)}</b></div>
            <div className="rb-line"><span>Mỗi người giữ 70% thưởng của mình</span><b>{money(bonus.salesTotal - bonus.fund)}</b></div>
            <div className="rb-line rb-strong"><span>Quỹ chung (30%)</span><b>{money(bonus.fund)}</b></div>
            <div className="rb-line"><span>· 2/3 chia đều cho {bonus.people.length} người</span><b>{money(bonus.equalPool)}</b></div>
            <div className="rb-line"><span>· 1/3 chia theo điểm bình chọn</span><b>{money(bonus.ratingPool)}</b></div>
            {bonus.people.map((p) => (
              <div key={p.id} className="rb-line small">
                <span>{p.name} <span className="muted">· {money(p.own)} + {money(p.equal)} + {money(p.rating)}</span></span>
                <b>{money(p.total)}</b>
              </div>
            ))}
            <p className="muted small rb-hint">
              Chỉ nhân viên trong danh sách bầu chọn có nộp báo cáo bán hàng tháng này mới được thưởng. Chia đều và theo điểm
              làm tròn xuống 1.000đ; người chưa ai chấm tính bằng điểm trung bình cả nhóm.
              {bonus.upTo ? ' Tháng đang chạy nên thưởng còn tăng theo số hàng bán.' : ''}
              {bonus.ratingLocked ? ' Điểm bình chọn lấy theo lúc chốt.' : ''}
            </p>
          </div>
        )}
      </div>
    </>
  );
}

// Tap the month: a calendar of the 12 months of a year (‹ › change the year) to jump to any month up to `max`;
// months with a bảng chấm công are marked with a dot.
function MonthCalendar({ month, max, withData, onPick, onClose }) {
  const [year, setYear] = useState(Number(month.slice(0, 4)));
  const maxYear = Number(max.slice(0, 4));
  return (
    <div className="month-cal">
      <div className="month-cal-head">
        <button className="btn link month-step" aria-label="Năm trước" onClick={() => setYear(year - 1)}>‹</button>
        <b>Năm {year}</b>
        <button className="btn link month-step" aria-label="Năm sau" disabled={year >= maxYear} onClick={() => setYear(year + 1)}>›</button>
      </div>
      <div className="month-cal-grid">
        {Array.from({ length: 12 }, (_, i) => {
          const m = `${year}-${String(i + 1).padStart(2, '0')}`;
          return (
            <button key={m} className={`month-cal-cell${m === month ? ' on' : ''}`} disabled={m > max} onClick={() => onPick(m)}
              aria-label={`Tháng ${i + 1}/${year}${withData.includes(m) ? ' (có bảng chấm công)' : ''}`}>
              Th {i + 1}
              {withData.includes(m) && <span className="month-cal-dot" />}
            </button>
          );
        })}
      </div>
      <p className="muted small month-cal-hint"><span className="month-cal-dot" /> đã có bảng chấm công · <button className="btn link" onClick={onClose}>Đóng</button></p>
    </div>
  );
}

export default function Payroll({ onBack }) {
  const [dialog, ask] = useDialog();
  const [data, setData] = useState(null);
  const [month, setMonth] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const fail = (e) => ask({ title: 'Lỗi', message: e.message, actions: [{ label: 'OK', style: 'bold' }] });
  const load = (m = month) => api.get(`/admin/payroll${m ? `?month=${m}` : ''}`).then((d) => { setData(d); setMonth(d.month); }).catch(fail);
  useEffect(() => { load(); }, []);

  // one or several .xlsx at once; each is read on its own, so one bad file does not stop the others
  const upload = async (list) => {
    const files = [...(list || [])];
    if (!files.length) return;
    setBusy(true);
    const done = [];
    const failed = [];
    let last = null;
    for (const file of files) {
      try {
        const r = await api.postFile(`/admin/payroll/timesheet?name=${encodeURIComponent(file.name)}`, file);
        last = r.months.at(-1);
        done.push(`${file.name}: ${r.rows} dòng, ${r.employees} nhân viên · ${r.months.map(monthLabel).join(', ')}${r.replaced ? ' (thay file cùng tên)' : ''}`);
      } catch (e) { failed.push(`${file.name}: ${e.message}`); }
    }
    if (fileRef.current) fileRef.current.value = '';
    await load(last || month);
    setBusy(false);
    ask({
      title: failed.length ? (done.length ? 'Có file không tải được' : 'Không tải được file') : `Đã tải ${done.length} bảng chấm công`,
      message: [...done, ...failed].join('\n'),
      actions: [{ label: 'OK', style: 'bold' }],
    });
  };
  const removeFile = (f) => ask({
    title: 'Xoá bảng chấm công?',
    message: `Bỏ file «${f.fileName}» khỏi ${monthLabel(month).toLowerCase()}. Lương sẽ tính lại theo các file còn lại.`,
    actions: [{ label: 'Huỷ' }, {
      label: 'Xoá', style: 'danger',
      onClick: async () => {
        try {
          await api.del(`/admin/payroll/timesheet?month=${month}&name=${encodeURIComponent(f.fileName)}`);
          await load(month);
        } catch (e) { fail(e); }
      },
    }],
  });

  // công bố: staff see their pay of the month only once it is published
  const published = !!data?.publish?.published;
  const setPublished = async (on) => {
    try { await api.put('/admin/payroll/publish', { month, published: on }); await load(month); } catch (e) { fail(e); }
  };
  // khoá sổ: the month's pay is kept as it is now — sales reports, thưởng, rates or decisions no longer change it
  const locked = !!data?.lock?.locked;
  const setLocked = async (on) => {
    try { await api.put('/admin/payroll/lock', { month, locked: on }); await load(month); } catch (e) { fail(e); }
  };
  const toggleLock = () => {
    if (locked) {
      ask({
        title: 'Mở khoá sổ?',
        message: 'Lương sẽ tính lại theo doanh số, thưởng, cách tính và đăng ký mới nhất, số tiền có thể thay đổi.',
        actions: [{ label: 'Huỷ' }, { label: 'Mở khoá', style: 'danger', onClick: () => setLocked(false) }],
      });
    } else {
      ask({
        title: `Khoá sổ lương ${monthLabel(month).toLowerCase()}?`,
        message: `Lương giữ nguyên như bây giờ (tổng ${money(total)}). Nhân viên cập nhật doanh số, thưởng hay đăng ký tăng ca cũng không làm thay đổi. Trong lúc khoá không sửa được bảng chấm công và các ngày.${pending > 0 ? ` Còn ${pending} ngày chờ xác nhận (chưa tính).` : ''}`,
        actions: [{ label: 'Huỷ' }, { label: 'Khoá sổ', style: 'bold', onClick: () => setLocked(true) }],
      });
    }
  };
  const togglePublish = () => {
    if (published) {
      ask({
        title: 'Ẩn lương tháng này?', message: 'Nhân viên sẽ không xem được lương tháng này nữa cho đến khi công bố lại.',
        actions: [{ label: 'Huỷ' }, { label: 'Ẩn', style: 'danger', onClick: () => setPublished(false) }],
      });
    } else {
      ask({
        title: `Công bố lương ${monthLabel(month).toLowerCase()}?`,
        message: `Mỗi nhân viên sẽ xem được lương, giờ làm và thưởng của mình.${pending > 0 ? ` Còn ${pending} ngày chờ xác nhận, lương có thể còn thay đổi.` : ''}`,
        actions: [{ label: 'Huỷ' }, { label: 'Công bố', style: 'bold', onClick: () => setPublished(true) }],
      });
    }
  };
  // step through every month (not only those with a bảng chấm công), up to next month
  const shiftMonth = (m, n) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
  const now = new Date();
  const [picking, setPicking] = useState(false);
  const lastMonth = shiftMonth(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`, 1);
  const total = (data?.employees || []).reduce((s, e) => s + e.totals.net, 0);
  const pending = (data?.employees || []).reduce((s, e) => s + e.totals.pending, 0);
  const requests = (data?.employees || []).reduce((s, e) => s + (e.totals.requests || 0), 0);
  // đăng ký sent after the page was opened: read the month again
  const [refreshing, setRefreshing] = useState(false);
  const [loadedAt, setLoadedAt] = useState(null);
  const refresh = async () => {
    setRefreshing(true);
    await load(month);
    setRefreshing(false);
    setLoadedAt(new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }));
  };
  return (
    <main className="page">
      <header className="nav">
        <button className="btn link back" onClick={onBack}>
          <svg width="10" height="18" viewBox="0 0 10 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 1L1 9l8 8" /></svg>
          Trang chủ
        </button>
      </header>
      <h1 className="page-title">Tính lương</h1>
      {!data && <p className="muted center">Đang tải…</p>}
      {data && (
        <>
          {month && (
            <div className="group month-pick">
              <button className="btn link month-step" aria-label="Tháng trước" onClick={() => load(shiftMonth(month, -1))}>‹</button>
              <button className="btn link month-label month-open" aria-expanded={picking} onClick={() => setPicking(!picking)}>{monthLabel(month)} ▾</button>
              <button className="btn link month-step" aria-label="Tháng sau" disabled={month >= lastMonth} onClick={() => load(shiftMonth(month, 1))}>›</button>
            </div>
          )}
          {month && picking && (
            <MonthCalendar month={month} max={lastMonth} withData={data.months || []} onClose={() => setPicking(false)}
              onPick={(m) => { setPicking(false); load(m); }} />
          )}
          {month && data.files?.length > 0 && (
            <div className="group pad rate-lock">
              <span className="rb-name">
                <b>Công bố cho nhân viên</b>
                <span className="muted small">
                  {published
                    ? `Đã công bố${data.publish.at ? ` ${stamp(data.publish.at)}` : ''}: nhân viên xem được lương tháng này. Sửa gì cũng cập nhật ngay cho nhân viên.`
                    : 'Chưa công bố: nhân viên chưa xem được lương tháng này.'}
                </span>
              </span>
              <button type="button" role="switch" aria-checked={published} aria-label="Công bố cho nhân viên"
                className={`switch${published ? ' on' : ''}`} onClick={togglePublish}>
                <span />
              </button>
            </div>
          )}
          {month && data.files?.length > 0 && (
            <div className={`group pad rate-lock${locked ? ' pay-locked' : ''}`}>
              <span className="rb-name">
                <b>{locked ? '🔒 ' : ''}Khoá sổ</b>
                <span className="muted small">
                  {locked
                    ? `Đã khoá sổ ${stamp(data.lock.at)}${data.lock.by ? ` bởi ${data.lock.by}` : ''}: lương giữ nguyên, doanh số, thưởng hay cách tính thay đổi cũng không ảnh hưởng. Mở khoá để sửa.`
                    : 'Chưa khoá: lương còn thay đổi theo doanh số, thưởng và các ngày admin xác nhận.'}
                </span>
              </span>
              <button type="button" role="switch" aria-checked={locked} aria-label="Khoá sổ"
                className={`switch${locked ? ' on' : ''}`} onClick={toggleLock}>
                <span />
              </button>
            </div>
          )}
          <h3 className="group-title">Bảng chấm công{data.files?.length ? ` · ${data.files.length} file` : ''}</h3>
          <div className="group">
            {(data.files || []).map((f) => (
              <div key={f.fileName} className="row rb-row">
                <span className="rb-name">
                  <b className="pay-file">{f.fileName}</b>
                  <span className="muted small">
                    {f.employees} nhân viên · {f.rows} dòng · {dm(f.from)}–{dm(f.to)} · tải {stamp(f.uploadedAt)}{f.uploadedBy && ` bởi ${f.uploadedBy}`}
                  </span>
                </span>
                <button className="btn link danger-text" disabled={locked} onClick={() => removeFile(f)}>Xoá</button>
              </div>
            ))}
            {data.range && data.range.to < data.range.lastDay && (
              <p className="muted small pay-range">
                Chấm công đến {dm(data.range.to)}, chưa đủ tháng. Tải thêm file, hoặc nhập số giờ các ngày từ {dm(data.range.to.slice(0, 8) + String(Number(data.range.to.slice(8)) + 1).padStart(2, '0'))} ở từng nhân viên.
              </p>
            )}
            <button className="add-row" disabled={busy || locked} onClick={() => fileRef.current?.click()}>
              <UploadIcon size={18} /> {busy ? 'Đang đọc file…' : data.files?.length ? 'Tải thêm bảng chấm công' : 'Tải bảng chấm công (.xlsx)'}
            </button>
            <input ref={fileRef} type="file" hidden multiple accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => upload(e.target.files)} />
          </div>
          <p className="muted small pay-hint">
            Chọn được nhiều file một lần (mỗi máy chấm công hoặc mỗi đợt một file). Một người cùng một ngày có trong nhiều
            file thì lấy file tải sau có giờ chấm; tải lại file cùng tên sẽ thay file cũ.
          </p>
          <Settings settings={data.settings} month={month} locked={locked} onSaved={() => load()} fail={fail} />
          {data.bonus && data.employees.length > 0 && <BonusFund bonus={data.bonus} />}
          {data.employees.length > 0 && (
            <>
              <h3 className="group-title">Lương {monthLabel(month).toLowerCase()} · {data.employees.length} nhân viên</h3>
              <div className="group">
                <div className="row rb-row rb-sum">
                  <span className="rb-name">
                    <b>Tổng thực nhận</b>
                    {pending > 0
                      ? <span className="small d-warn">{pending} ngày chờ xác nhận (đang chưa tính các ngày đó)</span>
                      : <span className="muted small">Đã xác nhận hết các ngày cần xem</span>}
                  </span>
                  <b className="rb-total">{money(total)}</b>
                </div>
                <div className="row ot-refresh">
                  <button className="btn ot-load" disabled={refreshing} onClick={refresh}>
                    <CalendarIcon size={18} /> {refreshing ? 'Đang tải…' : 'Tải tăng ca, trái ca của nhân viên'}
                  </button>
                  <span className="rb-name">
                    <span className="small">
                      {requests > 0 ? `${requests} ngày nhân viên đăng ký tăng ca / trái ca` : 'Chưa có đăng ký tăng ca / trái ca'}
                      {loadedAt && <span className="muted"> · đã tải lúc {loadedAt}</span>}
                    </span>
                    {(data.unmatchedRequests || []).length > 0 && (
                      <span className="small d-warn">
                        Chưa khớp bảng chấm công: {data.unmatchedRequests.map((x) => `${x.name} (${x.days} ngày)`).join(', ')}. Gắn tài khoản ở từng nhân viên.
                      </span>
                    )}
                  </span>
                </div>
                {data.employees.map((e) => <Employee key={e.code} e={e} month={month} range={data.range} accounts={data.accounts || []} probationPct={(data.lockedSettings || data.settings).probationPct} overtimePct={(data.lockedSettings || data.settings).overtimePct} locked={locked} alert={data.alert} onChanged={() => load()} fail={fail} />)}
              </div>
            </>
          )}
          {!data.employees.length && (
            <>
              <p className="muted center">{monthLabel(month)} chưa có bảng chấm công. Tải file xuất từ máy chấm công để tính lương.</p>
              {(data.unmatchedRequests || []).length > 0 && (
                <p className="small center ot-reqs">
                  Đã có đăng ký tăng ca / trái ca: {data.unmatchedRequests.map((x) => `${x.name} (${x.days} ngày)`).join(', ')}. Sẽ hiện ở từng nhân viên khi tải bảng chấm công.
                </p>
              )}
            </>
          )}
        </>
      )}
      {dialog}
    </main>
  );
}
