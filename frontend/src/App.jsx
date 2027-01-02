import { useEffect, useState } from 'react';
import { session, setUnauthorizedHandler } from './api.js';
import Login from './pages/Login.jsx';
import StaffHome from './pages/StaffHome.jsx';
import StaffReport from './pages/StaffReport.jsx';
import MyReports from './pages/MyReports.jsx';
import Admin, { StaffStores } from './pages/Admin.jsx';
import SalesReport from './pages/SalesReport.jsx';
import SalesCheck from './pages/SalesCheck.jsx';
import PmvCheck from './pages/PmvCheck.jsx';
import Rating from './pages/Rating.jsx';
import RatingResults from './pages/RatingResults.jsx';
import Payroll from './pages/Payroll.jsx';
import MyPay from './pages/MyPay.jsx';
import OvertimePlan from './pages/OvertimePlan.jsx';

export default function App() {
  const [auth, setAuth] = useState(() => session.get());
  // home | report | sales | check | rate | mine | edit | pay | overtime | admin | people | pmv, ratings, payroll (admin)
  const [view, setView] = useState('home');
  const [editing, setEditing] = useState(null);

  const logout = () => {
    session.clear();
    setAuth(null);
    setView('home');
  };
  useEffect(() => setUnauthorizedHandler(logout), []);

  if (!auth) {
    return (
      <Login
        onLogin={(s) => {
          session.set(s);
          setAuth(s);
        }}
      />
    );
  }
  const isAdmin = auth.user.role === 'admin';
  const home = () => setView('home');
  const mine = () => setView('mine');
  const edit = (s) => { setEditing(s); setView('edit'); };

  if (view === 'admin' && isAdmin) return <Admin onBack={home} />;
  if (view === 'people' && isAdmin) return <StaffStores onBack={home} />;
  if (view === 'pmv' && isAdmin) return <PmvCheck onBack={home} />;
  if (view === 'ratings' && isAdmin) return <RatingResults onBack={home} />;
  if (view === 'payroll' && isAdmin) return <Payroll onBack={home} />;
  if (view === 'rate' && !isAdmin) return <Rating onBack={home} />;
  if (view === 'pay' && !isAdmin) return <MyPay onBack={home} />;
  if (view === 'overtime' && !isAdmin) return <OvertimePlan onBack={home} />;
  if (view === 'sales') return <SalesReport user={auth.user} onBack={home} />;
  if (view === 'check') return <SalesCheck onBack={home} onOpenSales={() => setView('sales')} />;
  if (view === 'report') return <StaffReport user={auth.user} onBack={home} onOpenMine={mine} onEdit={edit} />;
  if (view === 'mine')
    return <MyReports onBack={home} onEdit={edit} />;
  if (view === 'edit' && editing)
    return <StaffReport key={editing.submissionId} user={auth.user} editing={editing} onBack={mine} />;
  return (
    <StaffHome
      user={auth.user}
      onOpenReport={() => setView('report')}
      onOpenSales={() => setView('sales')}
      onOpenCheck={() => setView('check')}
      onOpenMine={mine}
      onOpenAdmin={isAdmin ? () => setView('admin') : undefined}
      onOpenPeople={isAdmin ? () => setView('people') : undefined}
      onOpenPmv={isAdmin ? () => setView('pmv') : undefined}
      onOpenVote={() => setView(isAdmin ? 'ratings' : 'rate')}
      onOpenPayroll={() => setView(isAdmin ? 'payroll' : 'pay')}
      onOpenOvertime={isAdmin ? undefined : () => setView('overtime')}
      onLogout={logout}
    />
  );
}
