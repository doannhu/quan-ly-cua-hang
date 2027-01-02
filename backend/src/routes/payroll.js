import express, { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { ALERT, DEFAULT_SETTINGS, computeEmployee, isPending, lastDay, parseTimesheet } from '../payroll.js';
import { nowParts } from './reports.js';
import { KINDS, DEFAULT_BONUS, bonusOf, round3 } from './sales.js';
import { nameKey, ratingService, splitBonus } from './ratings.js';

const MONTH = /^\d{4}-\d{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const money = z.number().int().min(0).max(1e9);
const h = (fn) => (req, res, next) => fn(req, res).catch(next);

// Tính lương (admin). Everything is kept in the settings collection:
//   paySettings                 rates and shift times (DEFAULT_SETTINGS)
//   payTimesheet:YYYY-MM        { fileName, uploadedAt, uploadedBy, rows } — the month's attendance rows
//   payNotes:YYYY-MM            { notes: { [code]: { [date]: { leave, leaveReviewed, overtime, reviewed, otMinutes, absent, workMinutes } } } }
//   payPublish:YYYY-MM          { published, at, by } — the admin công bố the month: only then staff see their pay
//   payLock:YYYY-MM             { locked, at, by, snapshot } — khoá sổ: the month's pay as it was when the admin locked
//                               it; served instead of computing again, so later sales reports, thưởng, rates or
//                               decisions do not change it. While locked the month's timesheet, decisions, ngày lễ and
//                               staff registrations cannot be changed.
//   payRequest:YYYY-MM:<userId> { userId, name, days: { [date]: { overtime, swap, note, at } } } — Lịch tăng ca / trái ca
//                               a staff member registered (minutes); read again every time the month is computed, so
//                               what they send later shows up for the admin by itself
//   payEmployee:<code>          { startDate, userId, official, insurance } — for thâm niên; official: false = thử việc;
//                               insurance: false = không trừ BHXH; roles = phụ cấp chức danh [{ title, amount }]
//                               (each extra job and its amount per month); the account (userId, 'none' = no account) when the
//                               name in the timesheet does not match one by itself
//
// Thưởng (from the month's sales reports, at the current thưởng bán hàng rates): only staff in the bầu chọn list who
// sent sales reports that month get it. Each keeps 70% of their own thưởng bán hàng; the other 30% of everyone's goes
// into one quỹ chung: 2/3 of it is shared equally among them, 1/3 by bầu chọn points (as on the bầu chọn page:
// points × X, rounded down to 1.000đ, someone nobody rated counts with the team's average).
export const OWN_SHARE = 0.7;
export const EQUAL_SHARE = 2 / 3;
export default function payrollRoutes(deps) {
  const { settings, users, sales } = deps;
  const ratingsOf = ratingService(deps);
  const r = Router();
  const adm = [requireAuth, requireRole('admin')];
  const get = async (k) => (await settings.find({ key: k }))[0] || null;
  const put = async (k, patch) => {
    const cur = await get(k);
    if (cur) await settings.update(cur.id, patch);
    else await settings.insert({ key: k, ...patch });
  };
  const loadSettings = async () => {
    const doc = await get('paySettings');
    const { id: _i, key: _k, createdAt: _c, updatedAt: _u, ...saved } = doc || {};
    return { ...DEFAULT_SETTINGS, ...saved, shifts: { ...DEFAULT_SETTINGS.shifts, ...(saved.shifts || {}) } };
  };
  // the files of a stored month, oldest upload first (a month stored with one file has fileName / rows on the doc)
  const filesOf = (doc) => {
    if (!doc) return [];
    if (Array.isArray(doc.files)) return doc.files;
    return doc.rows ? [{ fileName: doc.fileName || 'Bảng chấm công', uploadedAt: doc.uploadedAt, uploadedBy: doc.uploadedBy, rows: doc.rows }] : [];
  };
  // All files of a month as one list of rows. An employee (by code) and day found in several files takes the rows of
  // the latest uploaded file that has a punch that day — a file where the day is "V" (no punch, e.g. the other
  // store's machine) does not wipe out the punches of another file; with no punch anywhere, the latest file's rows.
  const mergeFiles = (files) => {
    const pick = new Map();
    for (const f of files) {
      const byDay = new Map();
      for (const x of f.rows) byDay.set(`${x.code}|${x.date}`, [...(byDay.get(`${x.code}|${x.date}`) || []), x]);
      for (const [k, list] of byDay) {
        const punched = list.some((x) => x.in != null || x.out != null);
        const cur = pick.get(k);
        if (!cur || punched || !cur.punched) pick.set(k, { list: list.map((x) => ({ ...x, file: f.fileName })), punched });
      }
    }
    return [...pick.values()].flatMap((x) => x.list);
  };
  // the month's thưởng per listed staff member who sent sales reports (see the top of the file)
  const bonusOfMonth = async (month) => {
    const today = nowParts().date;
    const upTo = month === today.slice(0, 7) ? today : lastDay(month);
    const [list, [rateDoc], staff] = await Promise.all([
      sales.find({ date: { $gte: `${month}-01`, $lte: upTo } }), settings.find({ key: 'salesBonus' }), ratingsOf.staffList(),
    ]);
    const rates = Object.fromEntries(KINDS.map(({ key: k }) => [k, Number.isInteger(rateDoc?.[k]) ? rateDoc[k] : DEFAULT_BONUS[k]]));
    const byUser = new Map();
    for (const x of list) byUser.set(x.userId, [...(byUser.get(x.userId) || []), x]);
    const kindsOf = (l) => Object.fromEntries(KINDS.map(({ key: k }) => [k, round3(l.reduce((t, x) => t + (x[k]?.qty || 0), 0))]));
    const eligible = staff.filter((c) => byUser.has(c.id));
    const own = new Map(eligible.map((c) => [c.id, bonusOf(kindsOf(byUser.get(c.id)), rates)]));
    const salesTotal = [...own.values()].reduce((t, v) => t + v, 0);
    const fund = Math.round(salesTotal * (1 - OWN_SHARE));
    const equalPool = Math.round(fund * EQUAL_SHARE);
    const ratingPool = fund - equalPool;
    const equalEach = eligible.length ? Math.floor(equalPool / eligible.length / 1000) * 1000 : 0;
    const lock = await ratingsOf.lockOf(month);
    const view = lock?.snapshot || await ratingsOf.adminView(month);
    const points = new Map(view.staff.map((x) => [x.id, x.points ?? null]));
    const split = splitBonus(eligible.map((c) => ({ id: c.id, name: c.name, points: points.get(c.id) ?? null })), ratingPool);
    const byRating = new Map(split.rows.map((x) => [x.id, x]));
    const people = eligible.map((c) => {
      const sb = own.get(c.id);
      const x = byRating.get(c.id);
      const mine = Math.round(sb * OWN_SHARE);
      return { id: c.id, name: c.name, salesBonus: sb, own: mine, equal: equalEach, rating: x.total, points: x.points, usedPoints: x.usedPoints,
        estimated: x.estimated, total: mine + equalEach + x.total };
    });
    return {
      upTo: month === today.slice(0, 7) ? today : null, salesTotal, fund, equalPool, ratingPool, equalEach,
      perPoint: split.perPoint, ratingLocked: !!lock, people,
    };
  };

  // the months the admin has công bố to the staff
  const publishedMonths = async () => new Set((await settings.find({}))
    .filter((x) => /^payPublish:\d{4}-\d{2}$/.test(x.key || '') && x.published).map((x) => x.key.slice(11)));

  const months = async () => (await settings.find({}))
    .map((x) => /^payTimesheet:(\d{4}-\d{2})$/.exec(x.key || '')?.[1]).filter(Boolean).sort().reverse();

  // one month's pay of every employee, with the thưởng and each one's account — for the admin page and for each
  // staff member's own page
  const monthView = async (month) => {
    const s = await loadSettings();
    const [sheet, notesDoc, docs] = await Promise.all([get(`payTimesheet:${month}`), get(`payNotes:${month}`), settings.find({})]);
    const empDocs = docs.filter((x) => (x.key || '').startsWith('payEmployee:'));
    const starts = new Map(empDocs.map((x) => [x.key.slice(12), x.startDate || null]));
    const probation = new Set(empDocs.filter((x) => x.official === false).map((x) => x.key.slice(12)));
    const noInsurance = new Set(empDocs.filter((x) => x.insurance === false).map((x) => x.key.slice(12)));
    // phụ cấp chức danh (a doc saved with one role has roleTitle / roleAllowance)
    const rolesOf = (x) => (Array.isArray(x.roles) ? x.roles : x.roleAllowance ? [{ title: x.roleTitle || '', amount: x.roleAllowance }] : []);
    const roles = new Map(empDocs.map((x) => [x.key.slice(12), rolesOf(x)]));
    const links = new Map(empDocs.filter((x) => x.userId).map((x) => [x.key.slice(12), x.userId]));
    const [accountList, bonus] = await Promise.all([users.find({ active: true }), bonusOfMonth(month)]);
    const requests = new Map(docs.filter((x) => (x.key || '').startsWith(`payRequest:${month}:`) && x.days && Object.keys(x.days).length)
      .map((x) => [x.userId, x]));
    const accounts = accountList.filter((u) => u.role !== 'admin').map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    const byKey = new Map(accounts.map((u) => [nameKey(u.name), u]));
    // the account of a timesheet name: the one the admin picked, else the same name ("myvo"), else the first word if
    // that is an account ("MY LE" -> my)
    const accountOf = (code, name) => {
      const id = links.get(code);
      if (id) return id === 'none' ? { account: null, linked: 'manual' } : { account: accounts.find((u) => u.id === id) || null, linked: 'manual' };
      const u = byKey.get(nameKey(name)) || byKey.get(nameKey(String(name).trim().split(/\s+/)[0]));
      return { account: u || null, linked: u ? 'auto' : null };
    };
    const bonusOf2 = new Map(bonus.people.map((p) => [p.id, p]));
    const notes = notesDoc?.notes || {};
    const files = filesOf(sheet);
    const rows = mergeFiles(files);
    const byCode = new Map();
    for (const x of rows) byCode.set(x.code, [...(byCode.get(x.code) || []), x]);
    const dates = rows.map((x) => x.date).sort();
    // every date of the month up to today, so a day missing from the file (e.g. 31/12 when the file stops at 30/12)
    // is asked about too: the admin marks it nghỉ or types the hours
    const allDates = [];
    if (dates.length) {
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const cap = lastDay(month) < today ? lastDay(month) : today; // a month still running stops at today
      const end = dates.at(-1) > cap ? dates.at(-1) : cap;
      for (let d = new Date(`${month}-01T00:00:00Z`); d.toISOString().slice(0, 10) <= end; d.setUTCDate(d.getUTCDate() + 1)) {
        allDates.push(d.toISOString().slice(0, 10));
      }
    }
    const paidIds = new Set();
    const usedRequests = new Set();
    const employees = [...byCode].map(([code, list]) => ({ code, list, name: list.find((x) => x.name)?.name || code }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi')).map(({ code, list, name }) => {
        const { account, linked } = accountOf(code, name);
        // one account goes to one timesheet name only (the first, if two are linked to it): its thưởng and its
        // Lịch tăng ca / trái ca
        const taken = !!account && paidIds.has(account.id);
        if (account && !taken) paidIds.add(account.id);
        const mine = account && !taken ? requests.get(account.id) : null;
        if (mine) usedRequests.add(account.id);
        const e = computeEmployee(
          { code, name, startDate: starts.get(code), probation: probation.has(code), noInsurance: noInsurance.has(code), roles: roles.get(code) || [] },
          list, notes[code] || {}, s, month, allDates, mine?.days || {},
        );
        const b = account && !taken ? bonusOf2.get(account.id) || null : null;
        const bonusTotal = b?.total || 0;
        return { ...e, account, linked, sharedAccount: taken, bonus: b, totals: { ...e.totals, bonus: bonusTotal, net: e.totals.net + bonusTotal } };
      });
    bonus.unpaid = bonus.people.filter((p) => !paidIds.has(p.id)).map((p) => ({ id: p.id, name: p.name, total: p.total }));
    // registrations of accounts not linked to any timesheet name: the admin has to link them first
    const unmatchedRequests = [...requests.values()].filter((x) => !usedRequests.has(x.userId))
      .map((x) => ({ id: x.userId, name: accounts.find((u) => u.id === x.userId)?.name || x.name, days: Object.keys(x.days).length }));
    return { s, files, rows, dates, employees, bonus, accounts, unmatchedRequests };
  };

  // the month's pay as the pages show it: computed now, or the khoá sổ snapshot
  const livePayload = async (month) => {
    const { s, files, rows, dates, employees, bonus, accounts, unmatchedRequests } = await monthView(month);
    return {
      settings: s,
      files: files.map(({ rows: list, ...f }) => {
        const d = list.map((x) => x.date).sort();
        return { ...f, rows: list.length, employees: new Set(list.map((x) => x.code)).size, from: d[0], to: d.at(-1) };
      }),
      range: rows.length ? { from: dates[0], to: dates.at(-1), lastDay: lastDay(month) } : null,
      employees, bonus, accounts, unmatchedRequests,
    };
  };
  const lockDoc = (month) => get(`payLock:${month}`);
  const isLocked = async (month) => !!(await lockDoc(month))?.locked;
  const payloadOf = async (month) => {
    const lock = await lockDoc(month);
    if (lock?.locked && lock.snapshot) return { ...lock.snapshot, lock: { locked: true, at: lock.at, by: lock.by } };
    return { ...(await livePayload(month)), lock: { locked: false } };
  };
  const LOCKED = 'Tháng này đã khoá sổ. Mở khoá sổ ở trang Tính lương để sửa.';

  // GET /admin/payroll?month=YYYY-MM (default: the latest uploaded month, else this month) -> the month's pay per
  // employee; any month can be opened, one with no bảng chấm công yet has no employees. `settings` is always the
  // current cách tính (for editing); a khoá sổ month's pay was computed with `lockedSettings`.
  r.get('/admin/payroll', adm, h(async (req, res) => {
    const all = await months();
    const month = MONTH.test(req.query.month || '') ? req.query.month : all[0] || nowParts().date.slice(0, 7);
    const { settings: used, ...p } = await payloadOf(month);
    res.json({
      months: all, month, settings: p.lock.locked ? await loadSettings() : used, lockedSettings: p.lock.locked ? used : null, alert: ALERT,
      ...p,
      publish: (await get(`payPublish:${month}`)) || { published: false },
    });
  }));

  // PUT /admin/payroll/lock { month, locked } — khoá sổ: keep the month's pay as it is now (or open it again)
  r.put('/admin/payroll/lock', adm, h(async (req, res) => {
    const b = z.object({ month: z.string().regex(MONTH), locked: z.boolean() }).strict().safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Yêu cầu không hợp lệ' });
    const { month, locked } = b.data;
    if (locked) {
      if (!(await months()).includes(month)) return res.status(404).json({ error: 'Tháng này chưa có bảng chấm công' });
      if (await isLocked(month)) return res.json({ ok: true, locked: true });
      await put(`payLock:${month}`, { locked: true, at: new Date().toISOString(), by: req.user.name, snapshot: await livePayload(month) });
    } else {
      await put(`payLock:${month}`, { locked: false, at: new Date().toISOString(), by: req.user.name, snapshot: null });
    }
    res.json({ ok: true, locked });
  }));

  // PUT /admin/payroll/publish { month, published } — công bố a month to the staff (or take it back)
  r.put('/admin/payroll/publish', adm, h(async (req, res) => {
    const b = z.object({ month: z.string().regex(MONTH), published: z.boolean() }).strict().safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Yêu cầu không hợp lệ' });
    if (!(await months()).includes(b.data.month)) return res.status(404).json({ error: 'Tháng này chưa có bảng chấm công' });
    await put(`payPublish:${b.data.month}`, { published: b.data.published, at: new Date().toISOString(), by: req.user.name });
    res.json({ ok: true, published: b.data.published });
  }));

  // GET /payroll/mine?month=YYYY-MM (default: the latest công bố month) — a staff member's own pay only, and only of
  // months the admin has công bố: the timesheet name linked to their account (see accountOf), its days, totals and
  // thưởng. Nothing about anyone else.
  r.get('/payroll/mine', requireAuth, h(async (req, res) => {
    const shown = await publishedMonths();
    const all = (await months()).filter((m) => shown.has(m));
    const month = MONTH.test(req.query.month || '') && all.includes(req.query.month) ? req.query.month : all[0] || null;
    if (!month) return res.json({ months: all, month: null, me: null });
    const { settings: s, employees, bonus, lock } = await payloadOf(month);
    const e = employees.find((x) => x.account?.id === req.user.id && !x.sharedAccount);
    if (!e) return res.json({ months: all, month, me: null });
    const day = (d) => ({
      date: d.date, shift: d.shift, in: d.in, out: d.out, from: d.from || null, to: d.to || null, missing: d.missing || null,
      minutes: d.minutes, pay: d.pay, otMinutes: d.otMinutes, otPay: d.otPay, holiday: !!d.holiday, double: !!d.double,
      dayStatus: d.dayStatus || null,
      otRequested: d.otRequested, swapRequested: d.swapRequested, swapMinutes: d.swapMinutes, swapPay: d.swapPay,
      overtimeStatus: d.overtimeAlert ? d.overtimeStatus : null, swapStatus: d.swapStatus || null,
      // waiting for the admin (no / missing punch, xin phép, tăng ca or trái ca not decided yet)
      pending: isPending(d),
    });
    const b = e.bonus;
    res.json({
      months: all, month, upTo: lock.locked ? null : bonus.upTo, locked: lock.locked,
      shifts: s.shifts, overtimePct: s.overtimePct, holidayMultiplier: s.holidayMultiplier, doubleFromDay: s.doubleFromDay,
      me: {
        name: e.name, rate: e.rate, years: e.years, probation: e.probation, paysInsurance: e.paysInsurance, roles: e.roles,
        totals: e.totals, days: e.days.map(day),
        bonus: b && { salesBonus: b.salesBonus, own: b.own, equal: b.equal, rating: b.rating, total: b.total },
      },
    });
  }));

  // Lịch tăng ca / trái ca (staff): each day they register the hours of tăng ca and / or trái ca (đổi sang ca khác).
  // Months open: last month, this month and next month, until the admin công bố the month. What the admin already
  // decided is locked: the tăng ca of a day once tăng ca is decided, the trái ca once trái ca is. Before công bố staff only see what they registered, not the decisions.
  const openMonths = () => {
    const now = nowParts().date.slice(0, 7);
    const shift = (m, n) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
    return [shift(now, -1), now, shift(now, 1)];
  };
  const requestKey = (month, userId) => `payRequest:${month}:${userId}`;
  // the timesheet day of this account (decisions and punches), if the month is uploaded
  const myDays = async (month, userId) => {
    if (!(await months()).includes(month)) return null;
    const { employees } = await payloadOf(month);
    return employees.find((x) => x.account?.id === userId && !x.sharedAccount) || null;
  };
  const lockOf = (d) => ({ overtime: !!d?.overtimeAlert && d.overtimeStatus !== 'pending', swap: !!d?.swapStatus && d.swapStatus !== 'pending' });

  // GET /payroll/requests?month=YYYY-MM (default: this month)
  r.get('/payroll/requests', requireAuth, h(async (req, res) => {
    const open = openMonths();
    const month = MONTH.test(req.query.month || '') ? req.query.month : open[1];
    const [doc, pub] = await Promise.all([get(requestKey(month, req.user.id)), get(`payPublish:${month}`)]);
    const published = !!pub?.published;
    const e = await myDays(month, req.user.id);
    const locked = {};
    const decisions = {};
    for (const d of e?.days || []) {
      const l = lockOf(d);
      if (l.overtime || l.swap) locked[d.date] = l;
      // the admin's decisions are shown once the month is công bố
      if (published && d.request) {
        decisions[d.date] = {
          overtime: d.otRequested ? { status: d.overtimeStatus, minutes: d.otMinutes } : null,
          swap: d.swapRequested ? { status: d.swapStatus, minutes: d.swapMinutes } : null,
        };
      }
    }
    res.json({
      month, months: open, today: nowParts().date, editable: open.includes(month) && !published && !(await isLocked(month)), published,
      days: doc?.days || {}, locked, decisions: published ? decisions : null,
    });
  }));

  // PUT /payroll/requests { date, overtime, swap, note } — minutes (0 = none); both 0 removes the day
  r.put('/payroll/requests', requireAuth, h(async (req, res) => {
    if (req.user.role === 'admin') return res.status(403).json({ error: 'Chỉ dành cho nhân viên' });
    const realDate = (d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
    const mins = z.number().int().min(0).max(1440);
    const b = z.object({ date: z.string().regex(DATE).refine(realDate), overtime: mins.max(720), swap: mins, note: z.string().trim().max(200).optional() })
      .strict().safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Thông tin đăng ký không hợp lệ' });
    const { date, overtime, swap, note = '' } = b.data;
    const month = date.slice(0, 7);
    if (!openMonths().includes(month)) return res.status(400).json({ error: 'Chỉ đăng ký được tháng trước, tháng này và tháng sau' });
    if ((await get(`payPublish:${month}`))?.published || await isLocked(month)) {
      return res.status(409).json({ error: 'Lương tháng này đã chốt, không sửa được nữa. Báo admin nếu cần sửa.' });
    }
    const e = await myDays(month, req.user.id);
    const lock = lockOf(e?.days.find((d) => d.date === date));
    const k = requestKey(month, req.user.id);
    const days = { ...((await get(k))?.days || {}) };
    const was = days[date] || {};
    if ((lock.overtime && overtime !== (was.overtime || 0)) || (lock.swap && swap !== (was.swap || 0))) {
      return res.status(409).json({ error: `Admin đã xem ${lock.overtime && overtime !== (was.overtime || 0) ? 'tăng ca' : 'trái ca'} ngày này, không sửa được nữa. Báo admin nếu cần sửa.` });
    }
    if (!overtime && !swap) delete days[date];
    else days[date] = { overtime, swap, note, at: new Date().toISOString() };
    await put(k, { userId: req.user.id, name: req.user.name, days });
    res.json({ ok: true, days });
  }));

  // POST /admin/payroll/timesheet?name=<file name> with the .xlsx as the body. A month can hold several files (e.g. one
  // per machine or per half month). The rows are grouped by month and added to each month as one file; uploading a
  // file with the same name again replaces that file.
  r.post('/admin/payroll/timesheet', [...adm, express.raw({ type: () => true, limit: '20mb' })], h(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Thiếu file' });
    const rows = parseTimesheet(req.body);
    const byMonth = new Map();
    for (const x of rows) byMonth.set(x.date.slice(0, 7), [...(byMonth.get(x.date.slice(0, 7)) || []), x]);
    const fileName = String(req.query.name || '').slice(0, 200) || 'Bảng chấm công';
    const uploadedAt = new Date().toISOString();
    for (const month of byMonth.keys()) {
      if (await isLocked(month)) return res.status(409).json({ error: `Tháng ${Number(month.slice(5))}/${month.slice(0, 4)} đã khoá sổ. Mở khoá sổ rồi tải lại file.` });
    }
    let replaced = false;
    for (const [month, list] of byMonth) {
      const k = `payTimesheet:${month}`;
      const old = filesOf(await get(k));
      replaced ||= old.some((f) => f.fileName === fileName);
      const next = [...old.filter((f) => f.fileName !== fileName), { fileName, uploadedAt, uploadedBy: req.user.name, rows: list }];
      await put(k, { files: next, fileName: null, rows: null });
    }
    res.json({
      fileName, replaced,
      months: [...byMonth.keys()].sort(),
      rows: rows.length,
      employees: new Set(rows.map((x) => x.code)).size,
    });
  }));

  // DELETE /admin/payroll/timesheet?month=YYYY-MM&name=<file name>: remove one file from a month (the month goes away
  // with its last file).
  r.delete('/admin/payroll/timesheet', adm, h(async (req, res) => {
    const month = String(req.query.month || '');
    const name = String(req.query.name || '');
    if (!MONTH.test(month)) return res.status(400).json({ error: 'Tháng không hợp lệ' });
    if (await isLocked(month)) return res.status(409).json({ error: LOCKED });
    const doc = await get(`payTimesheet:${month}`);
    const old = filesOf(doc);
    if (!old.some((f) => f.fileName === name)) return res.status(404).json({ error: 'Không có file này' });
    const next = old.filter((f) => f.fileName !== name);
    if (next.length) await put(`payTimesheet:${month}`, { files: next, fileName: null, rows: null });
    else await settings.remove(doc.id);
    res.json({ ok: true, left: next.length });
  }));

  r.put('/admin/payroll/settings', adm, h(async (req, res) => {
    const shift = z.object({ start: z.string().regex(TIME), end: z.string().regex(TIME) });
    const b = z.object({
      baseRate: money, allowancePerDay: money, insurance: money,
      seniorityPct: z.number().min(0).max(100), probationPct: z.number().min(1).max(100), overtimePct: z.number().min(100).max(500),
      doubleFromDay: z.number().int().min(1).max(32), holidayMultiplier: z.number().min(1).max(10),
      ca2From: z.string().regex(TIME), ca2FullTo: z.string().regex(TIME),
      shifts: z.object({ 1: shift, 2: shift }),
    }).partial().strict().safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Cấu hình không hợp lệ' });
    const cur = await loadSettings();
    const next = { ...cur, ...b.data, shifts: { ...cur.shifts, ...(b.data.shifts || {}) } };
    await put('paySettings', next);
    res.json(next);
  }));

  // Ngày lễ of one month: { month, dates } replaces that month's holidays (other months kept).
  r.put('/admin/payroll/holidays', adm, h(async (req, res) => {
    const b = z.object({ month: z.string().regex(MONTH), dates: z.array(z.string().regex(DATE)).max(31) }).safeParse(req.body);
    if (!b.success || b.data.dates.some((d) => !d.startsWith(b.data.month))) return res.status(400).json({ error: 'Ngày lễ không hợp lệ' });
    if (await isLocked(b.data.month)) return res.status(409).json({ error: LOCKED });
    const cur = await loadSettings();
    const holidays = [...new Set([...(cur.holidays || []).filter((d) => !d.startsWith(b.data.month)), ...b.data.dates])].sort();
    await put('paySettings', { ...cur, holidays });
    res.json({ holidays });
  }));

  // An employee's ngày vào làm (thâm niên), account (for thưởng) and/or chính thức / thử việc:
  //   { startDate?: YYYY-MM-DD | null, userId?: <account id> | 'none' (no account) | null (match by name again),
  //     official?: boolean (false = thử việc, paid probationPct of the base rate),
  //     insurance?: boolean (false = không trừ BHXH),
  //     roles?: [{ title, amount }] (phụ cấp chức danh: each extra job and đ per month; [] = none) }
  r.put('/admin/payroll/employees/:code', adm, h(async (req, res) => {
    const realDate = (d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
    const b = z.object({ startDate: z.string().regex(DATE).refine(realDate).nullable().optional(), userId: z.string().min(1).max(80).nullable().optional(), official: z.boolean().optional(), insurance: z.boolean().optional(),
      roles: z.array(z.object({ title: z.string().trim().min(1).max(100), amount: money.min(1) })).max(10).optional() }).strict().safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Thông tin nhân viên không hợp lệ' });
    if (b.data.userId && b.data.userId !== 'none' && !(await users.get(b.data.userId))) return res.status(400).json({ error: 'Không có tài khoản này' });
    const patch = {};
    if (b.data.startDate !== undefined) patch.startDate = b.data.startDate;
    if (b.data.userId !== undefined) patch.userId = b.data.userId;
    if (b.data.official !== undefined) patch.official = b.data.official;
    if (b.data.insurance !== undefined) patch.insurance = b.data.insurance;
    if (b.data.roles) { patch.roles = b.data.roles; patch.roleTitle = null; patch.roleAllowance = null; }
    await put(`payEmployee:${String(req.params.code).slice(0, 40)}`, patch);
    res.json({ ok: true });
  }));

  // The admin's decision on one day: { month, code, date, kind, value }
  //   kind 'leave' | 'overtime': value true = xin phép / tăng ca, false = không, null = chưa xem
  //   kind 'overtime' with minutes (1–1440) = tăng ca, paying only that many minutes (the hours the admin allows)
  //   kind 'swap' (trái ca the employee registered): true = duyệt the registered hours, minutes = duyệt that many,
  //   false = không, null = chưa xem
  //   kind 'day' (a day with a punch missing or none): value 'off' = nghỉ, minutes (1–1440) = đi làm that long,
  //   null = chưa xem
  const noteInput = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('leave'), value: z.boolean().nullable() }),
    z.object({ kind: z.literal('overtime'), value: z.union([z.boolean(), z.number().int().min(1).max(1440), z.null()]) }),
    z.object({ kind: z.literal('swap'), value: z.union([z.boolean(), z.number().int().min(1).max(1440), z.null()]) }),
    z.object({ kind: z.literal('day'), value: z.union([z.literal('off'), z.number().int().min(1).max(1440), z.null()]) }),
  ]);
  const setDay = (day, kind, value) => {
    if (kind === 'day') {
      delete day.leave; delete day.leaveReviewed;
      day.absent = value === 'off';
      if (typeof value === 'number') day.workMinutes = value; else delete day.workMinutes;
    } else {
      const [yes, no, minutes] = { leave: ['leave', 'leaveReviewed'], overtime: ['overtime', 'reviewed', 'otMinutes'], swap: ['swap', 'swapReviewed', 'swapMinutes'] }[kind];
      day[yes] = value === true || typeof value === 'number';
      day[no] = value === false;
      if (minutes) { if (typeof value === 'number') day[minutes] = value; else delete day[minutes]; }
    }
  };
  r.put('/admin/payroll/notes', adm, h(async (req, res) => {
    const base = z.object({ month: z.string().regex(MONTH), code: z.string().min(1).max(40), date: z.string().regex(DATE) }).passthrough().safeParse(req.body);
    const n = noteInput.safeParse(req.body);
    if (!base.success || !n.success || !base.data.date.startsWith(base.data.month)) return res.status(400).json({ error: 'Ghi chú không hợp lệ' });
    const { month, code, date } = base.data;
    if (await isLocked(month)) return res.status(409).json({ error: LOCKED });
    const k = `payNotes:${month}`;
    const notes = (await get(k))?.notes || {};
    const day = { ...(notes[code]?.[date] || {}) };
    setDay(day, n.data.kind, n.data.value);
    notes[code] = { ...(notes[code] || {}), [date]: day };
    await put(k, { notes });
    res.json({ ok: true });
  }));

  // Several days at once marked nghỉ: { month, code, dates: [YYYY-MM-DD] } (the "còn lại là nghỉ" button)
  r.put('/admin/payroll/notes/off', adm, h(async (req, res) => {
    const b = z.object({ month: z.string().regex(MONTH), code: z.string().min(1).max(40), dates: z.array(z.string().regex(DATE)).min(1).max(31) }).safeParse(req.body);
    if (!b.success || b.data.dates.some((d) => !d.startsWith(b.data.month))) return res.status(400).json({ error: 'Danh sách ngày không hợp lệ' });
    const { month, code, dates } = b.data;
    if (await isLocked(month)) return res.status(409).json({ error: LOCKED });
    const k = `payNotes:${month}`;
    const notes = (await get(k))?.notes || {};
    const mine = { ...(notes[code] || {}) };
    for (const d of dates) { const day = { ...(mine[d] || {}) }; setDay(day, 'day', 'off'); mine[d] = day; }
    notes[code] = mine;
    await put(k, { notes });
    res.json({ ok: true, count: dates.length });
  }));

  return r;
}
