import { Router } from 'express';
import { z } from 'zod';
import { adminOrAiKey, requireAuth, requireRole } from '../middleware/auth.js';
import { isSilver } from '../pmv.js';
import { nowParts } from './reports.js';

// Báo cáo bán hàng: each staff member enters, per day and shift, how many items they sold of two kinds, with the
// contract numbers (số hóa đơn) of those sales:
//   nhanTron = Nhẫn tròn 9999; nuTrang = nữ trang, every other kind of gold.
// One document per staff member, day and shift: { userId, userName, date, time, shift, storeId, storeName,
//   nuTrang: { qty, contracts: [..] }, nhanTron: { qty, contracts: [..] }, total, editCount }.
// Staff pick the day from a calendar (today or an earlier day, never a later one) and send one report per day, for
// Ca 1 or Ca 2, once: a second one that day is refused and a sent report cannot be changed. Days with two reports from
// before this rule are found by GET /admin/sales/duplicates.
// nữ trang is counted in items (món), nhẫn tròn 9999 by weight in chỉ; the two are never added together for a check.
export const KINDS = [
  { key: 'nuTrang', label: 'Nữ trang', unit: 'món' },
  { key: 'nhanTron', label: 'Nhẫn tròn 9999', unit: 'chỉ' },
];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// quantities are rounded to 3 decimals (nhẫn tròn 9999 may be a decimal, e.g. 5.2; nữ trang is a whole number)
export const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const contractList = z.array(z.string().trim().max(40)).max(500).default([]);
const kindInput = z.object({ qty: z.number().int().min(0).max(100_000), contracts: contractList });
const decimalKindInput = z.object({ qty: z.number().min(0).max(100_000).transform(round3), contracts: contractList });
const saleInput = z.object({
  date: z.string().regex(DATE).optional(), // default today
  storeId: z.string(),
  shift: z.union([z.literal(1), z.literal(2)]),
  nuTrang: kindInput,
  nhanTron: decimalKindInput,
});
const byShift = (a, b) => a.shift - b.shift;
const monthStart = (date) => `${date.slice(0, 7)}-01`;
const monthEnd = (date) => {
  const [y, m] = date.split('-').map(Number);
  return `${date.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
const qtyOf = (s, k) => s[k]?.qty || 0;
const sumKinds = (list) => Object.fromEntries(KINDS.map(({ key }) => [key, round3(list.reduce((t, s) => t + qtyOf(s, key), 0))]));
const sumTotal = (list, f = (x) => x.total) => round3(list.reduce((t, x) => t + (f(x) || 0), 0));
// items sold per day, per kind: [{ date, nuTrang, nhanTron }] for the days in `list`, oldest first (line charts)
const dailyOf = (list) => {
  const byDate = new Map();
  for (const s of list) byDate.set(s.date, [...(byDate.get(s.date) || []), s]);
  return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([d, l]) => ({ date: d, ...sumKinds(l) }));
};

// PMV product of the BC008 file -> kind: «Nhẫn Tròn 9999» is nhanTron, every other gold product nuTrang
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
export const kindOfProduct = (name) => (/nhan\s*tron/.test(norm(name)) ? 'nhanTron' : 'nuTrang');

// Thưởng bán hàng: đồng per món of nữ trang and per chỉ of nhẫn tròn 9999, set by the admin (settings doc key 'salesBonus'). The current
// rates apply to every day, so a change also changes the bonus of days already entered.
export const DEFAULT_BONUS = { nuTrang: 10_000, nhanTron: 3_000 };
const bonusInput = z.object({
  nuTrang: z.number().int().min(0).max(100_000_000),
  nhanTron: z.number().int().min(0).max(100_000_000),
});
export const bonusOf = (byKind, rates) => Math.round(KINDS.reduce((t, { key }) => t + (byKind[key] || 0) * (rates[key] || 0), 0));

export default function salesRoutes({ sales, stores, counters, users, snapshots, settings }) {
  const r = Router();
  const bonusDoc = async () => (await settings.find({ key: 'salesBonus' }))[0] || null;
  const bonusRates = async () => {
    const d = await bonusDoc();
    return Object.fromEntries(KINDS.map(({ key }) => [key, Number.isInteger(d?.[key]) ? d[key] : DEFAULT_BONUS[key]]));
  };

  // GET /api/sales/mine?date=YYYY-MM-DD (default today): the staff member's sales of that day, and their month of that
  // day so far (from the 1st to today, or to the end of that month for an earlier month) per kind and in total.
  r.get('/sales/mine', requireAuth, async (req, res) => {
    const { date: today } = nowParts();
    const date = DATE.test(req.query.date || '') && req.query.date <= today ? req.query.date : today;
    const to = monthEnd(date) < today ? monthEnd(date) : today;
    const [all, rates] = await Promise.all([sales.find({ date: { $gte: monthStart(date), $lte: to } }), bonusRates()]);
    const month = all.filter((s) => s.userId === req.user.id);
    const day = month.filter((s) => s.date === date).sort(byShift);
    // top 3 staff of the month so far, ranked by bonus like the admin dashboard; only names and amounts, no money
    const byUser = new Map();
    for (const s of all) byUser.set(s.userId, { name: s.userName, list: [...(byUser.get(s.userId)?.list || []), s] });
    const top = [...byUser]
      .map(([id, { name, list }]) => ({ userId: id, userName: name, ...sumKinds(list) }))
      .map((x) => ({ ...x, score: bonusOf(x, rates) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.userName.localeCompare(b.userName, 'vi'))
      .slice(0, 3)
      .map(({ userId, score, ...x }) => ({ ...x, me: userId === req.user.id }));
    const monthByKind = sumKinds(month);
    res.json({
      today, date, from: monthStart(date), to,
      entries: day,
      monthByKind,
      monthTotal: sumTotal(month),
      daily: dailyOf(month), // per day of that month up to `to`, for the line chart
      top,
      // thưởng bán hàng (đồng): that day, and the month up to `to`
      bonus: { rates, day: bonusOf(sumKinds(day), rates), month: bonusOf(monthByKind, rates) },
    });
  });

  // Send the signed-in user's sales of a day (default today; a later day is refused), once per day.
  r.put('/sales', requireAuth, async (req, res) => {
    const b = saleInput.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Dữ liệu bán hàng không hợp lệ' });
    const d = b.data;
    const store = await stores.get(d.storeId);
    if (!store) return res.status(400).json({ error: 'Cửa hàng không hợp lệ' });
    const at = nowParts();
    const date = d.date || at.date;
    if (date > at.date) return res.status(400).json({ error: 'Không nhập được số bán cho ngày sau hôm nay' });
    // contract numbers: blanks dropped, each once per kind
    const kind = (x) => ({ qty: x.qty, contracts: [...new Set(x.contracts.filter(Boolean))] });
    const doc = {
      userId: req.user.id, userName: req.user.name, date, shift: d.shift, storeId: store.id, storeName: store.name,
      nuTrang: kind(d.nuTrang), nhanTron: kind(d.nhanTron), total: round3(d.nuTrang.qty + d.nhanTron.qty),
    };
    const [old] = await sales.find({ userId: req.user.id, date });
    if (old) {
      return res.status(409).json({ error: `Bạn đã nộp báo cáo bán hàng ngày ${date.split('-').reverse().join('/')} (Ca ${old.shift} lúc ${old.time}). Mỗi ngày chỉ nộp 1 lần.` });
    }
    // time = when it was entered (also for an earlier day)
    res.status(201).json(await sales.insert({ ...doc, time: at.time, ...(date !== at.date && { enteredOn: at.date }), editCount: 0 }));
  });

  // ---- admin / AI agents (read-only) ----
  // GET /api/admin/sales?date=YYYY-MM-DD (default today): per staff member, what they sold that day (per shift, kind and
  // contract numbers) and their total from the 1st of that month to that day, with daily = [{ date, nuTrang, nhanTron }]
  // for each day of the month so far that they reported. Active staff who sold nothing are listed with 0.
  r.get('/admin/sales', adminOrAiKey, async (req, res) => {
    const date = DATE.test(req.query.date || '') ? req.query.date : nowParts().date;
    const [list, rates] = await Promise.all([sales.find({ date: { $gte: monthStart(date), $lte: date } }), bonusRates()]);
    const rows = new Map();
    const rowOf = (id, name) => {
      if (!rows.has(id)) rows.set(id, { userId: id, userName: name, day: 0, month: 0, monthList: [], dayList: [], entries: [] });
      return rows.get(id);
    };
    for (const u of await users.find({ active: true })) if (u.role !== 'admin') rowOf(u.id, u.name);
    for (const s of list) {
      const row = rowOf(s.userId, s.userName);
      row.month += s.total || 0;
      row.monthList.push(s);
      if (s.date === date) {
        row.day += s.total || 0;
        row.dayList.push(s);
        row.entries.push({
          id: s.id, shift: s.shift, time: s.time, enteredOn: s.enteredOn || null, storeName: s.storeName, total: s.total || 0,
          editCount: s.editCount || 0, editedAt: s.editedAt || null, editedBy: s.editedBy || null, original: s.original || null, nuTrang: s.nuTrang || { qty: 0, contracts: [] }, nhanTron: s.nhanTron || { qty: 0, contracts: [] },
        });
      }
    }
    const out = [...rows.values()]
      .map(({ monthList, dayList, ...x }) => {
        const monthByKind = sumKinds(monthList);
        return { ...x, day: round3(x.day), month: round3(x.month), monthByKind, daily: dailyOf(monthList), entries: x.entries.sort(byShift),
          dayBonus: bonusOf(sumKinds(dayList), rates), monthBonus: bonusOf(monthByKind, rates) };
      })
      // by bonus: món and chỉ are different units, the bonus puts them on one scale
      .sort((a, b) => b.dayBonus - a.dayBonus || b.monthBonus - a.monthBonus || a.userName.localeCompare(b.userName, 'vi'));
    res.json({
      date, from: monthStart(date), rows: out,
      dayTotal: sumTotal(out, (x) => x.day), monthTotal: sumTotal(out, (x) => x.month),
      bonusRates: rates,
      dayBonus: out.reduce((t, x) => t + x.dayBonus, 0), monthBonus: out.reduce((t, x) => t + x.monthBonus, 0),
    });
  });

  // GET/PUT /api/admin/sales/bonus — admin only: thưởng bán hàng per item of each kind (đồng)
  r.get('/admin/sales/bonus', [requireAuth, requireRole('admin')], async (req, res) => res.json(await bonusRates()));
  r.put('/admin/sales/bonus', [requireAuth, requireRole('admin')], async (req, res) => {
    const b = bonusInput.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Mức thưởng không hợp lệ' });
    const cur = await bonusDoc();
    const patch = { ...b.data, updatedAt: new Date().toISOString(), updatedBy: req.user.name };
    if (cur) await settings.update(cur.id, patch);
    else await settings.insert({ key: 'salesBonus', ...patch });
    res.json(await bonusRates());
  });

  // GET /api/admin/sales/duplicates?date=YYYY-MM-DD (default today) — admin only: staff who sent more than one sales
  // report on the same day, from the 1st of that month to that day; newest day first.
  r.get('/admin/sales/duplicates', [requireAuth, requireRole('admin')], async (req, res) => {
    const date = DATE.test(req.query.date || '') ? req.query.date : nowParts().date;
    const list = await sales.find({ date: { $gte: monthStart(date), $lte: date } });
    const groups = new Map();
    for (const s of list) {
      const k = `${s.userId}|${s.date}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    }
    const found = [...groups.values()].filter((g) => g.length > 1).map((g) => ({
      userId: g[0].userId, userName: g[0].userName, date: g[0].date, count: g.length,
      total: sumTotal(g),
      entries: g.sort(byShift).map((s) => ({
        id: s.id, shift: s.shift, time: s.time, enteredOn: s.enteredOn || null, storeName: s.storeName, total: s.total || 0,
        nuTrang: s.nuTrang?.qty || 0, nhanTron: s.nhanTron?.qty || 0,
      })),
    })).sort((a, b) => b.date.localeCompare(a.date) || a.userName.localeCompare(b.userName, 'vi'));
    res.json({ from: monthStart(date), to: date, found });
  });

  // PUT /api/admin/sales/:id — admin only: correct a staff member's sales report of a day (quantities and contract
  // numbers per kind). The staff member's own first numbers are kept once in `original`; editCount, editedAt and
  // editedBy record the change. Day, shift, store and staff member stay as sent.
  const editInput = z.object({ nuTrang: kindInput, nhanTron: decimalKindInput });
  r.put('/admin/sales/:id', [requireAuth, requireRole('admin')], async (req, res) => {
    const b = editInput.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: 'Dữ liệu bán hàng không hợp lệ' });
    const s = await sales.get(req.params.id);
    if (!s) return res.status(404).json({ error: 'Không tìm thấy báo cáo bán hàng' });
    const kind = (x) => ({ qty: x.qty, contracts: [...new Set(x.contracts.filter(Boolean))] });
    const pick = (x) => ({ qty: x?.qty || 0, contracts: x?.contracts || [] });
    const at = nowParts();
    const patch = {
      nuTrang: kind(b.data.nuTrang), nhanTron: kind(b.data.nhanTron),
      total: round3(b.data.nuTrang.qty + b.data.nhanTron.qty),
      original: s.original || { nuTrang: pick(s.nuTrang), nhanTron: pick(s.nhanTron) },
      editCount: (s.editCount || 0) + 1, editedAt: `${at.date} ${at.time}`, editedBy: req.user.name,
    };
    await sales.update(s.id, patch);
    res.json(await sales.get(s.id));
  });

  // DELETE /api/admin/sales/:id — admin only: remove one sales report (e.g. the extra one of a day reported twice);
  // with none left that day the staff member can send that day again.
  r.delete('/admin/sales/:id', [requireAuth, requireRole('admin')], async (req, res) => {
    const s = await sales.get(req.params.id);
    if (!s) return res.status(404).json({ error: 'Không tìm thấy báo cáo bán hàng' });
    await sales.remove(s.id);
    res.json({ ok: true, removed: { id: s.id, userName: s.userName, date: s.date, shift: s.shift } });
  });

  // GET /api/admin/sales/check?date=YYYY-MM-DD (default today) — admin only: per store, what the staff reported sold
  // that day (both shifts) against the sales in the BC008 file uploaded for Ca 2 of that day (So sánh tồn), whose
  // "Bán lẻ" + "Bán sỉ" cover the whole day. Staff never see this result.
  // Per kind: system = what the file says was sold (Bán lẻ + Bán sỉ): nữ trang in items (SL), nhẫn tròn 9999 in chỉ
  // (TL vàng); reported = the staff's numbers; diff = reported − system (0 Đủ, < 0 Thiếu, > 0 Dư). A file uploaded
  // before the sold weight was kept has no chỉ: nhẫn tròn then has system null and needsReupload. Stores with neither a Ca 2 file nor sales that day are left out.
  r.get('/admin/sales/check', [requireAuth, requireRole('admin')], async (req, res) => {
    const date = DATE.test(req.query.date || '') ? req.query.date : nowParts().date;
    const [storeList, daySales, daySnaps] = await Promise.all([
      stores.find({}, { sort: { name: 1 } }), sales.find({ date }), snapshots.find({ date }, { sort: { createdAt: -1 } }),
    ]);
    const out = [];
    for (const store of storeList) {
      const mine = daySales.filter((s) => s.storeId === store.id);
      const snaps = daySnaps.filter((s) => s.storeId === store.id);
      // the Ca 2 file; an upload from before shifts were recorded counts too
      const snap = snaps.find((s) => s.shift === 2) || snaps.find((s) => s.shift == null) || null;
      if (!snap && !mine.length) continue;
      out.push(checkStore(store, await counters.find({ storeId: store.id }), mine, snap));
    }
    res.json({ date, stores: out });
  });

  return r;
}

// One store's day: staff sales vs the Ca 2 BC008 sales, per kind (see GET /admin/sales/check).
function checkStore(store, counterList, daySales, snap) {
  const reported = sumKinds(daySales);
  // a contract number written that day by 2 or more staff, or twice in the same kind; once in nữ trang and once in
  // nhẫn tròn 9999 by the same person is one invoice with both kinds, not a duplicate
  const seen = new Map(); // contract -> [{ userId, key }]
  for (const s of daySales) {
    for (const { key } of KINDS) for (const c of s[key]?.contracts || []) seen.set(c, [...(seen.get(c) || []), { userId: s.userId, key }]);
  }
  const isDup = (w) => new Set(w.map((x) => x.userId)).size > 1 || KINDS.some(({ key }) => w.filter((x) => x.key === key).length > 1);
  const base = {
    storeId: store.id, storeName: store.name, entries: daySales.length,
    staff: [...new Set(daySales.map((s) => s.userName))],
    contracts: Object.fromEntries(KINDS.map(({ key }) => [key, daySales.reduce((t, s) => t + (s[key]?.contracts?.length || 0), 0)])),
    duplicateContracts: [...seen].filter(([, w]) => isDup(w)).map(([c]) => c),
  };
  if (!snap) {
    return { ...base, snapshot: null, kinds: KINDS.map(({ key, label, unit }) => ({ key, label, unit, system: null, reported: reported[key], diff: null, products: [] })) };
  }

  // silver lines are left out for a store without silver counters (as in So sánh tồn): nữ trang = the other gold
  const storeHasSilver = counterList.some((c) => isSilver(c.name));
  const products = new Map(); // PMV quầy nhỏ -> { qty: items sold, weight: chỉ sold } (Bán lẻ + Bán sỉ)
  let hasWeight = false; // files parsed before retailWeight was kept have no sold weight
  for (const it of snap.items) {
    if (!storeHasSilver && isSilver(it.smallName)) continue;
    if ('retailWeight' in it) hasWeight = true;
    const p = products.get(it.smallName) || { qty: 0, weight: 0 };
    p.qty += (Number(it.retailQty) || 0) + (Number(it.wholesaleQty) || 0);
    p.weight += (Number(it.retailWeight) || 0) + (Number(it.wholesaleWeight) || 0);
    products.set(it.smallName, p);
  }
  const kinds = KINDS.map(({ key, label, unit }) => {
    const byWeight = key === 'nhanTron';
    const list = [...products].filter(([n, p]) => (p.qty > 0 || p.weight > 0) && kindOfProduct(n) === key)
      .map(([name, p]) => ({ name, qty: p.qty, weight: round3(p.weight) }))
      .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'vi'));
    if (byWeight && !hasWeight) {
      return { key, label, unit, system: null, reported: reported[key], diff: null, products: list, needsReupload: true };
    }
    const system = round3(list.reduce((t, x) => t + (byWeight ? x.weight : x.qty), 0));
    return { key, label, unit, system, reported: reported[key], diff: round3(reported[key] - system), products: list };
  });
  return {
    ...base,
    snapshot: {
      id: snap.id, name: snap.name || snap.fileName || '', shift: snap.shift ?? null, uploadedAt: snap.createdAt,
      fromDate: snap.fromDate || null, toDate: snap.toDate || snap.date, // a file over several days sums them
    },
    kinds,
  };
}
