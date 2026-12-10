import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { formatPeso } from '../../lib/pricing';
import { CapacityBar, EmptyState, InlineAlert, Loading, StatCard } from '../../components/UI';
import { useAuth } from '../auth/AuthProvider';
import { can } from '../../lib/permissions';
import type { DashboardStats } from '../../types';

export function DashboardPage() {
  const { profile } = useAuth();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: rpcError } = await supabase.rpc('get_dashboard_stats');
    if (rpcError) {
      setError(safeErrorMessage(rpcError));
    } else {
      setStats(data as DashboardStats);
      setError(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <header className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
        <div>
          <h1 className="h3 fw-bold mb-1">Overview</h1>
          <p className="small text-secondary mb-0">Live counts from the raffle database.</p>
        </div>
        <button className="btn btn-outline-secondary btn-sm" type="button" onClick={() => void load()}>
          Refresh
        </button>
      </header>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {loading ? <Loading label={'Loading statistics\u2026'} /> : null}

      {stats ? (
        <>
          <div className="card-clean p-3 p-sm-4 mb-3">
            <div className="overview-top mb-3">
              <div className="overview-block">
                <div className="stat-label small text-uppercase text-secondary fw-semibold">Tickets sold</div>
                <div className="d-flex align-items-baseline flex-wrap column-gap-2">
                  <span className="display-6 fw-bold lh-1">{stats.sold}</span>
                  <span className="text-secondary">of {stats.capacity}</span>
                  <span className="badge text-bg-light border">
                    {Math.round((stats.sold / Math.max(1, stats.capacity)) * 100)}%
                  </span>
                </div>
              </div>
              <div className="overview-block overview-sales">
                <div className="stat-label small text-uppercase text-secondary fw-semibold">Total sales</div>
                <div className="overview-amount fw-bold" style={{ color: 'var(--brand)' }}>
                  {formatPeso(stats.approved_sales)}
                </div>
                {stats.in_person_sales != null ? (
                  <div className="overview-split small text-secondary">
                    <span>Online {formatPeso(stats.online_sales ?? 0)}</span>
                    <span>In person {formatPeso(stats.in_person_sales)}</span>
                  </div>
                ) : null}
              </div>
            </div>
            <CapacityBar sold={stats.sold} reserved={stats.reserved} capacity={stats.capacity} />
          </div>

          {stats.pending_expired ? (
            <InlineAlert tone="warning">
              {stats.pending_expired} pending purchase{stats.pending_expired === 1 ? ' has' : 's have'} an expired
              reservation. Reject {stats.pending_expired === 1 ? 'it' : 'them'} or ask a Super Admin to renew before
              approving.
            </InlineAlert>
          ) : null}

          <div className="row g-3 mb-4">
            <div className="col-6 col-lg-3">
              <StatCard accent="gold" label="Pending review" value={stats.pending} hint="Needs a staff decision" />
            </div>
            <div className="col-6 col-lg-3">
              <StatCard
                accent="blue"
                label="Reserved"
                value={stats.reserved}
                hint="Raffle tickets held for pending orders"
              />
            </div>
            <div className="col-6 col-lg-3">
              <StatCard accent="slate" label="Available" value={stats.available} hint="Can still be requested" />
            </div>
            <div className="col-6 col-lg-3">
              <StatCard
                accent="green"
                label="Purchases"
                value={stats.total_submissions}
                hint={`${stats.approved} approved \u00b7 ${stats.rejected} rejected`}
              />
            </div>
          </div>

          <div className="row g-3">
            <div className="col-lg-7">
              <div className="card-clean p-4 h-100">
                <h2 className="section-title mb-2">What needs attention</h2>
                {stats.pending === 0 ? (
                  <EmptyState title="No pending purchases" hint="New orders show up here." />
                ) : (
                  <p className="small text-secondary mb-3">
                    {stats.pending} purchase{stats.pending === 1 ? '' : 's'} waiting for review. Check them before they
                    expire.
                  </p>
                )}
                {can(profile?.role, 'purchase:review') ? (
                  <Link to="/staff/purchases?status=PENDING" className="btn btn-primary btn-sm">
                    Open pending queue
                  </Link>
                ) : (
                  <Link to="/staff/purchases" className="btn btn-outline-secondary btn-sm">
                    View records
                  </Link>
                )}
              </div>
            </div>
            <div className="col-lg-5">
              <div className="card-clean p-4 h-100">
                <h2 className="section-title mb-2">Ticket inventory</h2>
                <p className="small text-secondary mb-3">
                  Capacity is fixed at 125 tickets, numbers 751 to 875. Available + reserved + sold always equals 125.
                </p>
                <Link to="/staff/inventory" className="btn btn-outline-secondary btn-sm">
                  Open ticket inventory
                </Link>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}
