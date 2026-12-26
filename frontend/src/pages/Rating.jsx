import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Chevron, useDialog } from '../components/ui.jsx';

// Đánh giá đồng nghiệp (staff, from the home screen): this month, each colleague is rated 1–5 on every category, with
// an optional note (GET /ratings/mine, PUT /ratings/mine/:id). The list shows who is done; tap a colleague to rate
// them or change the rating until the month ends.
const at = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11)}` : '');
const avgOf = (scores) => {
  const v = Object.values(scores || {});
  return v.length ? (v.reduce((t, x) => t + x, 0) / v.length).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) : '';
};

function RateForm({ data, who, onSaved, onCancel, ask }) {
  const [scores, setScores] = useState(who.rating?.scores || {});
  const [note, setNote] = useState(who.rating?.note || '');
  const [busy, setBusy] = useState(false);
  const missing = data.categories.filter((c) => !scores[c.key]);
  const save = async () => {
    if (missing.length) {
      return ask({ title: 'Chưa chấm đủ', message: `Còn ${missing.length} mục chưa chấm:\n${missing.map((c) => `• ${c.label}`).join('\n')}`, actions: [{ label: 'OK', style: 'bold' }] });
    }
    setBusy(true);
    try {
      const r = await api.put(`/ratings/mine/${who.id}`, { scores, note });
      onSaved(who.id, r.rating);
    } catch (e) {
      ask({ title: 'Không lưu được', message: e.message, actions: [{ label: 'OK', style: 'bold' }] });
    } finally { setBusy(false); }
  };
  return (
    <>
      <h3 className="group-title">Đánh giá {who.name}</h3>
      <p className="muted small sale-hint rate-scale">{data.scale.map((s) => `${s.value} = ${s.label}`).join(' · ')}</p>
      {data.categories.map((c, i) => (
        <div key={c.key} className="group rate-cat">
          <div className="rate-cat-label">{i + 1}. {c.label}</div>
          <div className="rate-scores" role="radiogroup" aria-label={c.label}>
            {data.scale.map((s) => (
              <button key={s.value} type="button" role="radio" aria-checked={scores[c.key] === s.value}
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
        <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder={`Ghi chú cho ${who.name} (không bắt buộc)`} aria-label={`Ghi chú cho ${who.name}`} />
      </div>
      <div className="total-bar">
        <button className="btn rate-cancel" onClick={onCancel} disabled={busy}>Quay lại</button>
        <button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Đang lưu…' : who.rating ? 'Lưu thay đổi' : 'Lưu đánh giá'}</button>
      </div>
    </>
  );
}

export default function Rating({ onBack }) {
  const [dialog, ask] = useDialog();
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null); // colleague id being rated
  useEffect(() => {
    api.get('/ratings/mine').then(setData).catch((e) => ask({ title: 'Lỗi', message: e.message, actions: [{ label: 'OK', style: 'bold' }] }));
  }, []);
  const [y, m] = (data?.month || '').split('-');
  const done = data ? data.colleagues.filter((c) => c.rating).length : 0;
  const who = data?.colleagues.find((c) => c.id === open);
  const saved = (id, rating) => {
    setData((d) => ({ ...d, colleagues: d.colleagues.map((c) => (c.id === id ? { ...c, rating } : c)) }));
    setOpen(null);
    window.scrollTo(0, 0);
  };
  return (
    <main className={`page${who ? ' has-bottom-bar' : ''}`}>
      <header className="nav">
        <button className="btn link back" onClick={who ? () => setOpen(null) : onBack}>
          <svg width="10" height="18" viewBox="0 0 10 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 1L1 9l8 8" /></svg>
          {who ? 'Danh sách' : 'Trang chủ'}
        </button>
      </header>
      <h1 className="page-title">Đánh giá đồng nghiệp</h1>
      {!data && <p className="muted center">Đang tải…</p>}
      {data && !data.canRate && (
        <p className="self-check-msg self-check-none">ⓘ Tài khoản của bạn không có trong danh sách đánh giá. Hỏi quản lý nếu cần thêm.</p>
      )}
      {data?.canRate && who && <RateForm data={data} who={who} ask={ask} onSaved={saved} onCancel={() => setOpen(null)} />}
      {data?.canRate && !who && (
        <>
          <p className="muted small sale-hint">
            Tháng {Number(m)}/{y}: chấm mỗi đồng nghiệp từ 1 đến 5 điểm cho 5 mục, kèm ghi chú nếu muốn. Sửa được đến hết tháng.
            Chỉ quản lý xem kết quả, và không biết ai chấm.
          </p>
          <div className={`group self-check-card ${done === data.colleagues.length ? 'ok' : 'none'}`}>
            <div className="self-check-head">
              <b>{done === data.colleagues.length ? `✓ Đã đánh giá đủ ${done} đồng nghiệp` : `Đã đánh giá ${done}/${data.colleagues.length} đồng nghiệp`}</b>
              <span className="muted small">Bấm vào tên để đánh giá hoặc sửa.</span>
            </div>
          </div>
          <div className="group">
            {data.colleagues.map((c) => (
              <button key={c.id} className="row rate-person" onClick={() => { setOpen(c.id); window.scrollTo(0, 0); }}>
                <span className="row-label">{c.name}</span>
                <span className={`small ${c.rating ? 'd-ok' : 'muted'}`}>
                  {c.rating ? `✓ ${avgOf(c.rating.scores)} điểm${c.rating.note ? ' · có ghi chú' : ''}` : 'Chưa đánh giá'}
                </span>
                <Chevron />
              </button>
            ))}
          </div>
          {done > 0 && (
            <p className="muted small sale-hint">Lần sửa gần nhất: {at(data.colleagues.filter((c) => c.rating).map((c) => c.rating.updatedAt).sort().pop())}</p>
          )}
        </>
      )}
      {dialog}
    </main>
  );
}
