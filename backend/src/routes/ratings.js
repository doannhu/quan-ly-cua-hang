import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { nowParts } from './reports.js';
import { KINDS, DEFAULT_BONUS, bonusOf, round3 } from './sales.js';

// Đánh giá đồng nghiệp: each month every listed staff member rates each colleague (never themselves) from 1 to 5 on
// every category, with an optional note about that colleague. One document per rater, colleague and month:
// { raterId, raterName, targetId, month: 'YYYY-MM', scores: { [category]: 1..5 }, note, createdAt, updatedAt }.
// A rating can be changed until the month ends; earlier months are closed. Staff only see their own ratings; the admin
// sees averages, how many rated each person, the notes (without who wrote them) and who has rated how many colleagues.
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
const key = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/\s+/g, '');
const MONTH = /^\d{4}-\d{2}$/;
const round2 = (n) => Math.round(n * 100) / 100;
const scoresInput = z.object(Object.fromEntries(RATING_CATEGORIES.map(({ key: k }) => [k, z.number().int().min(1).max(5)])));

// Thưởng theo đánh giá: the pool is a share (percent, default 20%) of the month's thưởng bán hàng — every staff member's
// sales bonus of that month, up to today for the current month — and it is paid per point: a person's points are the
// sum of their 5 category scores (5 to 25), X = pool / everyone's points, bonus = points × X, rounded down to 1.000đ.
// Someone nobody rated counts with the team's average points. The percent is saved per month (`ratingBonus:YYYY-MM`).
const bonusInput = z.object({ month: z.string().regex(MONTH), percent: z.number().min(0).max(100) });
export const DEFAULT_BONUS_PERCENT = 20;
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

export default function ratingRoutes({ users, ratings, settings, sales }) {
  const r = Router();

  // the listed staff with their accounts: [{ id, name }] in the listed order, names capitalised ("My Võ")
  const staffList = async () => {
    const all = await users.find({ active: true });
    const byKey = new Map(all.filter((u) => u.role !== 'admin').map((u) => [key(u.name), u]));
    return RATING_STAFF.map((name) => ({ name, user: byKey.get(key(name)) }))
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
  // the month's thưởng bán hàng from the 1st to `upTo`: each staff member's sales bonus at the current rates, added
  // up — the same total as the admin's sales dashboard
  const salesBonusOf = async (month, upTo) => {
    const [list, [rateDoc]] = await Promise.all([sales.find({ date: { $gte: `${month}-01`, $lte: upTo } }), settings.find({ key: 'salesBonus' })]);
    const rates = Object.fromEntries(KINDS.map(({ key: k }) => [k, Number.isInteger(rateDoc?.[k]) ? rateDoc[k] : DEFAULT_BONUS[k]]));
    const byUser = new Map();
    for (const x of list) byUser.set(x.userId, [...(byUser.get(x.userId) || []), x]);
    const kindsOf = (l) => Object.fromEntries(KINDS.map(({ key: k }) => [k, round3(l.reduce((t, x) => t + (x[k]?.qty || 0), 0))]));
    return [...byUser.values()].reduce((t, l) => t + bonusOf(kindsOf(l), rates), 0);
  };

  // GET /api/ratings/mine — this month's categories and scale, and every colleague with one's own rating of them
  r.get('/ratings/mine', requireAuth, async (req, res) => {
    const month = thisMonth();
    const list = await staffList();
    const mine = await ratings.find({ month, raterId: req.user.id });
    const of = new Map(mine.map((x) => [x.targetId, x]));
    res.json({
      month, categories: RATING_CATEGORIES, scale: RATING_SCALE, canRate: list.some((c) => c.id === req.user.id),
      colleagues: list.filter((c) => c.id !== req.user.id).map((c) => ({ ...c, rating: pub(of.get(c.id)) || null })),
    });
  });

  // PUT /api/ratings/mine/:targetId { scores: { [category]: 1..5 } (all), note? } — rate a colleague this month, or
  // change that rating
  r.put('/ratings/mine/:targetId', requireAuth, async (req, res) => {
    const list = await staffList();
    const ids = new Set(list.map((c) => c.id));
    if (!ids.has(req.user.id)) return res.status(403).json({ error: 'Tài khoản của bạn không có trong danh sách đánh giá' });
    const targetId = req.params.targetId;
    if (targetId === req.user.id) return res.status(400).json({ error: 'Không tự đánh giá cho mình' });
    if (!ids.has(targetId)) return res.status(400).json({ error: 'Người được đánh giá không có trong danh sách' });
    const b = z.object({ scores: scoresInput, note: z.string().trim().max(500).default('') }).safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Cần chấm đủ 5 mục, mỗi mục từ 1 đến 5 điểm' });
    const at = nowParts();
    const stamp = `${at.date} ${at.time}`;
    const month = at.date.slice(0, 7);
    const [old] = await ratings.find({ month, raterId: req.user.id, targetId });
    if (old) await ratings.update(old.id, { scores: b.data.scores, note: b.data.note, updatedAt: stamp });
    else {
      await ratings.insert({ raterId: req.user.id, raterName: req.user.name, targetId, month,
        scores: b.data.scores, note: b.data.note, createdAt: stamp, updatedAt: stamp });
    }
    const [saved] = await ratings.find({ month, raterId: req.user.id, targetId });
    res.json({ targetId, rating: pub(saved) });
  });

  // GET /api/admin/ratings?month=YYYY-MM (default this month) — admin only: per listed staff member (best average
  // first) how many colleagues rated them, the average per category and overall, and the notes about them (newest
  // first, without who wrote them); per staff member how many colleagues they have rated.
  r.get('/admin/ratings', [requireAuth, requireRole('admin')], async (req, res) => {
    const month = MONTH.test(req.query.month || '') ? req.query.month : thisMonth();
    const list = await staffList();
    const ids = new Set(list.map((c) => c.id));
    const all = (await ratings.find({ month })).filter((x) => ids.has(x.raterId) && ids.has(x.targetId));
    const shifts = await shiftsFor(month, ids);
    const staff = list.map((c) => ({
      id: c.id, name: c.name, ...scoreOf(all.filter((x) => x.targetId === c.id), shifts),
      notes: all.filter((x) => x.targetId === c.id && x.note).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((x) => ({ text: x.note, at: x.updatedAt })),
      rated: all.filter((x) => x.raterId === c.id).length,
      shift: shifts?.shiftOf.get(c.id) || null,
    })).sort((a, b) => (b.overall ?? -1) - (a.overall ?? -1) || a.name.localeCompare(b.name, 'vi'));
    const [cfg] = await settings.find({ key: `ratingBonus:${month}` });
    const percent = typeof cfg?.percent === 'number' ? cfg.percent : DEFAULT_BONUS_PERCENT;
    const today = nowParts().date;
    const upTo = month === today.slice(0, 7) ? today : `${month}-31`;
    const salesBonus = await salesBonusOf(month, upTo);
    const pool = Math.floor((salesBonus * percent) / 100);
    res.json({
      month, categories: RATING_CATEGORIES, scale: RATING_SCALE, staff, colleagues: list.length - 1, ratings: all.length,
      shifts: shifts && { shift1: shifts.shift1, shift2: shifts.shift2, fromMonth: shifts.fromMonth, updatedAt: shifts.updatedAt },
      bonus: {
        salesBonus, percent, pool, upTo: month === today.slice(0, 7) ? today : null, updatedAt: cfg?.updatedAt || null,
        ...splitBonus(staff, pool),
      },
    });
  });

  // PUT /api/admin/ratings/bonus { month, percent } — admin only: the share of the month's thưởng bán hàng paid out
  r.put('/admin/ratings/bonus', [requireAuth, requireRole('admin')], async (req, res) => {
    const b = bonusInput.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Tỷ lệ trích thưởng không hợp lệ' });
    const k = `ratingBonus:${b.data.month}`;
    const at = nowParts();
    const patch = { percent: b.data.percent, updatedAt: `${at.date} ${at.time}`, updatedBy: req.user.name };
    const [cur] = await settings.find({ key: k });
    if (cur) await settings.update(cur.id, patch);
    else await settings.insert({ key: k, ...patch });
    res.json({ ok: true });
  });

  // PUT /api/admin/ratings/shifts { month, shift1: [userId], shift2: [userId] } — admin only: who works in which
  // shift, from this month on (until a later month gets its own lists)
  r.put('/admin/ratings/shifts', [requireAuth, requireRole('admin')], async (req, res) => {
    const b = shiftsInput.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Danh sách ca không hợp lệ' });
    const ids = new Set((await staffList()).map((c) => c.id));
    const { month, shift1, shift2 } = b.data;
    if ([...shift1, ...shift2].some((id) => !ids.has(id))) return res.status(400).json({ error: 'Có người không thuộc danh sách đánh giá' });
    if (shift1.some((id) => shift2.includes(id)) || new Set(shift1).size !== shift1.length || new Set(shift2).size !== shift2.length) {
      return res.status(400).json({ error: 'Mỗi người chỉ thuộc một ca' });
    }
    const k = `ratingShifts:${month}`;
    const at = nowParts();
    const patch = { shift1, shift2, updatedAt: `${at.date} ${at.time}`, updatedBy: req.user.name };
    const [cur] = await settings.find({ key: k });
    if (cur) await settings.update(cur.id, patch);
    else await settings.insert({ key: k, ...patch });
    res.json({ ok: true });
  });

  return r;
}
