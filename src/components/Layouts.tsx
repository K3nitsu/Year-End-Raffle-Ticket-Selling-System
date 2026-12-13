import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { can } from '../lib/permissions';
import { BRAND_NAME, RAFFLE_NAME, ROLE_LABELS } from '../lib/constants';
import { useAuth } from '../features/auth/AuthProvider';
import { isSupabaseConfigured } from '../lib/supabase';
import { SetupNotice } from './UI';

export function PublicLayout({ children }: { children: ReactNode }) {
  const location = useLocation();
  return (
    <div className="d-flex flex-column min-vh-100">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="public-hero public-header">
        <div className="container py-3 d-flex justify-content-between align-items-center gap-2">
          <Link to="/" className="brand-mark">
            <img className="logo-img" src="/mpc-logo.png" alt="" width={36} height={36} />
            <span className="brand-text">
              <span className="full">{BRAND_NAME}</span>
              <span className="short">{BRAND_NAME}</span>
            </span>
          </Link>
          <nav className="d-flex gap-1 small" aria-label="Main">
            <NavLink to="/status" className="nav-link-soft">
              Check status
            </NavLink>
          </nav>
        </div>
      </header>
      <main id="main" className="flex-grow-1">
        {/* key: each page change replays the page fade. */}
        <div key={location.pathname} className="page-fade">
          {isSupabaseConfigured ? children : <SetupNotice />}
        </div>
      </main>
      <footer className="border-top bg-white py-3">
        <div className="container small text-secondary d-flex flex-wrap gap-3 justify-content-between">
          <span>
            {RAFFLE_NAME} raffle tickets {'\u00b7'} Made by MPC-ACEL
            <span className="d-block">Campus photo: MPC Office of the College President</span>
          </span>
          <nav className="d-flex gap-3" aria-label="Legal">
            <Link to="/terms" className="link-secondary">
              Terms and conditions
            </Link>
            <Link to="/privacy" className="link-secondary">
              Privacy notice
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

const NAV_ITEMS = [
  { to: '/staff', label: 'Overview', icon: '\u25A6', end: true, permission: null },
  { to: '/staff/purchases', label: 'Purchases', icon: '\u2630', end: false, permission: null },
  { to: '/staff/inventory', label: 'Raffle tickets', icon: '#', end: false, permission: null },
  { to: '/staff/settings', label: 'Raffle settings', icon: '\u2699', end: false, permission: 'settings:edit' as const },
  { to: '/staff/team', label: 'Staff accounts', icon: '\u263A', end: false, permission: 'staff:manage' as const },
  { to: '/staff/compose-email', label: 'Compose email', icon: '\u2709', end: false, permission: 'purchase:review' as const },
  { to: '/staff/emails', label: 'Email delivery', icon: '\u2709', end: false, permission: 'email:view' as const },
  { to: '/staff/audit', label: 'Audit log', icon: '\u2261', end: false, permission: 'audit:view' as const },
];

export function AdminLayout() {
  const { profile, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  if (!profile) return null;

  const items = NAV_ITEMS.filter((item) => item.permission === null || can(profile.role, item.permission));

  const handleSignOut = async () => {
    await signOut();
    navigate('/staff/login');
  };

  return (
    <div className="admin-shell">
      <aside className="admin-nav">
        <div className="admin-topline">
          <div className="brand d-flex align-items-center gap-2">
            <span className="brand-mark">
              <img className="logo-img" src="/mpc-logo.png" alt="" width={32} height={32} />
            </span>
            <span>
              {BRAND_NAME}
              <div className="small fw-normal text-white-50">{ROLE_LABELS[profile.role]}</div>
            </span>
          </div>
          <button type="button" className="btn btn-sm btn-outline-light admin-signout-mobile" onClick={handleSignOut}>
            Sign out
          </button>
        </div>
        <nav aria-label="Staff navigation" className="admin-links">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => (isActive ? 'active' : '')}
            >
              <span className="nav-icon" aria-hidden="true">
                {item.icon}
              </span>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto pt-3 border-top border-secondary-subtle small admin-account">
          <div className="text-white-50 mb-2 text-truncate" title={profile.email}>
            {profile.email}
          </div>
          <button
            type="button"
            className="btn btn-sm btn-outline-light w-100"
            onClick={handleSignOut}
          >
            Sign out
          </button>
        </div>
      </aside>
      <main id="main" className="admin-main">
        <div key={location.pathname} className="page-fade">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

export function RequireRole({
  roles,
  children,
}: {
  roles: Array<'SUPER_ADMIN' | 'APPROVAL_ADMIN' | 'VIEW_ONLY_ADMIN'>;
  children: ReactNode;
}) {
  const { profile, status } = useAuth();
  if (status === 'loading') return <div className="p-4">Loading{'\u2026'}</div>;
  if (!profile || !roles.includes(profile.role)) {
    return (
      <div className="container py-5">
        <div className="card-clean p-4">
          <h1 className="h4 fw-bold">Not authorized</h1>
          <p className="text-secondary small mb-3">Your staff role cannot open this page.</p>
          <Link to="/staff" className="btn btn-primary btn-sm">
            Back to overview
          </Link>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
