import { readXlsx } from './xlsx.js';

// PMV "Tra cứu giao dịch bán lẻ" exports (giao dịch bán lẻ, giao dịch đổi bù; same layout). Under a header row, each
// order starts with a row whose first cell reads "Đơn hàng:26-12-20-000040 - Tổng tiền: …" (= invoice 40 of
// 20/12/2026); its detail rows follow until the next order row. A detail row has "Vàng G/dịch" (or "Vàng GD"): Vàng
// mới / Vàng bán = sold to the customer, Vàng cũ / Vàng mua = bought from the customer; "Loại vàng" (9999, Dẻ 9999,
// 610 …) and "Vàng thực" (chỉ). A detail row with those cells left blank is one more item of the row above.
// Nhẫn tròn 9999 sold in an order = Vàng thực of the 9999 sold − Vàng thực of the 9999 bought back (never below 0).
// Nữ trang sold in an order = the number of items sold that are not 9999 (one row with a «Mã hàng» per item; «SL»
// when it says more than 1); gold bought back does not lower it, and silver (Loại vàng «Bạc …») is not nữ trang.
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
const ORDER = /(\d{2})-(\d{2})-(\d{2})-(\d{1,9})/;
const round3 = (n) => Math.round(n * 1000) / 1000;
const is9999 = (type) => /(^|\D)9999(\D|$)/.test(norm(type));
const isSilver = (type) => /\bbac\b/.test(norm(type));
const sideOf = (kind) => {
  const k = norm(kind);
  if (/\b(moi|ban)\b/.test(k)) return 'sold';
  if (/\b(cu|mua)\b/.test(k)) return 'bought';
  return null;
};

// "26-12-20-000040" -> { date: '2026-12-20', no: '40' }
export const orderRef = (code) => {
  const m = String(code).match(ORDER);
  return m ? { date: `20${m[1]}-${m[2]}-${m[3]}`, no: String(Number(m[4])) } : null;
};

// -> { kind: 'banLe' | 'doiBu', orders: [{ code, date, no, sold, bought, items }] }: sold / bought = chỉ of 9999 in that
// order, items = món of nữ trang sold
export function parsePmvTransactions(buf) {
  const rows = readXlsx(buf);
  const head = rows.find(({ cells }) => cells.some((c) => norm(c) === 'vang thuc') && cells.some((c) => norm(c) === 'loai vang'));
  if (!head) throw new Error('Không đọc được file: không thấy cột «Loại vàng» và «Vàng thực» (cần file Tra cứu giao dịch bán lẻ / đổi bù của PMV)');
  const col = (...names) => head.cells.findIndex((c) => names.includes(norm(c)));
  const kindCol = col('vang g/dich', 'vang gd', 'vang giao dich');
  const typeCol = col('loai vang');
  const weightCol = col('vang thuc');
  const codeCol = col('ma hang');
  const qtyCol = col('sl');
  if (kindCol < 0) throw new Error('Không đọc được file: không thấy cột «Vàng G/dịch» / «Vàng GD»');

  const orders = [];
  let cur = null;
  let side = null;
  let type = null;
  for (const { r, cells } of rows) {
    if (r <= head.r) continue;
    const first = cells[0];
    if (first != null && first !== '') {
      const ref = typeof first === 'string' && /^don hang/.test(norm(first)) && orderRef(first);
      cur = ref ? { code: first.match(ORDER)[0], ...ref, sold: 0, bought: 0, items: 0 } : null; // any other first cell (totals, date) ends the list
      if (cur) orders.push(cur);
      side = type = null;
      continue;
    }
    if (!cur) continue;
    if (cells[kindCol] != null) {
      side = sideOf(cells[kindCol]);
      type = cells[typeCol];
    }
    if (!side) continue;
    if (!is9999(type)) {
      // one sold nữ trang item per row that names it (Mã hàng) or weighs it
      const named = (codeCol >= 0 && cells[codeCol] != null) || cells[weightCol] != null;
      if (side === 'sold' && named && !isSilver(type)) {
        const q = Number(cells[qtyCol]);
        cur.items += Number.isInteger(q) && q > 1 ? q : 1;
      }
      continue;
    }
    const w = Number(cells[weightCol]);
    if (!Number.isFinite(w)) continue;
    cur[side] = round3(cur[side] + w);
  }
  if (!orders.length) throw new Error('Không thấy đơn hàng nào trong file (dòng «Đơn hàng:…»)');
  // which export it looks like: the đổi bù list heads the column «Vàng G/dịch», the bán lẻ list «Vàng GD»
  const kind = norm(head.cells[kindCol]) === 'vang g/dich' ? 'doiBu' : 'banLe';
  return { kind, orders };
}
