import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Chevron, useDialog } from '../components/ui.jsx';

// Đánh giá đồng nghiệp (staff, from the home screen): pick a month (this one or earlier); each colleague is rated 1–5
// on every category, with an optional note, saved as a draft (GET /ratings/mine, PUT /ratings/mine/:id). Once all
// colleagues are rated, "Nộp đánh giá" sends the month (POST /ratings/mine/submit) — only then does it count. Ratings
// can still be changed and nộp again until the admin chốt the month — unless the admin allows only one nộp
// (data.allowEdit false): then a nộp month is closed for that person (data.frozen) and the scores they gave are
// not shown again.
const at = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16)}` : '');
const avgOf = (scores) => {
  const v = Object.values(scores || {});
  return v.length ? (v.reduce((t, x) => t + x, 0) / v.length).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) : '';
};
const shiftMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const okDialog = (title, message) => ({ title, message, actions: [{ label: 'OK', style: 'bold' }] });

function RateForm({ data, who, onSaved, onCancel, ask }) {
  const [scores, setScores] = useState(who.rating?.scores || {});
  const [note, setNote] = useState(who.rating?.note || '');
  const [busy, setBusy] = useState(false);
  const readOnly = data.locked || data.frozen;
  const missing = data.categories.filter((c) => !scores[c.key]);
  const save = async () => {
    if (missing.length) return ask(okDialog('Chưa chấm đủ', `Còn ${missing.length} mục chưa chấm:\n${missing.map((c) => `• ${c.label}`).join('\n')}`));
    setBusy(true);
    try {
      const r = await api.put(`/ratings/mine/${who.id}`, { month: data.month, scores, note });
      onSaved(who.id, r.rating, r.changed);
    } catch (e) {
      ask(okDialog('Không lưu được', e.message));
    } finally { setBusy(false); }
  };
  return (
    <>
      <h3 className="group-title">Bầu chọn {who.name}</h3>
      <p className="muted small sale-hint rate-scale">{data.scale.map((s) => `${s.value} = ${s.label}`).join(' · ')}</p>
      {data.categories.map((c, i) => (
        <div key={c.key} className="group rate-cat">
          <div className="rate-cat-label">{i + 1}. {c.label}</div>
          <div className="rate-scores" role="radiogroup" aria-label={c.label}>
            {data.scale.map((s) => (
              <button key={s.value} type="button" role="radio" aria-checked={scores[c.key] === s.value} disabled={readOnly}
                className={`rate-score${scores[c.key] === s.value ? ' on' : ''}`} title={s.label}
                onClick={() => setScores((x) => ({ ...x, [c.key]: s.value }))}>
                {s.value}
              </button>
            ))}
          </div>
          <div className="muted small rate-chosen">{scores[c.key] ? data.scale.find((s) => s.value === scores[c.key]).label : 'Chưa chấm'}</div>
        </div>
      ))}
      <div className="group rate-note">
        <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} readOnly={readOnly}
          placeholder={readOnly ? 'Không có ghi chú' : `Ghi chú cho ${who.name} (không bắt buộc)`} aria-label={`Ghi chú cho ${who.name}`} />
      </div>
      <div className="total-bar">
        <button className="btn rate-cancel" onClick={onCancel} disabled={busy}>Quay lại</button>
        {!readOnly && <button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu'}</button>}
      </div>
    </>
  );
}

export default function Rating({ onBack }) {
  const [dialog, ask] = useDialog();
  const [month, setMonth] = useState(null); // null = this month (the server's)
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null); // colleague id being rated
  const [busy, setBusy] = useState(false);
  const load = (m) => api.get(`/ratings/mine${m ? `?month=${m}` : ''}`).then(setData).catch((e) => ask(okDialog('Lỗi', e.message)));
  useEffect(() => { setData(null); setOpen(null); load(month); }, [month]);
  const [y, m] = (data?.month || '').split('-');
  const total = data?.colleagues.length || 0;
  const done = data ? data.colleagues.filter((c) => c.rated).length : 0;
  const changed = data ? data.colleagues.filter((c) => c.changed).length : 0;
  const who = data?.colleagues.find((c) => c.id === open);
  const submitted = !!data?.submittedAt;
  const canSubmit = data && !data.locked && !data.frozen && done === total && total > 0 && (!submitted || changed > 0);
  const saved = (id, rating, isChanged) => {
    setData((d) => ({ ...d, colleagues: d.colleagues.map((c) => (c.id === id ? { ...c, rating, changed: isChanged } : c)) }));
    setOpen(null);
    window.scrollTo(0, 0);
  };
  const doSubmit = async () => {
    setBusy(true);
    try {
      await api.post('/ratings/mine/submit', { month: data.month });
      await load(data.month);
      ask(okDialog('Đã nộp', data.allowEdit
        ? `Đã nộp bầu chọn tháng ${Number(m)}/${y}. Bạn vẫn sửa được và nộp lại cho đến khi quản lý chốt tháng.`
        : `Đã nộp bầu chọn tháng ${Number(m)}/${y}.`));
    } catch (e) { ask(okDialog('Không nộp được', e.message)); } finally { setBusy(false); }
  };
  // when only one nộp is allowed, confirm first
  const submit = () => (data.allowEdit ? doSubmit() : ask({
    title: `Nộp bầu chọn tháng ${Number(m)}/${y}?`,
    message: 'Sau khi nộp bạn sẽ không sửa lại được. Kiểm tra kỹ điểm của từng người trước khi nộp.',
    actions: [{ label: 'Kiểm tra lại' }, { label: 'Nộp', style: 'bold', onClick: doSubmit }],
  }));
  const status = !data ? null
    : data.locked ? { cls: submitted ? 'ok' : 'none', title: submitted ? `✓ Đã nộp ${at(data.submittedAt)} · tháng đã chốt` : 'Tháng đã chốt · bạn chưa nộp', sub: 'Quản lý đã chốt tháng này nên không sửa được nữa.' }
      : data.frozen ? { cls: 'ok', title: `✓ Đã nộp ${at(data.submittedAt)}`, sub: `Đã bầu chọn ${done}/${total} đồng nghiệp. Đã nộp nên không xem và không sửa lại được.` }
      : submitted && changed ? { cls: 'none', title: `Có ${changed} bầu chọn đã sửa, chưa nộp lại`, sub: `Đã nộp lúc ${at(data.submittedAt)}. Bấm "Nộp lại" để gửi phần đã sửa.` }
        : submitted ? { cls: 'ok', title: `✓ Đã nộp ${at(data.submittedAt)}`, sub: 'Vẫn sửa được: bấm vào tên để sửa rồi nộp lại.' }
          : { cls: 'none', title: `Đã chấm ${done}/${total} đồng nghiệp · chưa nộp`, sub: done === total ? 'Đã chấm đủ, bấm "Nộp bầu chọn" để gửi.' : 'Chấm đủ tất cả đồng nghiệp rồi bấm "Nộp bầu chọn".' };
  return (
    <main className={`page${who || (data?.canRate && !data.locked && !data.frozen) ? ' has-bottom-bar' : ''}`}>
      <header className="nav">
        <button className="btn link back" onClick={who ? () => setOpen(null) : onBack}>
          <svg width="10" height="18" viewBox="0 0 10 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 1L1 9l8 8" /></svg>
          {who ? 'Danh sách' : 'Trang chủ'}
        </button>
      </header>
      <h1 className="page-title">Bầu chọn nhân viên của tháng</h1>
      {!who && (
        <div className="group month-pick">
          <button className="btn link month-step" aria-label="Tháng trước" disabled={!data} onClick={() => setMonth(shiftMonth(data.month, -1))}>‹</button>
          <b className="month-label">{data ? `Tháng ${Number(m)}/${y}` : ' '}</b>
          <button className="btn link month-step" aria-label="Tháng sau" disabled={!data || data.month >= data.thisMonth} onClick={() => setMonth(shiftMonth(data.month, 1))}>›</button>
        </div>
      )}
      {!data && <p className="muted center">Đang tải…</p>}
      {data && !data.canRate && (
        <p className="self-check-msg self-check-none">ⓘ Tài khoản của bạn không có trong danh sách bầu chọn. Hỏi quản lý nếu cần thêm.</p>
      )}
      {data?.canRate && who && <RateForm data={data} who={who} ask={ask} onSaved={saved} onCancel={() => setOpen(null)} />}
      {data?.canRate && !who && (
        <>
          <div className={`group self-check-card ${status.cls}`}>
            <div className="self-check-head">
              <b>{status.title}</b>
              <span className="muted small">{status.sub}</span>
            </div>
          </div>
          <div className="group">
            {data.colleagues.map((c) => (data.frozen ? (
              <div key={c.id} className="row rate-person">
                <span className="row-label">{c.name}</span>
                <span className={`small ${c.rated ? 'd-ok' : 'muted'}`}>{c.rated ? '✓ Đã bầu chọn' : 'Không bầu chọn'}</span>
              </div>
            ) : (
              <button key={c.id} className="row rate-person" onClick={() => { setOpen(c.id); window.scrollTo(0, 0); }}>
                <span className="row-label">{c.name}</span>
                <span className={`small ${c.changed && submitted ? 'd-warn' : c.rating ? 'd-ok' : 'muted'}`}>
                  {c.rating ? `${c.changed && submitted ? '✎' : '✓'} ${avgOf(c.rating.scores)} điểm${c.rating.note ? ' · có ghi chú' : ''}${c.changed && submitted ? ' · đã sửa' : ''}` : 'Chưa bầu chọn'}
                </span>
                <Chevron />
              </button>
            )))}
          </div>
          <p className="muted small sale-hint">
            Chấm mỗi đồng nghiệp từ 1 đến 5 điểm cho 5 mục, kèm ghi chú nếu muốn. Chỉ tính khi đã nộp. Chỉ quản lý xem
            kết quả, và không biết ai chấm.{!data.allowEdit && !data.frozen && ' Mỗi tháng chỉ nộp được một lần, nộp rồi không sửa lại được.'}
          </p>
          {!data.locked && !data.frozen && (
            <div className="total-bar">
              <span className="muted small rate-submit-info">{done}/{total} đã chấm</span>
              <button className="btn primary" disabled={!canSubmit || busy} onClick={submit}>
                {busy ? 'Đang nộp…' : submitted ? (changed ? 'Nộp lại' : 'Đã nộp') : 'Nộp bầu chọn'}
              </button>
            </div>
          )}
        </>
      )}
      {dialog}
    </main>
  );
}
