import { inflateRawSync } from 'node:zlib';

// Minimal .xlsx reader (no dependency): reads the first worksheet of a workbook into rows of cell values.
// Enough for PMV exports: shared strings, inline strings, numbers; no formulas evaluated (the cached value is used),
// no dates converted (serial numbers stay numbers). Sizes are capped so a malformed or hostile file cannot blow up memory.
const MAX_ENTRY = 60 * 1024 * 1024; // uncompressed bytes per zip entry

function unzip(buf) {
  // End of central directory: signature 0x06054b50, within the last 64 KiB + 22 bytes
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('File không phải Excel (.xlsx)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('File Excel bị lỗi');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.set(name, { method, compSize, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  const read = (name) => {
    const e = entries.get(name);
    if (!e) return null;
    if (e.size > MAX_ENTRY) throw new Error('File Excel quá lớn');
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    const data = buf.subarray(start, start + e.compSize);
    if (e.method === 0) return data.toString('utf8');
    if (e.method === 8) return inflateRawSync(data, { maxOutputLength: MAX_ENTRY }).toString('utf8');
    throw new Error('File Excel nén theo kiểu không hỗ trợ');
  };
  return { names: [...entries.keys()], read };
}

const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
// all <t> texts of a string item, without phonetic runs
const textOf = (xml) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1])).join('');
const attr = (attrs, name) => attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
// "AB12" -> 27 (A = 0)
const colIndex = (ref) => {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

// -> [{ r: row number (1-based), cells: [value, …] by column (A = 0) }]; values are strings or numbers, empty cells left out
export function readXlsx(buf) {
  const zip = unzip(buf);
  const shared = [...(zip.read('xl/sharedStrings.xml') || '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  // first sheet of the workbook, through its relationship; else the first worksheet file
  let sheetPath = null;
  const wb = zip.read('xl/workbook.xml') || '';
  const rid = wb.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
  const rels = zip.read('xl/_rels/workbook.xml.rels') || '';
  const target = rid && [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => m[1]).find((a) => attr(a, 'Id') === rid);
  if (target) {
    const t = attr(target, 'Target');
    sheetPath = t.startsWith('/') ? t.slice(1) : `xl/${t}`;
  }
  if (!sheetPath || !zip.names.includes(sheetPath)) sheetPath = zip.names.filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort()[0];
  const sheet = sheetPath && zip.read(sheetPath);
  if (!sheet) throw new Error('File Excel không có trang tính');

  const rows = [];
  for (const m of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cells = [];
    for (const c of (m[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = c[1];
      const body = c[2] || '';
      const ref = attr(a, 'r');
      const t = attr(a, 't');
      let v;
      if (t === 'inlineStr') v = textOf(body);
      else {
        const raw = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        if (raw == null) continue;
        if (t === 's') v = shared[Number(raw)] ?? '';
        else if (t === 'str' || t === 'e') v = decode(raw);
        else if (t === 'b') v = raw === '1';
        else v = Number(raw);
      }
      if (v === '' || v == null) continue;
      cells[ref ? colIndex(ref) : cells.length] = v;
    }
    rows.push({ r: Number(attr(m[1], 'r')) || rows.length + 1, cells });
  }
  return rows;
}
