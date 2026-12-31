import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { nowParts } from './reports.js';
import { KINDS, DEFAULT_BONUS, bonusOf, round3 } from './sales.js';

// Đánh giá đồng nghiệp: each month every listed staff member rates each colleague (never themselves) from 1 to 5 on
// every category, with an optional note about that colleague. One document per rater, colleague and month:
// { raterId, raterName, targetId, month: 'YYYY-MM', scores: { [category]: 1..5 }, note, createdAt, updatedAt,
//   submitted: { scores, note, at } }.
// Staff pick the month (this one or earlier) and save each rating as a draft; once every colleague is rated they nộp
// the month, which copies the drafts into `submitted` — only that counts for the admin. They can change ratings and
// nộp again until the admin chốt the month (settings `ratingLock:YYYY-MM`, which also keeps the results as they were).
// The admin can switch that off (settings `ratingPolicy` { allowEdit: false }): then a month can be nộp only once and
// is read-only for that person afterwards, and their own scores are no longer shown to them.
// Staff only see their own ratings; the admin sees averages, the notes (without who wrote them) and who has nộp.
export const RATING_CATEGORIES = [
  { key: 'hoTro', label: 'Chủ động hỗ trợ đồng nghiệp' },
  { key: 'trachNhiem', label: 'Có tinh thần trách nhiệm' },
  { key: 'khongTranhKhach', label: 'Không tranh giành khách hàng' },
  { key: 'chuDong', label: 'Chủ động xử lý công việc, không làm việc máy móc' },
  { key: 'doanKet', label: 'Có tinh thần đoàn kết' },
];
export const RATING_SCALE = [
  { value: 1, label: 'Kém' }, { value: 2, label: 'Chưa tốt' }, { value: 3, label: 'Trung bình' },
  { value: 4, label: 'Tốt' }, { value: 5, label: 'Rất tốt' },
];
// who rates and is rated: display name -> the account, matched by the account name without accents or spaces
// ("my võ" -> myvo)
export const RATING_STAFF = ['chi', 'hoa', 'hoanh', 'kiều', 'linh', 'luyến', 'my', 'my võ', 'phượng', 'quyên', 'quỳnh', 'thư', 'trang', 'tuyết', 'yến'];
export const nameKey = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/\s+/g, '');
const MONTH = /^\d{4}-\d{2}$/;
const round2 = (n) => Math.round(n * 100) / 100;
const scoresInput = z.object(Object.fromEntries(RATING_CATEGORIES.map(({ key: k }) => [k, z.number().int().min(1).max(5)])));

// Thưởng theo đánh giá: the pool is a share (percent, default 10%) of the month's thưởng bán hàng — every staff member's
// sales bonus of that month, up to today for the current month — and it is paid per point: a person's points are the
// sum of their 5 category scores (5 to 25), X = pool / everyone's points, bonus = points × X, rounded down to 1.000đ.
// Someone nobody rated counts with the team's average points. The percent is saved per month (`ratingBonus:YYYY-MM`).
const bonusInput = z.object({ month: z.string().regex(MONTH), percent: z.number().min(0).max(100) });
// 10% = the third of the 30% quỹ chung that Tính lương pays by points (see payroll routes)
export const DEFAULT_BONUS_PERCENT = 10;
const pointsOf = (s) => s.points ?? null;
export function splitBonus(staff, pool) {
  const pts = staff.map(pointsOf);
  const scored = pts.filter((p) => p != null);
  const teamPoints = scored.length ? scored.reduce((t, p) => t + p, 0) / scored.length : 15;
  const used = pts.map((p) => p ?? teamPoints);
  const sum = used.reduce((t, v) => t + v, 0);
  const perPoint = pool && sum ? pool / sum : 0;
  const rows = staff.map((s, i) => ({
    id: s.id, name: s.name, points: pts[i], usedPoints: round2(used[i]), estimated: pts[i] == null,
    total: Math.floor((used[i] * perPoint) / 1000) * 1000,
  })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'vi'));
  return { rows, perPoint: Math.round(perPoint), paid: rows.reduce((t, r) => t + r.total, 0), teamPoints: round2(teamPoints), totalPoints: round2(sum) };
}

// Ca làm: the admin puts each listed staff member in ca 1 or ca 2 (settings `ratingShifts:YYYY-MM`; a month without its
// own list uses the latest earlier month's). A person's score per category is then the average of what ca 1 gave them
// and what ca 2 gave them, (TB ca 1 + TB ca 2) / 2, so neither shift weighs more for having more people; if only one
// shift has rated them, that shift's average. Ratings from someone in neither shift do not count. Without any shift
// list, the plain average of everyone's ratings.
const shiftsInput = z.object({ month: z.string().regex(MONTH), shift1: z.array(z.string()).max(50), shift2: z.array(z.string()).max(50) });
const avgOf = (got) => Object.fromEntries(RATING_CATEGORIES.map(({ key: k }) => [k, got.length ? got.reduce((t, x) => t + x.scores[k], 0) / got.length : null]));
const totalOf = (avg) => (avg[RATING_CATEGORIES[0].key] == null ? null : round2(RATING_CATEGORIES.reduce((t, { key: k }) => t + avg[k], 0)));
const overallOf = (avg) => (avg[RATING_CATEGORIES[0].key] == null ? null : round2(RATING_CATEGORIES.reduce((t, { key: k }) => t + avg[k], 0) / RATING_CATEGORIES.length));
export function scoreOf(got, shifts) {
  if (!shifts) {
    const avg = avgOf(got);
    return { raters: got.length, avg: Object.fromEntries(Object.entries(avg).map(([k, v]) => [k, v == null ? null : round2(v)])), overall: overallOf(avg), points: totalOf(avg), byShift: null };
  }
  const parts = [1, 2].map((n) => got.filter((x) => shifts.shiftOf.get(x.raterId) === n));
  const avgs = parts.map(avgOf);
  const used = avgs.filter((_, i) => parts[i].length);
  const avg = Object.fromEntries(RATING_CATEGORIES.map(({ key: k }) => [k, used.length ? round2(used.reduce((t, a) => t + a[k], 0) / used.length) : null]));
  return {
    raters: parts[0].length + parts[1].length, avg, overall: overallOf(avg), points: totalOf(avg),
    byShift: parts.map((p, i) => ({ raters: p.length, overall: overallOf(avgs[i]), points: totalOf(avgs[i]) })),
    ignored: got.length - parts[0].length - parts[1].length,
  };
}

// The month's lists, scores and bonus, shared by the routes below and by Tính lương (thưởng bình chọn).
export function ratingService({ users, ratings, settings, sales }) {

  // the listed staff with their accounts: [{ id, name }] in the listed order, names capitalised ("My Võ")
  const staffList = async () => {
    const all = await users.find({ active: true });
    const byKey = new Map(all.filter((u) => u.role !== 'admin').map((u) => [nameKey(u.name), u]));
    return RATING_STAFF.map((name) => ({ name, user: byKey.get(nameKey(name)) }))
      .filter((x) => x.user)
      .map(({ name, user }) => ({ id: user.id, name: name.replace(/(^|\s)\S/g, (c) => c.toUpperCase()) }));
  };
  const thisMonth = () => nowParts().date.slice(0, 7);
  const pub = (x) => x && { scores: x.scores, note: x.note || '', updatedAt: x.updatedAt };
  // the shift lists that apply to a month (its own, else the latest earlier month's), limited to the listed staff;
  // null if none has been saved yet
  const shiftsFor = async (month, ids) => {
    const all = (await settings.find({})).filter((x) => /^ratingShifts:\d{4}-\d{2}$/.test(x.key || '') && x.key.slice(13) <= month);
    const cfg = all.sort((a, b) => b.key.localeCompare(a.key))[0];
    if (!cfg) return null;
    const shift1 = (cfg.shift1 || []).filter((id) => ids.has(id));
    const shift2 = (cfg.shift2 || []).filter((id) => ids.has(id) && !shift1.includes(id));
    const shiftOf = new Map([...shift1.map((id) => [id, 1]), ...shift2.map((id) => [id, 2])]);
    return { shift1, shift2, shiftOf, fromMonth: cfg.key.slice(13), updatedAt: cfg.updatedAt || null };
  };
  // the month's thưởng bán hàng from the 1st to `upTo`: each listed staff member's sales bonus at the current rates,
  // added up (accounts outside the list, e.g. a test account, do not count)
  const salesBonusOf = async (month, upTo) => {
    const [list, [rateDoc]] = await Promise.all([sales.find({ date: { $gte: `${month}-01`, $lte: upTo } }), settings.find({ key: 'salesBonus' })]);
    const rates = Object.fromEntries(KINDS.map(({ key: k }) => [k, Number.isInteger(rateDoc?.[k]) ? rateDoc[k] : DEFAULT_BONUS[k]]));
    const ids = new Set((await staffList()).map((c) => c.id));
    const byUser = new Map();
    for (const x of list.filter((y) => ids.has(y.userId))) byUser.set(x.userId, [...(byUser.get(x.userId) || []), x]);
    const kindsOf = (l) => Object.fromEntries(KINDS.map(({ key: k }) => [k, round3(l.reduce((t, x) => t + (x[k]?.qty || 0), 0))]));
    return [...byUser.values()].reduce((t, l) => t + bonusOf(kindsOf(l), rates), 0);
  };

  const stampNow = () => { const at = nowParts(); return `${at.date} ${at.time}`; };
  const setting = async (k) => (await settings.find({ key: k }))[0] || null;
  const upsertSetting = async (k, patch) => {
    const cur = await setting(k);
    if (cur) await settings.update(cur.id, patch);
    else await settings.insert({ key: k, ...patch });
  };
  // a month the admin has chốt (closed): { lockedAt, lockedBy, snapshot } or null
  const lockOf = async (month) => {
    const d = await setting(`ratingLock:${month}`);
    return d?.locked ? d : null;
  };
  const sameRating = (a, b) => !!a && !!b && a.note === b.note && RATING_CATEGORIES.every(({ key: k }) => a.scores[k] === b.scores[k]);
  const monthOf = (q) => (MONTH.test(q || '') && q <= thisMonth() ? q : thisMonth());
  const closed = (res) => res.status(409).json({ error: 'Tháng này đã chốt, không sửa được nữa' });
  // whether staff may change their ratings and nộp again after nộp (default yes)
  const allowEditOf = async () => (await setting('ratingPolicy'))?.allowEdit !== false;
  const submittedOf = (month, userId) => setting(`ratingSubmit:${month}:${userId}`);
  const once = (res) => res.status(409).json({ error: 'Bạn đã nộp bầu chọn tháng này, không sửa lại được' });

  // the admin's view of a month, from what was nộp: per listed staff member (best first) the scores, per-shift
  // averages and notes (newest first, without who wrote them), who has nộp (and changed since), and the bonus
  const adminView = async (month) => {
    const list = await staffList();
    const ids = new Set(list.map((c) => c.id));
    const raw = (await ratings.find({ month })).filter((x) => ids.has(x.raterId) && ids.has(x.targetId));
    const all = raw.filter((x) => x.submitted).map((x) => ({ raterId: x.raterId, targetId: x.targetId, scores: x.submitted.scores, note: x.submitted.note, updatedAt: x.submitted.at }));
    const subs = new Map((await settings.find({})).filter((x) => (x.key || '').startsWith(`ratingSubmit:${month}:`)).map((x) => [x.key.slice(21), x]));
    const shifts = await shiftsFor(month, ids);
    const staff = list.map((c) => ({
      id: c.id, name: c.name, ...scoreOf(all.filter((x) => x.targetId === c.id), shifts),
      notes: all.filter((x) => x.targetId === c.id && x.note).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((x) => ({ text: x.note, at: x.updatedAt })),
      rated: raw.filter((x) => x.raterId === c.id).length,
      submittedAt: subs.get(c.id)?.submittedAt || null,
      changed: raw.some((x) => x.raterId === c.id && !sameRating(x, x.submitted)),
      shift: shifts?.shiftOf.get(c.id) || null,
    })).sort((a, b) => (b.overall ?? -1) - (a.overall ?? -1) || a.name.localeCompare(b.name, 'vi'));
    const cfg = await setting(`ratingBonus:${month}`);
    const percent = typeof cfg?.percent === 'number' ? cfg.percent : DEFAULT_BONUS_PERCENT;
    const today = nowParts().date;
    const upTo = month === today.slice(0, 7) ? today : `${month}-31`;
    const salesBonus = await salesBonusOf(month, upTo);
    const pool = Math.floor((salesBonus * percent) / 100);
    return {
      month, categories: RATING_CATEGORIES, scale: RATING_SCALE, staff, colleagues: list.length - 1, ratings: all.length,
      shifts: shifts && { shift1: shifts.shift1, shift2: shifts.shift2, fromMonth: shifts.fromMonth, updatedAt: shifts.updatedAt },
      bonus: {
        salesBonus, percent, pool, upTo: month === today.slice(0, 7) ? today : null, updatedAt: cfg?.updatedAt || null,
        ...splitBonus(staff, pool),
      },
    };
  };

  return { staffList, thisMonth, pub, shiftsFor, salesBonusOf, stampNow, setting, upsertSetting, lockOf, sameRating, monthOf, closed,
    allowEditOf, submittedOf, once, adminView };
}

export default function ratingRoutes(deps) {
  const { ratings } = deps;
  const r = Router();
  const {
    staffList, thisMonth, pub, stampNow, upsertSetting, lockOf, sameRating, monthOf, closed, allowEditOf, submittedOf, once, adminView,
  } = ratingService(deps);

  // GET /api/ratings/mine?month=YYYY-MM (default this month, no later) — the month's categories and scale, every
  // colleague with one's own rating of them (the draft, and whether it differs from what was nộp), and whether the
  // month has been nộp and is chốt
  r.get('/ratings/mine', requireAuth, async (req, res) => {
    const month = monthOf(req.query.month);
    const [list, mine, sub, lock, allowEdit] = await Promise.all([
      staffList(), ratings.find({ month, raterId: req.user.id }), submittedOf(month, req.user.id), lockOf(month), allowEditOf(),
    ]);
    const of = new Map(mine.map((x) => [x.targetId, x]));
    const frozen = !!sub && !allowEdit;
    // once nộp with only one nộp allowed, the scores given are not sent back (only that the colleague was rated)
    const colleagues = list.filter((c) => c.id !== req.user.id).map((c) => {
      const x = of.get(c.id);
      if (frozen) return { ...c, rating: null, rated: !!x, changed: false };
      return { ...c, rating: pub(x) || null, rated: !!x, changed: !!x && !sameRating(x, x.submitted) };
    });
    res.json({
      month, thisMonth: thisMonth(), categories: RATING_CATEGORIES, scale: RATING_SCALE, canRate: list.some((c) => c.id === req.user.id),
      colleagues, submittedAt: sub?.submittedAt || null, locked: !!lock, allowEdit, frozen,
    });
  });

  // PUT /api/ratings/mine/:targetId { month?, scores: { [category]: 1..5 } (all), note? } — save (as a draft) one's
  // rating of a colleague for a month up to this one, unless that month is chốt. It counts once the month is nộp.
  r.put('/ratings/mine/:targetId', requireAuth, async (req, res) => {
    const list = await staffList();
    const ids = new Set(list.map((c) => c.id));
    if (!ids.has(req.user.id)) return res.status(403).json({ error: 'Tài khoản của bạn không có trong danh sách bầu chọn' });
    const targetId = req.params.targetId;
    if (targetId === req.user.id) return res.status(400).json({ error: 'Không tự bầu chọn cho mình' });
    if (!ids.has(targetId)) return res.status(400).json({ error: 'Người được bầu chọn không có trong danh sách' });
    const b = z.object({ month: z.string().regex(MONTH).optional(), scores: scoresInput, note: z.string().trim().max(500).default('') }).safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Cần chấm đủ 5 mục, mỗi mục từ 1 đến 5 điểm' });
    const month = b.data.month || thisMonth();
    if (month > thisMonth()) return res.status(400).json({ error: 'Chưa đến tháng này' });
    if (await lockOf(month)) return closed(res);
    if (!(await allowEditOf()) && (await submittedOf(month, req.user.id))) return once(res);
    const stamp = stampNow();
    const [old] = await ratings.find({ month, raterId: req.user.id, targetId });
    if (old) await ratings.update(old.id, { scores: b.data.scores, note: b.data.note, updatedAt: stamp });
    else {
      await ratings.insert({ raterId: req.user.id, raterName: req.user.name, targetId, month,
        scores: b.data.scores, note: b.data.note, createdAt: stamp, updatedAt: stamp });
    }
    const [saved] = await ratings.find({ month, raterId: req.user.id, targetId });
    res.json({ targetId, rating: pub(saved), changed: !sameRating(saved, saved.submitted) });
  });

  // POST /api/ratings/mine/submit { month } — nộp: once every colleague is rated, the month's drafts become what counts
  // (each rating keeps a copy: submitted { scores, note, at }). Can be done again after changes, until chốt.
  r.post('/ratings/mine/submit', requireAuth, async (req, res) => {
    const list = await staffList();
    if (!list.some((c) => c.id === req.user.id)) return res.status(403).json({ error: 'Tài khoản của bạn không có trong danh sách bầu chọn' });
    const month = MONTH.test(req.body?.month || '') ? req.body.month : thisMonth();
    if (month > thisMonth()) return res.status(400).json({ error: 'Chưa đến tháng này' });
    if (await lockOf(month)) return closed(res);
    if (!(await allowEditOf()) && (await submittedOf(month, req.user.id))) return once(res);
    const mine = await ratings.find({ month, raterId: req.user.id });
    const of = new Map(mine.map((x) => [x.targetId, x]));
    const missing = list.filter((c) => c.id !== req.user.id && !of.has(c.id));
    if (missing.length) return res.status(400).json({ error: `Còn ${missing.length} đồng nghiệp chưa bầu chọn: ${missing.map((c) => c.name).join(', ')}` });
    const stamp = stampNow();
    for (const x of mine) await ratings.update(x.id, { submitted: { scores: x.scores, note: x.note || '', at: stamp } });
    await upsertSetting(`ratingSubmit:${month}:${req.user.id}`, { submittedAt: stamp, count: mine.length });
    res.json({ ok: true, submittedAt: stamp });
  });

  // GET /api/admin/ratings?month=YYYY-MM (default this month) — admin only: the month's results; a chốt month shows
  // what was saved when it was chốt
  r.get('/admin/ratings', [requireAuth, requireRole('admin')], async (req, res) => {
    const month = MONTH.test(req.query.month || '') ? req.query.month : thisMonth();
    const lock = await lockOf(month);
    const allowEdit = await allowEditOf();
    if (lock?.snapshot) return res.json({ ...lock.snapshot, allowEdit, lock: { at: lock.lockedAt, by: lock.lockedBy } });
    res.json({ ...(await adminView(month)), allowEdit, lock: null });
  });

  // PUT /api/admin/ratings/policy { allowEdit } — admin only: whether staff may change their ratings and nộp again
  // after nộp (true), or nộp each month only once (false). Applies to every month not yet chốt.
  r.put('/admin/ratings/policy', [requireAuth, requireRole('admin')], async (req, res) => {
    const b = z.object({ allowEdit: z.boolean() }).safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Yêu cầu không hợp lệ' });
    await upsertSetting('ratingPolicy', { allowEdit: b.data.allowEdit, updatedAt: stampNow(), updatedBy: req.user.name });
    res.json({ ok: true, allowEdit: b.data.allowEdit });
  });

  // PUT /api/admin/ratings/lock { month, locked } — admin only: chốt a month (saves its results as they are now; staff
  // can no longer change or nộp it) or open it again
  r.put('/admin/ratings/lock', [requireAuth, requireRole('admin')], async (req, res) => {
    const b = z.object({ month: z.string().regex(MONTH), locked: z.boolean() }).safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Yêu cầu không hợp lệ' });
    const k = `ratingLock:${b.data.month}`;
    if (b.data.locked) await upsertSetting(k, { locked: true, lockedAt: stampNow(), lockedBy: req.user.name, snapshot: await adminView(b.data.month) });
    else await upsertSetting(k, { locked: false, snapshot: null, openedAt: stampNow(), openedBy: req.user.name });
    res.json({ ok: true });
  });

  // PUT /api/admin/ratings/bonus { month, percent } — admin only: the share of the month's thưởng bán hàng paid out
  r.put('/admin/ratings/bonus', [requireAuth, requireRole('admin')], async (req, res) => {
    const b = bonusInput.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Tỷ lệ trích thưởng không hợp lệ' });
    if (await lockOf(b.data.month)) return closed(res);
    await upsertSetting(`ratingBonus:${b.data.month}`, { percent: b.data.percent, updatedAt: stampNow(), updatedBy: req.user.name });
    res.json({ ok: true });
  });

  // PUT /api/admin/ratings/shifts { month, shift1: [userId], shift2: [userId] } — admin only: who works in which
  // shift, from this month on (until a later month gets its own lists)
  r.put('/admin/ratings/shifts', [requireAuth, requireRole('admin')], async (req, res) => {
    const b = shiftsInput.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Danh sách ca không hợp lệ' });
    if (await lockOf(b.data.month)) return closed(res);
    const ids = new Set((await staffList()).map((c) => c.id));
    const { month, shift1, shift2 } = b.data;
    if ([...shift1, ...shift2].some((id) => !ids.has(id))) return res.status(400).json({ error: 'Có người không thuộc danh sách bầu chọn' });
    if (shift1.some((id) => shift2.includes(id)) || new Set(shift1).size !== shift1.length || new Set(shift2).size !== shift2.length) {
      return res.status(400).json({ error: 'Mỗi người chỉ thuộc một ca' });
    }
    await upsertSetting(`ratingShifts:${month}`, { shift1, shift2, updatedAt: stampNow(), updatedBy: req.user.name });
    res.json({ ok: true });
  });

  return r;
}
