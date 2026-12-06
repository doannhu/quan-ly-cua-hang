import { Router } from 'express';
import { z } from 'zod';
import { adminOrAiKey, requireAuth } from '../middleware/auth.js';
import { nowParts } from './reports.js';

// Báo cáo bán hàng: each staff member enters, per shift of the day, how many items they sold at each small counter
// (quầy nhỏ). One document per staff member, day and shift: { userId, userName, date, time, shift, storeId, storeName,
// items: [{ bigCounterId, bigCounterName, smallCounterId, smallCounterName, quantity }], total, editCount }.
// Staff pick the day from a calendar (today or an earlier day, never a later one). Saving the same day and shift
// again replaces it (the first time is kept).
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const saleInput = z.object({
  date: z.string().regex(DATE).optional(), // default today
  storeId: z.string(),
  shift: z.union([z.literal(1), z.literal(2)]),
  items: z.array(z.object({
    bigCounterId: z.string(),
    smallCounterId: z.string(),
    quantity: z.number().int().min(0).max(1_000_000),
  })).min(1).max(50),
});
const byShift = (a, b) => a.shift - b.shift;
const monthStart = (date) => `${date.slice(0, 7)}-01`;
const monthEnd = (date) => {
  const [y, m] = date.split('-').map(Number);
  return `${date.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

export default function salesRoutes({ sales, stores, counters, users }) {
  const r = Router();

  // GET /api/sales/mine?date=YYYY-MM-DD (default today): the staff member's sales of that day, and their month of that
  // day so far (from the 1st to today, or to the end of that month for an earlier month) in total and per counter.
  r.get('/sales/mine', requireAuth, async (req, res) => {
    const { date: today } = nowParts();
    const date = DATE.test(req.query.date || '') && req.query.date <= today ? req.query.date : today;
    const to = monthEnd(date) < today ? monthEnd(date) : today;
    const month = await sales.find({ userId: req.user.id, date: { $gte: monthStart(date), $lte: to } });
    const perCounter = new Map();
    for (const s of month) {
      for (const it of s.items) {
        const c = perCounter.get(it.smallCounterId) || { smallCounterId: it.smallCounterId, name: `${it.bigCounterName} › ${it.smallCounterName}`, total: 0 };
        c.total += it.quantity;
        perCounter.set(it.smallCounterId, c);
      }
    }
    res.json({
      today, date, from: monthStart(date), to,
      entries: month.filter((s) => s.date === date).sort(byShift),
      monthTotal: month.reduce((t, s) => t + s.total, 0),
      monthDays: new Set(month.filter((s) => s.total > 0).map((s) => s.date)).size,
      monthByCounter: [...perCounter.values()].filter((c) => c.total > 0).sort((a, b) => b.total - a.total),
    });
  });

  // Save (or replace) the signed-in user's sales of one shift of a day (default today; a later day is refused).
  r.put('/sales', requireAuth, async (req, res) => {
    const b = saleInput.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Dữ liệu bán hàng không hợp lệ' });
    const d = b.data;
    const ids = d.items.map((x) => x.smallCounterId);
    if (new Set(ids).size !== ids.length) return res.status(400).json({ error: 'Mỗi quầy nhỏ chỉ được chọn một lần' });
    const store = await stores.get(d.storeId);
    if (!store) return res.status(400).json({ error: 'Cửa hàng không hợp lệ' });
    const items = [];
    for (const it of d.items) {
      const [big, small] = await Promise.all([counters.get(it.bigCounterId), counters.get(it.smallCounterId)]);
      if (!big || !small || big.storeId !== store.id || big.parentId || small.parentId !== big.id) {
        return res.status(400).json({ error: 'Quầy lớn / quầy nhỏ không hợp lệ' });
      }
      items.push({ bigCounterId: big.id, bigCounterName: big.name, smallCounterId: small.id, smallCounterName: small.name, quantity: it.quantity });
    }
    const at = nowParts();
    const date = d.date || at.date;
    if (date > at.date) return res.status(400).json({ error: 'Không nhập được số bán cho ngày sau hôm nay' });
    const doc = {
      userId: req.user.id, userName: req.user.name, date, shift: d.shift,
      storeId: store.id, storeName: store.name, items, total: items.reduce((t, x) => t + x.quantity, 0),
    };
    const [old] = await sales.find({ userId: req.user.id, date, shift: d.shift });
    if (old) {
      return res.json(await sales.update(old.id, { ...doc, editedAt: new Date().toISOString(), editCount: (old.editCount || 0) + 1 }));
    }
    // time = when it was entered (also for an earlier day)
    res.status(201).json(await sales.insert({ ...doc, time: at.time, ...(date !== at.date && { enteredOn: at.date }), editCount: 0 }));
  });

  // ---- admin / AI agents (read-only) ----
  // GET /api/admin/sales?date=YYYY-MM-DD (default today): per staff member, what they sold that day (per shift and
  // counter) and their total from the 1st of that month to that day. Active staff who sold nothing are listed with 0.
  r.get('/admin/sales', adminOrAiKey, async (req, res) => {
    const date = DATE.test(req.query.date || '') ? req.query.date : nowParts().date;
    const list = await sales.find({ date: { $gte: monthStart(date), $lte: date } });
    const rows = new Map();
    const rowOf = (id, name) => {
      if (!rows.has(id)) rows.set(id, { userId: id, userName: name, day: 0, month: 0, monthDays: new Set(), entries: [] });
      return rows.get(id);
    };
    for (const u of await users.find({ active: true })) if (u.role !== 'admin') rowOf(u.id, u.name);
    for (const s of list) {
      const row = rowOf(s.userId, s.userName);
      row.month += s.total;
      if (s.total > 0) row.monthDays.add(s.date);
      if (s.date === date) {
        row.day += s.total;
        row.entries.push({ id: s.id, shift: s.shift, time: s.time, enteredOn: s.enteredOn || null, storeName: s.storeName, total: s.total, editCount: s.editCount || 0, items: s.items });
      }
    }
    const out = [...rows.values()]
      .map(({ monthDays, ...x }) => ({ ...x, monthDays: monthDays.size, entries: x.entries.sort(byShift) }))
      .sort((a, b) => b.day - a.day || b.month - a.month || a.userName.localeCompare(b.userName, 'vi'));
    res.json({
      date, from: monthStart(date), rows: out,
      dayTotal: out.reduce((t, x) => t + x.day, 0), monthTotal: out.reduce((t, x) => t + x.month, 0),
    });
  });

  return r;
}
