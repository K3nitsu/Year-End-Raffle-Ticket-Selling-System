import { Link, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { AdminLayout, PublicLayout, RequireRole } from './components/Layouts';
import { Loading } from './components/UI';
import { useAuth } from './features/auth/AuthProvider';
import { LoginPage } from './features/auth/LoginPage';
import { PurchasePage } from './features/buyer/PurchasePage';
import { PurchaseSuccessPage } from './features/buyer/PurchaseSuccessPage';
import { PurchaseStatusPage } from './features/buyer/PurchaseStatusPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { PurchasesPage } from './features/purchases/PurchasesPage';
import { PurchaseDetailPage } from './features/purchases/PurchaseDetailPage';
import { InventoryPage } from './features/inventory/InventoryPage';
import { StaffPage } from './features/staff/StaffPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { AuditPage } from './features/audit/AuditPage';
import { ComposeEmailPage } from './features/emails/ComposeEmailPage';
import { EmailOutboxPage } from './features/emails/EmailOutboxPage';
import { PrivacyPage, TermsPage } from './features/legal/LegalPages';

function StaffGate() {
  const { status, profile } = useAuth();
  if (status === 'loading') {
    return (
      <div className="container py-5">
        <Loading label={'Checking your session\u2026'} />
      </div>
    );
  }
  if (!profile) return <Navigate to="/staff/login" replace />;
  return <Outlet />;
}

function NotFoundPage() {
  return (
    <div className="container py-5">
      <div className="card-clean p-4">
        <h1 className="h4 fw-bold">Page not found</h1>
        <p className="small text-secondary mb-3">The page you asked for does not exist.</p>
        <Link to="/" className="btn btn-primary btn-sm">
          Go to the raffle page
        </Link>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route
        path="/"
        element={
          <PublicLayout>
            <PurchasePage />
          </PublicLayout>
        }
      />
      <Route
        path="/success"
        element={
          <PublicLayout>
            <PurchaseSuccessPage />
          </PublicLayout>
        }
      />
      <Route
        path="/status"
        element={
          <PublicLayout>
            <PurchaseStatusPage />
          </PublicLayout>
        }
      />
      <Route
        path="/privacy"
        element={
          <PublicLayout>
            <PrivacyPage />
          </PublicLayout>
        }
      />
      <Route
        path="/terms"
        element={
          <PublicLayout>
            <TermsPage />
          </PublicLayout>
        }
      />
      <Route
        path="/staff/login"
        element={
          <PublicLayout>
            <LoginPage />
          </PublicLayout>
        }
      />

      <Route path="/staff" element={<StaffGate />}>
        <Route element={<AdminLayout />}>
          <Route index element={<DashboardPage />} />
          <Route path="purchases" element={<PurchasesPage />} />
          <Route path="purchases/:id" element={<PurchaseDetailPage />} />
          <Route path="inventory" element={<InventoryPage />} />
          <Route
            path="team"
            element={
              <RequireRole roles={['SUPER_ADMIN']}>
                <StaffPage />
              </RequireRole>
            }
          />
          <Route
            path="settings"
            element={
              <RequireRole roles={['SUPER_ADMIN']}>
                <SettingsPage />
              </RequireRole>
            }
          />
          <Route
            path="audit"
            element={
              <RequireRole roles={['SUPER_ADMIN']}>
                <AuditPage />
              </RequireRole>
            }
          />
          <Route
            path="compose-email"
            element={
              <RequireRole roles={['SUPER_ADMIN', 'APPROVAL_ADMIN']}>
                <ComposeEmailPage />
              </RequireRole>
            }
          />
          <Route
            path="emails"
            element={
              <RequireRole roles={['SUPER_ADMIN']}>
                <EmailOutboxPage />
              </RequireRole>
            }
          />
        </Route>
      </Route>

      <Route
        path="*"
        element={
          <PublicLayout>
            <NotFoundPage />
          </PublicLayout>
        }
      />
    </Routes>
  );
}
