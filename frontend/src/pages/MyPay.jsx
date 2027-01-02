import { useEffect, useState } from 'react';
import { api } from '../api.js';

// Lương của tôi (staff): one's own pay of a month, read-only — hours, overtime, allowances, thưởng and the days
// (GET /payroll/mine), only of the months the admin has công bố. Until every day is confirmed it is tạm tính.
const money = (n) => `${Math.round(n || 0).toLocaleString('vi-VN')}đ`;
const hours = (n) => `${(n || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} giờ`;
const dm = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
const weekday = (iso) => ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(`${iso}T00:00:00`).getDay()];
const monthLabel = (ym) => `Tháng ${Number(ym.slice(5))}/${ym.slice(0, 4)}`;

export default function MyPay({ onBack }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = (m) => api.get(`/payroll/mine${m ? `?month=${m}` : ''}`).then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const months = data?.months || [];
  const at = months.indexOf(data?.month);
  const me = data?.me;
  const t = me?.totals;
  const b = me?.bonus;
  return (
    <main className="page">
      <header className="nav">
        <button className="btn link back" onClick={onBack}>
          <svg width="10" height="18" viewBox="0 0 10 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 1L1 9l8 8" /></svg>
          Trang chủ
        </button>
      </header>
      <h1 className="page-title">Lương của tôi</h1>
      {error && <p className="center d-warn">{error}</p>}
      {!data && !error && <p className="muted center">Đang tải…</p>}
      {data && !data.month && <p className="muted center">Chưa có bảng lương. Khi admin công bố lương tháng, lương sẽ hiện ở đây.</p>}
      {data?.month && (
        <div className="group month-pick">
          <button className="btn link month-step" aria-label="Tháng trước" disabled={at < 0 || at >= months.length - 1} onClick={() => load(months[at + 1])}>‹</button>
          <b className="month-label">{monthLabel(data.month)}</b>
          <button className="btn link month-step" aria-label="Tháng sau" disabled={at <= 0} onClick={() => load(months[at - 1])}>›</button>
        </div>
      )}
      {data?.month && !me && <p className="muted center">Không tìm thấy bạn trong bảng chấm công tháng này. Hỏi admin để kiểm tra.</p>}
      {me && (
        <>
          <div className="group pad my-pay-head">
            <span className="muted small">Thực nhận{!data.locked && (t.pending > 0 || data.upTo) ? ' (tạm tính)' : ''}</span>
            <b className="my-pay-net">{money(t.net)}</b>
            <span className="muted small">
              {t.workDays} ngày công · {hours(t.hours)}{t.overtimeHours > 0 && ` · tăng ca ${hours(t.overtimeHours)}`}{t.swapHours > 0 && ` · trái ca ${hours(t.swapHours)}`}{t.offDays > 0 && ` · nghỉ ${t.offDays}`}
            </span>
            {t.pending > 0 && <span className="small d-warn">{t.pending} ngày đang chờ admin xác nhận, lương có thể thay đổi.</span>}
            {data.upTo && <span className="small muted">Tháng đang chạy, tính đến {dm(data.upTo)}.</span>}
            {data.locked && <span className="small muted">Lương tháng này đã chốt sổ.</span>}
          </div>

          <h3 className="group-title">Chi tiết</h3>
          <div className="group pad rb-form">
            <div className="rb-line">
              <span>Lương giờ{me.probation ? ' (thử việc)' : ''}{me.years > 0 ? ` · thâm niên ${me.years} năm` : ''}</span><b>{money(me.rate)}</b>
            </div>
            <div className="rb-line"><span>Lương giờ công ({hours(t.hours - (t.swapHours || 0))})</span><b>{money(t.regularPay)}</b></div>
            {t.doublePay > 0 && <div className="rb-line muted small"><span>· trong đó ×2 ({hours(t.doubleHours)})</span><span>{money(t.doublePay)}</span></div>}
            {t.holidayPay > 0 && <div className="rb-line muted small"><span>· trong đó ngày lễ ({hours(t.holidayHours)})</span><span>{money(t.holidayPay)}</span></div>}
            {t.overtimePay > 0 && <div className="rb-line"><span>Tăng ca ({hours(t.overtimeHours)})</span><b>{money(t.overtimePay)}</b></div>}
            {t.swapPay > 0 && <div className="rb-line"><span>Trái ca ({hours(t.swapHours)})</span><b>{money(t.swapPay)}</b></div>}
            {t.allowance > 0 && <div className="rb-line"><span>Phụ cấp ({t.workDays} ngày)</span><b>{money(t.allowance)}</b></div>}
            {t.roleAllowance > 0 && me.roles.map((x, i) => (
              <div key={i} className="rb-line"><span>Phụ cấp chức danh ({x.title})</span><b>{money(x.amount)}</b></div>
            ))}
            {b ? (
              <>
                <div className="rb-line"><span>Thưởng bán hàng cá nhân (70% của {money(b.salesBonus)})</span><b>{money(b.own)}</b></div>
                <div className="rb-line"><span>Thưởng quỹ chung chia đều</span><b>{money(b.equal)}</b></div>
                <div className="rb-line"><span>Thưởng bình chọn</span><b>{money(b.rating)}</b></div>
              </>
            ) : <div className="rb-line muted small"><span>Thưởng</span><span>Không có tháng này</span></div>}
            {t.insurance > 0 && <div className="rb-line"><span>BHXH</span><b>−{money(t.insurance)}</b></div>}
            <div className="rb-line rb-strong"><span>Thực nhận</span><b>{money(t.net)}</b></div>
            <p className="muted small rb-hint">
              Ca 1 {data.shifts[1].start}–{data.shifts[1].end}, Ca 2 {data.shifts[2].start}–{data.shifts[2].end}. Giờ vào và ra làm tròn
              xuống 5 phút, chỉ tính trong giờ ca. Từ ngày công thứ {data.doubleFromDay} tính ×2, ngày lễ ×{data.holidayMultiplier},
              tăng ca và trái ca được duyệt {data.overtimePct}% lương giờ. Thưởng: giữ 70% thưởng bán hàng của mình, 30% vào quỹ chung (2/3 chia đều,
              1/3 theo điểm bình chọn).
            </p>
          </div>

          <h3 className="group-title">Từng ngày</h3>
          <div className="pay-days my-pay-days">
            {me.days.map((d) => (
              <div key={d.date} className={`pay-day${d.pending ? ' warn' : ''}${d.dayStatus === 'off' ? ' off' : ''}`}>
                <div className="pay-day-head">
                  <span className="pay-day-date">{weekday(d.date)} {dm(d.date)}</span>
                  <span className="muted small">
                    {d.missing === 'both' ? '—' : <>Ca {d.shift} · {d.in || '…'}–{d.out || '…'}</>}
                  </span>
                  <span className="pay-day-pay">
                    {d.holiday ? <em className="pay-tag">Lễ</em> : d.double ? <em className="pay-tag">×2</em> : null}
                    {d.dayStatus === 'off' ? 'Nghỉ' : d.dayStatus === 'pending' ? '?' : hours(d.minutes / 60)}
                  </span>
                </div>
                {d.otMinutes > 0 && <p className="small pay-note">+ tăng ca {hours(d.otMinutes / 60)} · {money(d.otPay)}</p>}
                {d.swapMinutes > 0 && <p className="small pay-note">trong đó trái ca {hours(d.swapMinutes / 60)} · {money(d.swapPay)}</p>}
                {d.otRequested > 0 && d.overtimeStatus === 'no' && <p className="small muted pay-note">Đăng ký tăng ca {hours(d.otRequested / 60)}: không duyệt</p>}
                {d.swapRequested > 0 && d.swapStatus === 'no' && <p className="small muted pay-note">Đăng ký trái ca {hours(d.swapRequested / 60)}: không duyệt</p>}
                {d.pending && <p className="small d-warn pay-note">Chờ admin xác nhận</p>}
              </div>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
