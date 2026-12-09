import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { can } from '../lib/permissions';
import { ROLE_LABELS } from '../lib/constants';
import { useAuth } from '../features/auth/AuthProvider';
import { isSupabaseConfigured } from '../lib/supabase';
import { SetupNotice } from './UI';

export function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="d-flex flex-column min-vh-100">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="public-hero">
        <div className="container py-3 d-flex justify-content-between align-items-center">
          <Link to="/" className="text-white text-decoration-none fw-bold">
            BSCpE Year-End Raffle
          </Link>
          <nav className="d-flex gap-3 small">
            <Link to="/status" className="text-white-50 text-decoration-none">
              Check purchase status
            </Link>
            <Link to="/staff/login" className="text-white-50 text-decoration-none">
              Staff sign in
            </Link>
          </nav>
        </div>
      </header>
      <main id="main" className="flex-grow-1">
        {isSupabaseConfigured ? children : <SetupNotice />}
      </main>
      <footer className="border-top bg-white py-3">
        <div className="container small text-secondary d-flex flex-wrap gap-3 justify-content-between">
          <span>BSCpE Year-End Raffle ticket selling system</span>
          <span>GCash payments are checked by a staff member before approval.</span>
        </div>
      </footer>
    </div>
  );
}

const NAV_ITEMS = [
  { to: '/staff', label: 'Overview', end: true, permission: null },
  { to: '/staff/purchases', label: 'Purchases', end: false, permission: null },
  { to: '/staff/inventory', label: 'Ticket inventory', end: false, permission: null },
  { to: '/staff/settings', label: 'Raffle settings', end: false, permission: 'settings:edit' as const },
  { to: '/staff/team', label: 'Staff accounts', end: false, permission: 'staff:manage' as const },
  { to: '/staff/emails', label: 'Email delivery', end: false, permission: 'email:view' as const },
  { to: '/staff/audit', label: 'Audit log', end: false, permission: 'audit:view' as const },
];

export function AdminLayout() {
  const { profile, signOut } = useAuth();
  const navigate = useNavigate();

  if (!profile) return null;

  const items = NAV_ITEMS.filter((item) => item.permission === null || can(profile.role, item.permission));

  return (
    <div className="admin-shell">
      <aside className="admin-nav">
        <div className="brand">
          BSCpE Raffle
          <div className="small fw-normal text-white-50">{ROLE_LABELS[profile.role]}</div>
        </div>
        <nav aria-label="Staff navigation">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => (isActive ? 'active' : '')}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto pt-3 border-top border-secondary-subtle small">
          <div className="text-white-50 mb-2 text-truncate" title={profile.email}>
            {profile.email}
          </div>
          <button
            type="button"
            className="btn btn-sm btn-outline-light w-100"
            onClick={async () => {
              await signOut();
              navigate('/staff/login');
            }}
          >
            Sign out
          </button>
        </div>
      </aside>
      <main id="main" className="admin-main">
        <Outlet />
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
  if (status === 'loading') return <div className="p-4">Loading\u2026</div>;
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
