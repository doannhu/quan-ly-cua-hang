import { useState } from 'react';
import { CalendarIcon, ChartIcon, CheckIcon, ClipboardIcon, GearIcon, HistoryIcon, StoreIcon, UsersIcon, WalletIcon } from '../components/icons.jsx';
import { Segmented } from '../components/ui.jsx';
import { getTheme, setTheme } from '../theme.js';

const THEMES = [
  { value: 'auto', label: 'Tự động' },
  { value: 'light', label: 'Sáng' },
  { value: 'dark', label: 'Tối' },
];

export default function StaffHome({ user, onOpenReport, onOpenSales, onOpenCheck, onOpenMine, onOpenAdmin, onOpenPeople, onOpenPmv, onOpenVote, onOpenPayroll, onOpenOvertime, onLogout }) {
  const isAdmin = !!onOpenAdmin;
  const [theme, setThemeState] = useState(getTheme);
  const changeTheme = (t) => {
    setTheme(t);
    setThemeState(t);
  };
  return (
    <main className="page home">
      <img className="logo" src="/logo.png" alt="Logo" />
      <h1 className="center">Quản lý cửa hàng</h1>
      <p className="muted center hello">Xin chào, {user.name}</p>

      {/* the admin only needs Quản trị; the staff buttons are for staff accounts */}
      {!isAdmin && (
        <>
        <button className="menu-btn" onClick={onOpenReport}>
          <span className="menu-icon"><ClipboardIcon size={22} /></span>
          <span className="menu-text">
            <b>Báo cáo hàng thực tế</b>
            <span className="muted small">Nhập số lượng hàng theo quầy, vị trí</span>
          </span>
          <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
        </button>

        <button className="menu-btn" onClick={onOpenSales} style={{ marginTop: 12 }}>
          <span className="menu-icon" style={{ background: '#ff9500' }}><ChartIcon size={22} /></span>
          <span className="menu-text">
            <b>Báo cáo bán hàng</b>
            <span className="muted small">Nhập số hàng đã bán theo quầy, ca</span>
          </span>
          <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
        </button>

        <button className="menu-btn" onClick={onOpenCheck} style={{ marginTop: 12 }}>
          <span className="menu-icon" style={{ background: '#5856d6' }}><CheckIcon size={22} /></span>
          <span className="menu-text">
            <b>Kiểm tra số bán hàng</b>
            <span className="muted small">Đối chiếu nữ trang và nhẫn tròn đã nhập</span>
          </span>
          <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
        </button>

        <button className="menu-btn" onClick={onOpenVote} style={{ marginTop: 12 }}>
          <span className="menu-icon" style={{ background: '#ff2d55' }}><UsersIcon size={22} /></span>
          <span className="menu-text">
            <b>Bầu chọn nhân viên của tháng</b>
            <span className="muted small">Chấm điểm 1–5 cho đồng nghiệp theo tháng</span>
          </span>
          <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
        </button>

        <button className="menu-btn" onClick={onOpenPayroll} style={{ marginTop: 12 }}>
          <span className="menu-icon" style={{ background: '#34c759' }}><WalletIcon size={22} /></span>
          <span className="menu-text">
            <b>Lương của tôi</b>
            <span className="muted small">Xem lương, giờ làm và thưởng theo tháng</span>
          </span>
          <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
        </button>

        <button className="menu-btn" onClick={onOpenOvertime} style={{ marginTop: 12 }}>
          <span className="menu-icon" style={{ background: '#af52de' }}><CalendarIcon size={22} /></span>
          <span className="menu-text">
            <b>Lịch tăng ca, trái ca</b>
            <span className="muted small">Đăng ký ngày và số giờ tăng ca, trái ca</span>
          </span>
          <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
        </button>

        <button className="menu-btn" onClick={onOpenMine} style={{ marginTop: 12 }}>
          <span className="menu-icon" style={{ background: '#34c759' }}><HistoryIcon size={22} /></span>
          <span className="menu-text">
            <b>Báo cáo đã nộp hôm nay</b>
            <span className="muted small">Xem, sửa và nộp lại</span>
          </span>
          <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
        </button>
        </>
      )}

      {isAdmin && (
        <button className="menu-btn" onClick={onOpenAdmin}>
          <span className="menu-icon" style={{ background: '#8e8e93' }}><GearIcon size={22} /></span>
          <span className="menu-text">
            <b>Quản trị</b>
            <span className="muted small">Báo cáo đếm, so sánh tồn, bán hàng</span>
          </span>
          <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
        </button>
      )}

      {isAdmin && onOpenPeople && (
        <button className="menu-btn" onClick={onOpenPeople} style={{ marginTop: 12 }}>
          <span className="menu-icon" style={{ background: '#007aff' }}><StoreIcon size={22} /></span>
          <span className="menu-text">
            <b>Nhân viên và cửa hàng</b>
            <span className="muted small">Tài khoản nhân viên, cửa hàng và quầy</span>
          </span>
          <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
        </button>
      )}

      {isAdmin && onOpenPmv && (
        <button className="menu-btn" onClick={onOpenPmv} style={{ marginTop: 12 }}>
          <span className="menu-icon" style={{ background: '#5856d6' }}><CheckIcon size={22} /></span>
          <span className="menu-text">
            <b>Kiểm tra số bán hàng</b>
            <span className="muted small">Đối chiếu nữ trang và nhẫn tròn với file PMV</span>
          </span>
          <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
        </button>
      )}

      {isAdmin && (
          <button className="menu-btn" onClick={onOpenVote} style={{ marginTop: 12 }}>
            <span className="menu-icon" style={{ background: '#ff2d55' }}><UsersIcon size={22} /></span>
            <span className="menu-text">
              <b>Kết quả bầu chọn</b>
              <span className="muted small">Điểm bầu chọn nhân viên theo tháng</span>
            </span>
            <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
          </button>
      )}

      {isAdmin && onOpenPayroll && (
        <button className="menu-btn" onClick={onOpenPayroll} style={{ marginTop: 12 }}>
          <span className="menu-icon" style={{ background: '#34c759' }}><WalletIcon size={22} /></span>
          <span className="menu-text">
            <b>Tính lương</b>
            <span className="muted small">Tính lương tháng từ bảng chấm công</span>
          </span>
          <svg className="menu-chev" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 1l6 6-6 6" /></svg>
        </button>
      )}

      <div className="group theme-row">
        <div className="row">
          <span className="row-label">Giao diện</span>
          <Segmented options={THEMES} value={theme} onChange={changeTheme} />
        </div>
      </div>

      <button className="btn link block" onClick={onLogout}>Đăng xuất</button>
    </main>
  );
}
