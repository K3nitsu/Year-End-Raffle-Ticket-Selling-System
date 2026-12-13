import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ROLE_LABELS } from '../../lib/constants';
import { staffSchema, type StaffFormValues } from '../../lib/validation';
import { formatDateTime } from '../../lib/format';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import { ConfirmDialog, EmptyState, InlineAlert, Loading } from '../../components/UI';
import type { StaffProfile } from '../../types';

export function StaffPage() {
  const [staff, setStaff] = useState<StaffProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingToggle, setPendingToggle] = useState<StaffProfile | null>(null);
  const [busy, setBusy] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<StaffFormValues>({
    resolver: zodResolver(staffSchema),
    defaultValues: { email: '', fullName: '', role: 'APPROVAL_ADMIN' },
  });

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: queryError } = await supabase
      .from('staff_profiles')
      .select('*')
      .order('created_at', { ascending: false });
    if (queryError) {
      setError(safeErrorMessage(queryError));
    } else {
      setStaff((data as StaffProfile[]) ?? []);
      setError(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createStaff = async (values: StaffFormValues) => {
    setError(null);
    setNotice(null);
    const { data, error: functionError } = await supabase.functions.invoke('create-staff', {
      body: { email: values.email.trim().toLowerCase(), fullName: values.fullName.trim(), role: values.role },
    });
    if (functionError || data?.error) {
      setError(data?.error ?? functionError?.message ?? 'The staff account could not be created.');
      return;
    }
    setNotice(`Invitation sent to ${values.email.trim().toLowerCase()}. The account stays inactive until you activate it.`);
    reset({ email: '', fullName: '', role: 'APPROVAL_ADMIN' });
    void load();
  };

  const toggleActive = async () => {
    if (!pendingToggle) return;
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('set_staff_active', {
      p_staff_id: pendingToggle.id,
      p_active: !pendingToggle.is_active,
    });
    setBusy(false);
    const next = !pendingToggle.is_active;
    setPendingToggle(null);
    if (rpcError) {
      setError(safeErrorMessage(rpcError, 'The staff account could not be changed.'));
      return;
    }
    setNotice(next ? 'Staff account activated.' : 'Staff account deactivated.');
    void load();
  };

  return (
    <>
      <header className="mb-3">
        <h1 className="h3 fw-bold mb-1">Staff accounts</h1>
        <p className="small text-secondary mb-0">
          Only the Super Admin can create or deactivate staff. Staff cannot change their own role.
        </p>
      </header>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}

      <div className="row g-3">
        <div className="col-lg-5">
          <form className="card-clean p-4" onSubmit={handleSubmit(createStaff)} noValidate>
            <h2 className="section-title mb-3">Invite a staff member</h2>
            <div className="mb-3">
              <label className="form-label small fw-semibold" htmlFor="staff-email">
                Email
              </label>
              <input
                id="staff-email"
                type="email"
                className={`form-control ${errors.email ? 'is-invalid' : ''}`}
                {...register('email')}
              />
              {errors.email ? <div className="invalid-feedback d-block">{errors.email.message}</div> : null}
            </div>
            <div className="mb-3">
              <label className="form-label small fw-semibold" htmlFor="staff-name">
                Full name
              </label>
              <input
                id="staff-name"
                className={`form-control ${errors.fullName ? 'is-invalid' : ''}`}
                {...register('fullName')}
              />
              {errors.fullName ? <div className="invalid-feedback d-block">{errors.fullName.message}</div> : null}
            </div>
            <div className="mb-3">
              <label className="form-label small fw-semibold" htmlFor="staff-role">
                Role
              </label>
              <select id="staff-role" className="form-select" {...register('role')}>
                <option value="APPROVAL_ADMIN">{ROLE_LABELS.APPROVAL_ADMIN}</option>
                <option value="VIEW_ONLY_ADMIN">{ROLE_LABELS.VIEW_ONLY_ADMIN}</option>
              </select>
              <div className="form-text">Super Admin accounts cannot be created here.</div>
            </div>
            <button className="btn btn-primary btn-sm" type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Sending invite...' : 'Create and invite'}
            </button>
          </form>
        </div>

        <div className="col-lg-7">
          <div className="card-clean p-3 p-md-4">
            <h2 className="section-title mb-3">Current staff</h2>
            {loading ? <Loading label="Loading staff..." /> : null}
            {!loading && staff.length === 0 ? <EmptyState title="No staff accounts" /> : null}
            {staff.length > 0 ? (
              <div className="table-responsive">
                <table className="table table-stack table-sm align-middle mb-0">
                  <thead>
                    <tr className="small text-secondary">
                      <th scope="col">Name</th>
                      <th scope="col">Role</th>
                      <th scope="col">State</th>
                      <th scope="col">Created</th>
                      <th scope="col" />
                    </tr>
                  </thead>
                  <tbody>
                    {staff.map((member) => (
                      <tr key={member.id}>
                        <td data-label="Name" className="small cell-block">
                          <div className="fw-semibold">{member.full_name || '-'}</div>
                          <div className="text-secondary">{member.email}</div>
                        </td>
                        <td data-label="Role" className="small">{ROLE_LABELS[member.role]}</td>
                        <td data-label="Status" className="small">
                          <span className={`badge ${member.is_active ? 'text-bg-success' : 'text-bg-secondary'}`}>
                            {member.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td data-label="Added" className="small">{formatDateTime(member.created_at)}</td>
                        <td data-label="" className="text-end">
                          <button
                            className="btn btn-outline-secondary btn-sm"
                            onClick={() => setPendingToggle(member)}
                            disabled={!member.is_active && member.role === 'SUPER_ADMIN'}
                          >
                            {member.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {pendingToggle ? (
        <ConfirmDialog
          title={pendingToggle.is_active ? 'Deactivate this account?' : 'Activate this account?'}
          confirmLabel={pendingToggle.is_active ? 'Deactivate' : 'Activate'}
          tone={pendingToggle.is_active ? 'danger' : 'primary'}
          busy={busy}
          onCancel={() => setPendingToggle(null)}
          onConfirm={() => void toggleActive()}
        >
          {pendingToggle.email}. The last active Super Admin cannot be deactivated.
        </ConfirmDialog>
      ) : null}
    </>
  );
}
