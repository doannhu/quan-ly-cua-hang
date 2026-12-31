import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Chevron, useDialog } from '../components/ui.jsx';

// Kết quả đánh giá (admin, from the home screen): a month's ratings (GET /admin/ratings). Per staff member, best
// average first: the overall average and how many colleagues rated them; tap for the average of each category and
// the notes about them (who wrote a note or a score is not shown). Also how many colleagues each person has rated,
// and the month's bonus split by the ratings.
const shiftMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const thisMonth = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 7);
};
const num = (n) => (n == null ? '—' : n.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 2 }));
const at = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '');

// average out of 5 as a bar
const Bar = ({ v }) => (
  <span className="vote-bar" aria-hidden="true"><span style={{ width: `${((v || 0) / 5) * 100}%` }} /></span>
);

const money = (n) => `${(n || 0).toLocaleString('vi-VN')}đ`;

// Thưởng theo đánh giá: a share (default 10%) of the month's thưởng bán hàng, up to today for this month, paid per
// point — points = the sum of the 5 category scores (5–25), X = pool / everyone's points, bonus = points × X
// (PUT /admin/ratings/bonus saves the share).
function BonusSplit({ month, bonus, onSaved, ask, locked }) {
  const [percent, setPercent] = useState(String(bonus.percent));
  const [busy, setBusy] = useState(false);
  const pct = Number(String(percent).replace(',', '.'));
  const valid = percent !== '' && Number.isFinite(pct) && pct >= 0 && pct <= 100;
  const changed = valid && pct !== bonus.percent;
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/admin/ratings/bonus', { month, percent: pct });
      onSaved();
    } catch (e) { ask({ title: 'Lỗi', message: e.message, actions: [{ label: 'OK', style: 'bold' }] }); } finally { setBusy(false); }
  };
  const [y, m] = month.split('-');
  const upTo = bonus.upTo ? `tính đến hôm nay ${bonus.upTo.slice(8, 10)}/${bonus.upTo.slice(5, 7)}` : 'cả tháng';
  return (
    <>
      <h3 className="group-title">Thưởng theo bầu chọn · tháng {Number(m)}/{y}</h3>
      <div className="group pad rb-form">
        <div className="rb-line"><span>Tổng thưởng bán hàng ({upTo})</span><b>{money(bonus.salesBonus)}</b></div>
        <label className="rb-line">
          <span>Trích để thưởng theo bầu chọn</span>
          <span className="rb-pct">
            <input inputMode="decimal" disabled={locked} value={percent} onChange={(e) => setPercent(e.target.value.replace(/[^\d.,]/g, '').slice(0, 5))} aria-label="Tỷ lệ trích (%)" />
            <span>%</span>
          </span>
        </label>
        <div className="rb-line rb-strong"><span>Quỹ thưởng</span><b>{money(bonus.pool)}</b></div>
        <div className="rb-line">
          <span>Mỗi điểm (X) = {money(bonus.pool)} ÷ {num(bonus.totalPoints)} điểm</span><b>{money(bonus.perPoint)}</b>
        </div>
        <p className="muted small rb-hint">
          Điểm của mỗi người = tổng điểm 5 mục (từ 5 đến 25). Thưởng = điểm × X, làm tròn xuống 1.000đ. Người chưa ai chấm
          tính bằng điểm trung bình của cả nhóm.{locked ? ' Đã chốt: số tiền giữ như lúc chốt.' : bonus.upTo && ' Tháng đang chạy nên quỹ còn tăng theo số hàng bán.'}
        </p>
        {!locked && <button className="btn primary block rb-save" disabled={busy || !changed} onClick={save}>{busy ? 'Đang lưu…' : changed ? 'Lưu và tính lại' : 'Đã lưu'}</button>}
      </div>
      {bonus.pool > 0 && (
        <div className="group">
          {bonus.rows.map((r) => (
            <div key={r.id} className="row rb-row">
              <span className="rb-name">
                <b>{r.name}</b>
                <span className="muted small">
                  {r.estimated ? `chưa ai chấm · tính ${num(r.usedPoints)} điểm` : `${num(r.points)} điểm`} × {money(bonus.perPoint)}
                </span>
              </span>
              <b className="rb-total">{money(r.total)}</b>
            </div>
          ))}
          <div className="row rb-row rb-sum">
            <span className="rb-name"><b>Tổng chi</b>{bonus.pool - bonus.paid > 0 && <span className="muted small">Còn lại do làm tròn: {money(bonus.pool - bonus.paid)}</span>}</span>
            <b className="rb-total">{money(bonus.paid)}</b>
          </div>
        </div>
      )}
    </>
  );
}

// Chia ca: put each person in ca 1 or ca 2 (PUT /admin/ratings/shifts). The score is then (TB ca 1 + TB ca 2) / 2.
// Saved for the month shown and used for later months until changed.
function ShiftEditor({ month, staff, shifts, onSaved, ask, locked }) {
  const init = () => Object.fromEntries(staff.map((s) => [s.id, s.shift || 0]));
  const [pick, setPick] = useState(init);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(!shifts);
  const people = [...staff].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const changed = staff.some((s) => (s.shift || 0) !== pick[s.id]);
  const none = people.filter((s) => !pick[s.id]);
  const save = async () => {
    setBusy(true);
    try {
      const of = (n) => people.filter((s) => pick[s.id] === n).map((s) => s.id);
      await api.put('/admin/ratings/shifts', { month, shift1: of(1), shift2: of(2) });
      onSaved();
    } catch (e) { ask({ title: 'Lỗi', message: e.message, actions: [{ label: 'OK', style: 'bold' }] }); } finally { setBusy(false); }
  };
  const [y, m] = month.split('-');
  const count = (n) => people.filter((s) => pick[s.id] === n).length;
  return (
    <>
      <h3 className="group-title">Chia ca</h3>
      <div className="group">
        <button className="row rate-shift-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="rb-name">
            <b>{shifts ? `Ca 1: ${shifts.shift1.length} người · Ca 2: ${shifts.shift2.length} người` : 'Chưa chia ca'}</b>
            <span className="muted small">
              {shifts
                ? shifts.fromMonth === month ? `Đã lưu cho tháng ${Number(m)}/${y}` : `Dùng danh sách từ tháng ${Number(shifts.fromMonth.slice(5))}/${shifts.fromMonth.slice(0, 4)}`
                : 'Điểm đang tính trung bình chung của mọi người chấm'}
            </span>
          </span>
          <Chevron open={open} />
        </button>
        {open && (
          <div className="saved-day-body rate-shift-body">
            {people.map((s) => (
              <div key={s.id} className="rate-shift-row">
                <span>{s.name}</span>
                <span className="rate-shift-pick">
                  {[1, 2].map((n) => (
                    <button key={n} type="button" disabled={locked} className={`rb-step${pick[s.id] === n ? ' on' : ''}`}
                      onClick={() => setPick({ ...pick, [s.id]: pick[s.id] === n ? 0 : n })}>Ca {n}</button>
                  ))}
                </span>
              </div>
            ))}
            <p className="muted small rb-hint">
              Ca 1: {count(1)} người · Ca 2: {count(2)} người{none.length > 0 && ` · chưa xếp ca: ${none.map((s) => s.name).join(', ')} (điểm họ chấm cho người khác sẽ không được tính)`}.
              Lưu cho tháng {Number(m)}/{y} và các tháng sau cho đến khi đổi.
            </p>
            {!locked && <button className="btn primary block rb-save" disabled={busy || !changed} onClick={save}>{busy ? 'Đang lưu…' : changed ? 'Lưu chia ca và tính lại' : 'Đã lưu'}</button>}
          </div>
        )}
      </div>
    </>
  );
}

export default function RatingResults({ onBack }) {
  const [dialog, ask] = useDialog();
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const [round, setRound] = useState(0); // bumped after the bonus is saved
  const load = () => api.get(`/admin/ratings?month=${month}`).then(setData)
    .catch((e) => ask({ title: 'Lỗi', message: e.message, actions: [{ label: 'OK', style: 'bold' }] }));
  useEffect(() => { setData(null); setOpen(null); load(); }, [month]);
  useEffect(() => { if (round) load(); }, [round]);
  const [y, m] = month.split('-');
  const notSubmitted = data ? data.staff.filter((s) => !s.submittedAt) : [];
  const changedSince = data ? data.staff.filter((s) => s.submittedAt && s.changed) : [];
  const [lockBusy, setLockBusy] = useState(false);
  const setLock = async (locked) => {
    setLockBusy(true);
    try {
      await api.put('/admin/ratings/lock', { month, locked });
      await load();
    } catch (e) { ask({ title: 'Lỗi', message: e.message, actions: [{ label: 'OK', style: 'bold' }] }); } finally { setLockBusy(false); }
  };
  const askLock = () => ask({
    title: `Chốt tháng ${Number(m)}/${y}?`,
    message: `Nhân viên sẽ không sửa hoặc nộp được bầu chọn tháng này nữa. Điểm và thưởng được giữ như hiện tại${notSubmitted.length ? `; ${notSubmitted.length} người chưa nộp sẽ không được tính` : ''}. Bạn có thể mở lại sau.`,
    actions: [{ label: 'Huỷ' }, { label: 'Chốt tháng', style: 'bold', onClick: () => setLock(true) }],
  });
  const askUnlock = () => ask({
    title: `Mở lại tháng ${Number(m)}/${y}?`,
    message: 'Nhân viên sửa và nộp lại được. Điểm và thưởng sẽ tính lại theo dữ liệu mới nhất.',
    actions: [{ label: 'Huỷ' }, { label: 'Mở lại', style: 'bold', onClick: () => setLock(false) }],
  });
  const locked = !!data?.lock;
  // Cho phép sửa sau khi nộp (PUT /admin/ratings/policy): on = staff change and nộp again until chốt; off = one nộp
  const [policyBusy, setPolicyBusy] = useState(false);
  const setPolicy = async (allowEdit) => {
    setPolicyBusy(true);
    try {
      await api.put('/admin/ratings/policy', { allowEdit });
      setData((d) => ({ ...d, allowEdit }));
    } catch (e) { ask({ title: 'Lỗi', message: e.message, actions: [{ label: 'OK', style: 'bold' }] }); } finally { setPolicyBusy(false); }
  };
  let rank = 0;
  let last = null;
  return (
    <main className="page">
      <header className="nav">
        <button className="btn link back" onClick={onBack}>
          <svg width="10" height="18" viewBox="0 0 10 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 1L1 9l8 8" /></svg>
          Trang chủ
        </button>
      </header>
      <h1 className="page-title">Kết quả bầu chọn</h1>
      <div className="group month-pick">
        <button className="btn link month-step" aria-label="Tháng trước" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
        <b className="month-label">Tháng {Number(m)}/{y}</b>
        <button className="btn link month-step" aria-label="Tháng sau" disabled={month >= thisMonth()} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
      </div>
      {!data && <p className="muted center">Đang tải…</p>}
      {data && (
        <>
          <div className="group pad vote-summary">
            <b>{data.staff.length - notSubmitted.length}/{data.staff.length} nhân viên đã nộp bầu chọn</b>
            {notSubmitted.length > 0 && (
              <p className="muted small">Chưa nộp: {notSubmitted.map((s) => `${s.name} (đã chấm ${s.rated}/${data.colleagues})`).join(', ')}</p>
            )}
            {changedSince.length > 0 && (
              <p className="muted small">Đã sửa nhưng chưa nộp lại (đang tính bản đã nộp): {changedSince.map((s) => s.name).join(', ')}</p>
            )}
            <p className="muted small">Chỉ tính bầu chọn đã nộp. Thang điểm: {data.scale.map((s) => `${s.value} ${s.label}`).join(' · ')}</p>
          </div>
          <div className="group pad rate-lock">
            <span className="rb-name">
              <b>Cho phép sửa sau khi nộp</b>
              <span className="muted small">
                {data.allowEdit
                  ? 'Bật: nhân viên sửa và nộp lại được cho đến khi chốt tháng.'
                  : 'Tắt: mỗi tháng chỉ nộp một lần, nộp rồi không sửa lại được.'}
              </span>
            </span>
            <button type="button" role="switch" aria-checked={!!data.allowEdit} aria-label="Cho phép sửa sau khi nộp"
              className={`switch${data.allowEdit ? ' on' : ''}`} disabled={policyBusy} onClick={() => setPolicy(!data.allowEdit)}>
              <span />
            </button>
          </div>
          <div className={`group pad rate-lock${locked ? ' on' : ''}`}>
            <span className="rb-name">
              <b>{locked ? `🔒 Đã chốt tháng ${Number(m)}/${y}` : 'Chưa chốt tháng'}</b>
              <span className="muted small">
                {locked
                  ? `Chốt lúc ${data.lock.at.slice(8, 10)}/${data.lock.at.slice(5, 7)} ${data.lock.at.slice(11, 16)}. Điểm và thưởng giữ như lúc chốt.`
                  : data.allowEdit
                    ? 'Nhân viên còn sửa và nộp lại được. Chốt khi đã đủ để giữ nguyên điểm và thưởng.'
                    : 'Người chưa nộp vẫn nộp được. Chốt khi đã đủ để giữ nguyên điểm và thưởng.'}
              </span>
            </span>
            <button className={`btn ${locked ? '' : 'primary'} rate-lock-btn`} disabled={lockBusy} onClick={locked ? askUnlock : askLock}>
              {lockBusy ? '…' : locked ? 'Mở lại' : 'Chốt tháng'}
            </button>
          </div>

          <h3 className="group-title">Xếp hạng theo tổng điểm 5 mục (tối đa 25) · bấm để xem điểm trung bình và ghi chú</h3>
          <div className="group">
            {data.staff.map((s, i) => {
              if (s.points !== last) { rank = i + 1; last = s.points; }
              const top = s.overall != null && rank <= 3;
              return (
                <div key={s.id}>
                  <button className={`row rate-result${top ? ' top' : ''}`} aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>
                    <span className="vote-pos">{s.overall == null ? '' : top ? '★' : rank}</span>
                    <span className="rate-result-name">
                      <b>{s.name}</b>
                      <span className="muted small">
                        {s.byShift
                          ? s.byShift.map((b, bi) => `Ca ${bi + 1}: ${b.raters ? num(b.points) : '—'}`).join(' · ')
                          : s.raters ? `${s.raters} người chấm` : 'chưa ai chấm'}
                        {s.notes.length ? ` · ${s.notes.length} ghi chú` : ''}
                      </span>
                    </span>
                    <Bar v={s.points == null ? null : s.points / 5} />
                    <b className="rate-avg">{num(s.points)}</b>
                    <Chevron open={open === s.id} />
                  </button>
                  {open === s.id && (
                    <div className="saved-day-body rate-detail">
                      <div className="rate-detail-cat rate-detail-sum">
                        <span className="rate-detail-label"><b>Điểm trung bình</b></span>
                        <span className="rate-detail-val"><Bar v={s.overall} /><b>{num(s.overall)}</b></span>
                      </div>
                      {s.byShift && (
                        <p className="muted small rate-shift-note">
                          {s.byShift.map((b, bi) => `Ca ${bi + 1}: ${b.raters} người chấm, TB ${num(b.overall)}`).join(' · ')}
                          {s.byShift.every((b) => b.raters) ? ` → (${num(s.byShift[0].overall)} + ${num(s.byShift[1].overall)}) / 2 = ${num(s.overall)}` : ' → chỉ một ca chấm nên lấy điểm ca đó'}
                        </p>
                      )}
                      {data.categories.map((c, ci) => (
                        <div key={c.key} className="rate-detail-cat">
                          <span className="rate-detail-label">{ci + 1}. {c.label}</span>
                          <span className="rate-detail-val"><Bar v={s.avg[c.key]} /><b>{num(s.avg[c.key])}</b></span>
                        </div>
                      ))}
                      {s.notes.length > 0 ? (
                        <ul className="rate-notes">
                          {s.notes.map((n, ni) => <li key={ni}><span>“{n.text}”</span><span className="muted small"> · {at(n.at)}</span></li>)}
                        </ul>
                      ) : <p className="muted small rate-nonote">Chưa có ghi chú.</p>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <p className="muted small sale-hint">
            Tổng điểm = cộng điểm của 5 mục (5 đến 25).{' '}
            {data.shifts
              ? 'Điểm mỗi mục = (điểm trung bình ca 1 chấm + điểm trung bình ca 2 chấm) / 2.'
              : 'Điểm mỗi mục là điểm trung bình của các đồng nghiệp đã chấm.'} Kết quả không cho biết ai chấm ai.
          </p>
          <ShiftEditor key={`${month}-${data.shifts?.updatedAt}`} month={month} staff={data.staff} shifts={data.shifts} locked={locked} ask={ask} onSaved={() => setRound((n) => n + 1)} />
          <BonusSplit key={`${month}-${data.bonus.updatedAt}`} month={month} bonus={data.bonus} locked={locked} ask={ask} onSaved={() => setRound((n) => n + 1)} />
        </>
      )}
      {dialog}
    </main>
  );
}
