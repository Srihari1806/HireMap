import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';

const LINKS = [['/settings', 'Settings'], ['/settings/profile', 'Profile'], ['/settings/ai', 'AI provider']] as const;

// Setup shell: three links and sign out. The daily work happens in Telegram and your AI assistant, not here.
export default function DashboardLayout() {
  const { pathname } = useLocation();
  const { logout } = useAuth();
  const navigate = useNavigate();
  return (
    <div style={{ minHeight: '100vh', background: 'var(--color-bg)', color: 'var(--color-text)' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 18, padding: '12px 20px', borderBottom: '1px solid var(--color-border)' }}>
        <Link to="/" style={{ fontWeight: 700, color: 'var(--color-text)', textDecoration: 'none' }}>HireMap</Link>
        <nav style={{ display: 'flex', gap: 14, flex: 1 }}>
          {LINKS.map(([to, label]) => <Link key={to} to={to} style={{ fontSize: '0.85rem', textDecoration: 'none', color: pathname === to ? 'var(--color-primary)' : 'var(--color-text-muted)' }}>{label}</Link>)}
        </nav>
        <button onClick={() => { logout(); navigate('/'); }} style={{ background: 'none', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer', fontSize: '0.85rem' }}>Sign out</button>
      </header>
      <Outlet />
    </div>
  );
}
