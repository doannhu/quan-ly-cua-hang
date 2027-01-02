import { readXlsx } from './xlsx.js';

// Tính lương from the attendance export (bảng chấm công) alone — no shift schedule: the shift of a day comes from the
// check-in time (before ca2From = Ca 1, else Ca 2). Times are minutes since midnight throughout.

export const DEFAULT_SETTINGS = {
  baseRate: 0, // lương giờ cơ bản (đ/giờ)
  allowancePerDay: 0, // phụ cấp mỗi ngày công
  insurance: 0, // bảo hiểm trừ vào lương mỗi tháng (một số chung)
  seniorityPct: 10, // + % lương giờ cho mỗi năm làm việc đủ
  probationPct: 85, // nhân viên thử việc: lương giờ = % này của lương giờ cơ bản
  overtimePct: 150, // tăng ca = % lương giờ; ngày lễ tính ×holidayMultiplier
  doubleFromDay: 27, // từ ngày công thứ này của nhân viên (đếm theo ngày đi làm), giờ trong ca tính gấp đôi
  holidayMultiplier: 3, // ngày lễ: giờ trong ca nhân hệ số này (thay cho ×2, không cộng dồn)
  holidays: [], // ngày lễ admin chọn (YYYY-MM-DD)
  shifts: { 1: { start: '07:00', end: '15:00' }, 2: { start: '13:30', end: '21:30' } },
  ca2From: '13:00', // chấm vào từ giờ này trở đi = Ca 2
  ca2FullTo: '21:00', // Ca 2: ra từ giờ này đến hết ca vẫn tính đủ đến hết ca
};

// "Phượng", "PHUONG" -> "phuong"
export const nameKey = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd')
  .toLowerCase().replace(/[^a-z0-9]/g, '');
const pad = (n) => String(n).padStart(2, '0');
export const hhmm = (m) => (m == null ? null : `${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
export const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const floor5 = (m) => m - (m % 5);
// late + early, or staying after the shift, is reported for the admin only when longer than this (minutes)
export const ALERT = 30;

// "07:13", "7:13:00", "15;01" typed by hand, or a day fraction -> minutes, else null
function minutesOf(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v >= 0 && v < 1 ? Math.round(v * 1440) % 1440 : null;
  const m = /^\s*(\d{1,2})\s*[:hH.;,]\s*(\d{2})/.exec(String(v));
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
}
// Excel date serial, "01/12/2026" or "2026-12-01" -> "2026-12-01", else null
function dateOf(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5).toISOString().slice(0, 10);
  }
  const s = String(v ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : null;
}

// Bảng chấm công: a header row "STT | Mã nhân viên | Tên nhân viên | … | Ngày | … | Giờ vào | Giờ ra | … | Ca", one
// row per employee and day. -> [{ code, name, date, stt, in, out, machineShift }]
export function parseTimesheet(buffer) {
  let sheet;
  try {
    sheet = readXlsx(buffer);
  } catch (e) {
    throw Object.assign(new Error(e.message || 'Không đọc được file Excel (.xlsx)'), { status: 400 });
  }
  const rows = [];
  let cols = null;
  for (const { cells } of sheet) {
    if (!cols) {
      const keys = Array.from(cells, nameKey);
      const at = (k) => keys.indexOf(k);
      if (at('manhanvien') >= 0 && at('ngay') >= 0 && at('giovao') >= 0) {
        cols = { stt: at('stt'), code: at('manhanvien'), name: at('tennhanvien'), date: at('ngay'), in: at('giovao'), out: at('giora'), shift: at('ca') };
      }
      continue;
    }
    const date = dateOf(cells[cols.date]);
    const code = String(cells[cols.code] ?? '').trim();
    if (!date || !code) continue;
    const stt = cols.stt >= 0 ? Number(cells[cols.stt]) : NaN;
    rows.push({
      code, name: String(cells[cols.name] ?? '').trim(), date, stt: Number.isFinite(stt) ? stt : null,
      in: minutesOf(cells[cols.in]), out: cols.out >= 0 ? minutesOf(cells[cols.out]) : null,
      machineShift: cols.shift >= 0 ? String(cells[cols.shift] ?? '').trim() : '',
    });
  }
  if (!rows.length) {
    throw Object.assign(new Error('Không tìm thấy dòng chấm công (cần cột «Mã nhân viên», «Ngày», «Giờ vào», «Giờ ra»)'), { status: 400 });
  }
  return rows;
}

// One day's punches. Several rows of the same day (the machine scanned the face again) are merged over every time in
// them: the earliest is the arrival, the latest the leave.
export function mergePunches(list) {
  if (list.length === 1) return { in: list[0].in ?? null, out: list[0].out ?? null };
  const all = list.flatMap((r) => [r.in, r.out]).filter((x) => x != null);
  if (!all.length) return { in: null, out: null };
  const first = Math.min(...all);
  const last = Math.max(...all);
  return { in: first, out: last > first ? last : null };
}

export const lastDay = (month) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
};
// Full years from the start date to `on` (both YYYY-MM-DD).
export function yearsWorked(startDate, on) {
  if (!startDate) return 0;
  let y = Number(on.slice(0, 4)) - Number(startDate.slice(0, 4));
  if (on.slice(5) < startDate.slice(5)) y -= 1;
  return Math.max(0, y);
}

// a day still waiting for the admin: no / missing punch, late / early, tăng ca or trái ca not decided yet
export const isPending = (d) => d.dayStatus === 'pending' || (d.leaveAlert && d.leaveStatus === 'pending')
  || (d.overtimeAlert && d.overtimeStatus === 'pending') || d.swapStatus === 'pending';

// One employee's pay for a month.
//   rows: their timesheet rows of the month; notes: { [date]: { leave, leaveReviewed, overtime, reviewed } } —
//   leave (xin phép): late arrival / early leave / a missing punch counted as the full shift; overtime (tăng ca): time
//   after the end of the shift is paid as overtime — all of it, or otMinutes if the admin typed the hours allowed.
//   leaveReviewed / reviewed: the admin said no.
// `dates`: every date of the timesheet; a date with no row for this employee counts as a day without punches.
// A day with no punch at all waits for the admin: nghỉ (note.absent) or đi làm with the hours they type
// (note.workMinutes). A day with only the check-in or only the check-out was worked: the admin confirms the hours
// (suggested: from the punch to the shift end, or from the shift start to the punch). Older notes: xin phép on such a
// day = the whole shift, "không" = nghỉ (no-punch days only).
// `requests`: what the employee registered in Lịch tăng ca / trái ca, { [date]: { overtime, swap, note, at } } (minutes).
//   Tăng ca registered: the admin reviews it like time after the shift; when approved without typing the hours, it pays
//   the registered hours, capped by the time after the shift if the check-out is there. Trái ca (đổi sang ca khác)
//   registered: the admin approves it (the registered hours, or the hours typed: swap / swapMinutes, swapReviewed = no);
//   those hours of the day are paid at the tăng ca rate instead of ×1 (never less than the day's ×2, ×3 on a ngày lễ).
export function computeEmployee(emp, rows, notes, s, month, dates = [], requests = {}) {
  const sh = Object.fromEntries(Object.entries(s.shifts).map(([k, x]) => [k, { start: toMin(x.start), end: toMin(x.end) }]));
  const split = toMin(s.ca2From || '13:00');
  const years = yearsWorked(emp.startDate, lastDay(month));
  // thử việc: the base rate at probationPct (default 85%), seniority on top as for everyone
  const probation = !!emp.probation;
  const rate = s.baseRate * (probation ? (s.probationPct ?? 85) / 100 : 1) * (1 + (s.seniorityPct / 100) * years);

  const byDate = new Map();
  for (const r of rows) byDate.set(r.date, [...(byDate.get(r.date) || []), r]);
  for (const d of dates) if (!byDate.has(d)) byDate.set(d, []);
  const days = [];
  for (const [date, list] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
    const note = notes[date] || {};
    let { in: inAt, out: outAt } = list.length ? mergePunches(list) : { in: null, out: null };
    // a single punch: a check-out if it is nearer a shift's end than any shift's start (22:06 -> ra ca 2),
    // else a check-in of the shift whose start is nearest
    let lone = null;
    if ((inAt == null) !== (outAt == null)) {
      const p = inAt ?? outAt;
      const marks = Object.entries(sh).flatMap(([k, x]) => [{ shift: Number(k), kind: 'in', at: x.start }, { shift: Number(k), kind: 'out', at: x.end }]);
      lone = marks.reduce((b, m) => (Math.abs(m.at - p) < Math.abs(b.at - p) ? m : b));
      [inAt, outAt] = lone.kind === 'in' ? [p, null] : [null, p];
    }
    const day = { date, in: hhmm(inAt), out: hhmm(outAt), rows: list.length, flags: [], info: [], minutes: 0, otMinutes: 0, swapMinutes: 0 };
    days.push(day);
    // the employee's own registration of the day
    const req = requests[date] || {};
    day.otRequested = req.overtime || 0;
    day.swapRequested = req.swap || 0;
    if (day.otRequested || day.swapRequested) day.request = { note: req.note || '', at: req.at || null };
    if (day.swapRequested) {
      day.swapStatus = note.swap ? 'yes' : note.swapReviewed ? 'no' : 'pending';
      if (note.swap) {
        day.swapManual = Number.isInteger(note.swapMinutes);
        day.swapApproved = day.swapManual ? note.swapMinutes : day.swapRequested;
      }
    }
    if (list.length > 1) {
      const each = list.map((r) => `${hhmm(r.in) || '…'}–${hhmm(r.out) || '…'}`).join(', ');
      day.info.push(`Trùng ngày: ${list.length} dòng (${each}) → tính ${day.in || '…'}–${day.out || '…'}`);
    }
    // the shift: from the check-in time; with no check-in, the machine's "Ca 2" column, else Ca 1
    const machine = list.map((r) => /2/.test(r.machineShift) ? 2 : /1/.test(r.machineShift) ? 1 : null).find(Boolean);
    day.shift = lone ? lone.shift : inAt != null ? (inAt < split ? 1 : 2) : machine || 1;
    const { start, end } = sh[day.shift];
    // tăng ca: the time after the shift (rounded down to 5′), or registered by the employee; the admin decides
    const reviewOvertime = () => {
      day.otActual = outAt != null && outAt >= end ? Math.max(0, floor5(outAt) - end) : 0;
      day.overtimeAlert = (day.extraMinutes || 0) > ALERT || day.otRequested > 0;
      day.overtimeStatus = note.overtime ? 'yes' : note.reviewed ? 'no' : 'pending';
      // approved without typed hours: the time after the shift; registered hours cap it (or stand alone with no check-out)
      day.otDefault = !day.otRequested ? day.otActual : outAt != null ? Math.min(day.otRequested, day.otActual) : day.otRequested;
      if (note.overtime) {
        day.otManual = Number.isInteger(note.otMinutes);
        day.otMinutes = day.otManual ? note.otMinutes : day.otDefault;
      }
    };
    day.lateMinutes = inAt != null ? Math.max(0, floor5(inAt) - start) : 0;
    const fullToEnd = day.shift === 2 && outAt != null && outAt < end && outAt >= toMin(s.ca2FullTo || '21:00');
    day.earlyMinutes = outAt != null && outAt < end && !fullToEnd ? end - floor5(outAt) : 0;
    day.missing = inAt == null && outAt == null ? 'both' : inAt == null ? 'in' : outAt == null ? 'out' : null;
    if (day.missing) {
      day.shiftMinutes = end - start;
      if (day.missing === 'in') {
        // only the check-out: from the shift start to the punch (the whole shift if they left at / after the end)
        day.suggestMinutes = Math.max(0, (outAt >= end || fullToEnd ? end : floor5(outAt)) - start);
      } else if (day.missing === 'out') {
        // only the check-in: from the punch to the shift end
        day.suggestMinutes = Math.max(0, end - Math.max(start, floor5(inAt)));
      }
      const worked = Number.isInteger(note.workMinutes) ? note.workMinutes : note.leave ? end - start : null;
      // no punch: nghỉ or quên chấm công; one punch: they came, the admin only confirms the hours
      day.dayStatus = worked != null ? 'worked' : day.missing === 'both' && (note.absent || note.leaveReviewed) ? 'off' : 'pending';
      if (day.dayStatus === 'worked') {
        day.minutes = worked;
        day.manual = true;
      }
      if (day.dayStatus !== 'off') reviewOvertime();
      continue;
    }
    // short of the shift by more than ALERT: the admin decides whether it was xin phép
    day.leaveAlert = day.lateMinutes + day.earlyMinutes > ALERT;
    day.leaveStatus = note.leave ? 'yes' : note.leaveReviewed ? 'no' : 'pending';
    const from = note.leave ? start : Math.max(start, floor5(inAt));
    let to;
    if (outAt != null && outAt >= end) {
      to = end;
      day.extraMinutes = outAt - end;
    } else {
      to = note.leave || fullToEnd ? end : floor5(outAt);
    }
    reviewOvertime();
    day.from = hhmm(from);
    day.to = hhmm(to);
    day.minutes = Math.max(0, to - from);
  }

  // Pay per day, one multiplier (the highest, never stacked): ngày lễ ×3 > from the doubleFromDay-th work day ×2 > ×1.
  const holidays = new Set(s.holidays || []);
  let workDay = 0;
  for (const day of days) {
    const worked = day.minutes > 0 || day.otMinutes > 0;
    if (worked) workDay++;
    day.workDay = worked ? workDay : null;
    day.holiday = worked && holidays.has(day.date);
    day.double = worked && !day.holiday && workDay >= s.doubleFromDay;
    const mult = day.holiday ? s.holidayMultiplier : day.double ? 2 : 1;
    day.mult = mult;
    // trái ca approved: that many of the day's hours at the tăng ca rate
    day.swapMinutes = day.swapStatus === 'yes' ? Math.min(day.swapApproved || 0, day.minutes) : 0;
    day.swapMult = day.holiday ? s.holidayMultiplier : Math.max(mult, s.overtimePct / 100);
    day.pay = Math.round(((day.minutes - day.swapMinutes) / 60) * rate * mult);
    day.swapPay = Math.round((day.swapMinutes / 60) * rate * day.swapMult);
    day.otPay = Math.round((day.otMinutes / 60) * rate * (day.holiday ? s.holidayMultiplier : s.overtimePct / 100));
  }

  const sum = (f) => days.reduce((t, d) => t + (f(d) || 0), 0);
  const workDays = workDay;
  const regularPay = sum((d) => d.pay);
  const overtimePay = sum((d) => d.otPay);
  const swapPay = sum((d) => d.swapPay);
  const allowance = workDays * s.allowancePerDay;
  // phụ cấp chức danh: fixed amounts per month for the extra jobs the admin gave the employee, paid when they worked
  const roles = emp.roles || [];
  const roleAllowance = workDays > 0 ? roles.reduce((t, x) => t + x.amount, 0) : 0;
  const gross = regularPay + overtimePay + swapPay + allowance + roleAllowance;
  // BHXH: deducted when the employee pays it (emp.noInsurance = the admin switched it off) and worked that month
  const insurance = workDays > 0 && !emp.noInsurance ? s.insurance : 0;
  return {
    code: emp.code, name: emp.name, startDate: emp.startDate || null, probation, paysInsurance: !emp.noInsurance,
    roles, years, rate: Math.round(rate),
    days,
    totals: {
      workDays,
      hours: sum((d) => d.minutes) / 60,
      overtimeHours: sum((d) => d.otMinutes) / 60,
      swapHours: sum((d) => d.swapMinutes) / 60,
      regularPay, overtimePay, swapPay, allowance, roleAllowance, gross,
      doubleHours: sum((d) => (d.double ? d.minutes - d.swapMinutes : 0)) / 60,
      holidayHours: sum((d) => (d.holiday ? d.minutes - d.swapMinutes : 0)) / 60,
      doublePay: sum((d) => (d.double ? d.pay : 0)),
      holidayPay: sum((d) => (d.holiday ? d.pay : 0)),
      insurance,
      net: gross - insurance,
      // days waiting for the admin: no / missing punch, late / early, or stayed after the shift, not decided yet
      pending: days.filter(isPending).length,
      requests: days.filter((d) => d.request).length,
      offDays: days.filter((d) => d.dayStatus === 'off').length,
    },
  };
}
