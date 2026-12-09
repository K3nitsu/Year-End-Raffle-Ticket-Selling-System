import { useCallback, useEffect, useState } from 'react';
import { ASSET_BUCKET, publicAssetUrl, safeErrorMessage, supabase } from '../../lib/supabase';
import { formatDateTime } from '../../lib/format';
import { ConfirmDialog, InlineAlert, Loading } from '../../components/UI';
import type { SalesStatus } from '../../lib/constants';
import type { RaffleSettings } from '../../types';

type FormState = {
  raffle_title: string;
  raffle_description: string;
  terms_text: string;
  prize_details: string;
  draw_at: string;
  organizer_contact_email: string;
  gcash_number: string;
  gcash_account_name: string;
  maya_number: string;
  maya_account_name: string;
  bank_name: string;
  bank_account_number: string;
  bank_account_name: string;
  payment_instructions: string;
  ticket_price: string;
  reservation_hours: string;
  send_rejection_emails: boolean;
  allow_viewer_proof_access: boolean;
};

const EMPTY: FormState = {
  raffle_title: '',
  raffle_description: '',
  terms_text: '',
  prize_details: '',
  draw_at: '',
  organizer_contact_email: '',
  gcash_number: '',
  gcash_account_name: '',
  maya_number: '',
  maya_account_name: '',
  bank_name: '',
  bank_account_number: '',
  bank_account_name: '',
  payment_instructions: '',
  ticket_price: '0',
  reservation_hours: '24',
  send_rejection_emails: true,
  allow_viewer_proof_access: false,
};

type QrKey = 'gcash' | 'maya' | 'bank';
const QR_LABELS: Record<QrKey, string> = { gcash: 'GCash', maya: 'Maya', bank: 'bank' };

function toLocalInput(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function SettingsPage() {
  const [settings, setSettings] = useState<RaffleSettings | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [qrFiles, setQrFiles] = useState<Partial<Record<QrKey, File>>>({});
  const [pendingSales, setPendingSales] = useState<SalesStatus | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: queryError } = await supabase.from('raffle_settings').select('*').eq('id', 1).maybeSingle();
    if (queryError || !data) {
      setError(safeErrorMessage(queryError, 'Settings could not be loaded.'));
    } else {
      const row = data as RaffleSettings;
      setSettings(row);
      setForm({
        raffle_title: row.raffle_title,
        raffle_description: row.raffle_description,
        terms_text: row.terms_text,
        prize_details: row.prize_details,
        draw_at: toLocalInput(row.draw_at),
        organizer_contact_email: row.organizer_contact_email,
        gcash_number: row.gcash_number,
        gcash_account_name: row.gcash_account_name,
        maya_number: row.maya_number ?? '',
        maya_account_name: row.maya_account_name ?? '',
        bank_name: row.bank_name ?? '',
        bank_account_number: row.bank_account_number ?? '',
        bank_account_name: row.bank_account_name ?? '',
        payment_instructions: row.payment_instructions,
        ticket_price: String(row.ticket_price ?? 0),
        reservation_hours: String(row.reservation_hours ?? 24),
        send_rejection_emails: row.send_rejection_emails,
        allow_viewer_proof_access: row.allow_viewer_proof_access,
      });
      setError(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = (values: Partial<FormState>) => setForm((current) => ({ ...current, ...values }));

  const save = async () => {
    setError(null);
    setNotice(null);

    // An empty number field becomes Number('') = 0, which silently set the price
    // to PHP 0.00. Validate before anything is uploaded or saved.
    const price = form.ticket_price.trim() === '' ? Number.NaN : Number(form.ticket_price);
    const hours = form.reservation_hours.trim() === '' ? Number.NaN : Number(form.reservation_hours);
    if (!Number.isFinite(price) || price < 0 || Math.round(price * 100) !== price * 100) {
      setError('Enter a ticket price of 0 or more, with at most two decimal places.');
      return;
    }
    if (!Number.isInteger(hours) || hours < 1 || hours > 720) {
      setError('Reservation hold must be a whole number of hours from 1 to 720.');
      return;
    }
    const anyAccount = [form.gcash_number, form.maya_number, form.bank_account_number].some((value) => value.trim());
    if (settings?.sales_status === 'OPEN' && (price <= 0 || !anyAccount)) {
      setError('Sales are open, so the ticket price must be above 0 and at least one payment account (GCash, Maya or bank) must be set.');
      return;
    }
    if (form.organizer_contact_email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.organizer_contact_email.trim())) {
      setError('Enter a valid organizer contact email, or leave it empty.');
      return;
    }

    setBusy(true);

    for (const key of Object.keys(qrFiles) as QrKey[]) {
      const qrFile = qrFiles[key];
      if (!qrFile) continue;
      const extension = qrFile.type === 'image/png' ? 'png' : qrFile.type === 'image/webp' ? 'webp' : 'jpg';
      const path = `${key}-qr-${Date.now()}.${extension}`;
      const { error: uploadError } = await supabase.storage.from(ASSET_BUCKET).upload(path, qrFile, { upsert: true });
      if (uploadError) {
        setBusy(false);
        setError(`The ${QR_LABELS[key]} QR image could not be uploaded.`);
        return;
      }
      const { error: qrError } = await supabase.rpc('update_raffle_settings', { p_patch: { [`${key}_qr_path`]: path } });
      if (qrError) {
        setBusy(false);
        setError(safeErrorMessage(qrError));
        return;
      }
    }
    setQrFiles({});

    const { error: rpcError } = await supabase.rpc('update_raffle_settings', {
      p_patch: {
        raffle_title: form.raffle_title,
        raffle_description: form.raffle_description,
        terms_text: form.terms_text,
        prize_details: form.prize_details,
        draw_at: form.draw_at ? new Date(form.draw_at).toISOString() : '',
        organizer_contact_email: form.organizer_contact_email,
        gcash_number: form.gcash_number,
        gcash_account_name: form.gcash_account_name,
        maya_number: form.maya_number,
        maya_account_name: form.maya_account_name,
        bank_name: form.bank_name,
        bank_account_number: form.bank_account_number,
        bank_account_name: form.bank_account_name,
        payment_instructions: form.payment_instructions,
        ticket_price: price,
        reservation_hours: hours,
        send_rejection_emails: form.send_rejection_emails,
        allow_viewer_proof_access: form.allow_viewer_proof_access,
      },
    });
    setBusy(false);
    if (rpcError) {
      setError(safeErrorMessage(rpcError, 'The settings could not be saved.'));
      return;
    }
    setNotice('Settings saved.');
    void load();
  };

  const changeSalesStatus = async () => {
    if (!pendingSales) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('update_raffle_settings', { p_patch: { sales_status: pendingSales } });
    setBusy(false);
    setPendingSales(null);
    if (rpcError) {
      setError(safeErrorMessage(rpcError));
      return;
    }
    setNotice(`Sales status is now ${pendingSales}.`);
    void load();
  };

  if (loading) return <Loading label="Loading settings..." />;

  const qrUrls: Record<QrKey, string | null> = {
    gcash: publicAssetUrl(settings?.gcash_qr_path),
    maya: publicAssetUrl(settings?.maya_qr_path),
    bank: publicAssetUrl(settings?.bank_qr_path),
  };
  const qrInput = (key: QrKey) => (
    <>
      <div className="mb-2">
        <label className="form-label small fw-semibold" htmlFor={`${key}-qr`}>
          {QR_LABELS[key]} QR image (replace)
        </label>
        <input
          id={`${key}-qr`}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="form-control"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            setQrFiles((current) => ({ ...current, [key]: picked }));
          }}
        />
      </div>
      {qrUrls[key] ? (
        <img src={qrUrls[key] ?? ''} alt={`Current ${QR_LABELS[key]} QR code`} className="proof-preview" />
      ) : (
        <p className="small text-secondary mb-0">No QR image set.</p>
      )}
    </>
  );
  const field = (id: string, label: string, key: keyof FormState, hint?: string) => (
    <div className="mb-3">
      <label className="form-label small fw-semibold" htmlFor={id}>
        {label}
      </label>
      <input id={id} className="form-control" value={String(form[key])} onChange={(e) => patch({ [key]: e.target.value } as Partial<FormState>)} />
      {hint ? <div className="form-text">{hint}</div> : null}
    </div>
  );

  return (
    <>
      <header className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 className="h3 fw-bold mb-1">Raffle settings</h1>
          <p className="small text-secondary mb-0">
            Last updated {formatDateTime(settings?.updated_at)}. Ticket numbers are fixed at 751 to 875.
          </p>
        </div>
        <span className="badge text-bg-dark">Sales: {settings?.sales_status ?? '-'}</span>
      </header>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}

      <div className="row g-3">
        <div className="col-lg-7">
          <div className="card-clean p-4 mb-3">
            <h2 className="section-title mb-3">Raffle information</h2>
            <div className="mb-3">
              <label className="form-label small fw-semibold" htmlFor="title">
                Raffle title
              </label>
              <input id="title" className="form-control" value={form.raffle_title} onChange={(e) => patch({ raffle_title: e.target.value })} />
            </div>
            <div className="mb-3">
              <label className="form-label small fw-semibold" htmlFor="description">
                Short description
              </label>
              <textarea id="description" rows={2} className="form-control" value={form.raffle_description} onChange={(e) => patch({ raffle_description: e.target.value })} />
            </div>
            <div className="mb-3">
              <label className="form-label small fw-semibold" htmlFor="prizes">
                Prize details
              </label>
              <textarea id="prizes" rows={3} className="form-control" value={form.prize_details} onChange={(e) => patch({ prize_details: e.target.value })} />
            </div>
            <div className="mb-3">
              <label className="form-label small fw-semibold" htmlFor="terms">
                Terms, eligibility and draw details
              </label>
              <textarea id="terms" rows={5} className="form-control" value={form.terms_text} onChange={(e) => patch({ terms_text: e.target.value })} />
              <div className="form-text">Publish only details the organizers have confirmed.</div>
            </div>
            <div className="row g-3">
              <div className="col-sm-6">
                <label className="form-label small fw-semibold" htmlFor="draw">
                  Draw date and time
                </label>
                <input id="draw" type="datetime-local" className="form-control" value={form.draw_at} onChange={(e) => patch({ draw_at: e.target.value })} />
              </div>
              <div className="col-sm-6">
                <label className="form-label small fw-semibold" htmlFor="contact">
                  Organizer contact email
                </label>
                <input id="contact" type="email" className="form-control" value={form.organizer_contact_email} onChange={(e) => patch({ organizer_contact_email: e.target.value })} />
              </div>
            </div>
          </div>

          <div className="card-clean p-4">
            <h2 className="section-title mb-3">Price and reservation</h2>
            <div className="row g-3">
              <div className="col-sm-6">
                <label className="form-label small fw-semibold" htmlFor="price">
                  Price per ticket (PHP)
                </label>
                <input id="price" type="number" min={0} step="0.01" className="form-control" value={form.ticket_price} onChange={(e) => patch({ ticket_price: e.target.value })} />
              </div>
              <div className="col-sm-6">
                <label className="form-label small fw-semibold" htmlFor="hold">
                  Reservation hold (hours)
                </label>
                <input id="hold" type="number" min={1} max={720} className="form-control" value={form.reservation_hours} onChange={(e) => patch({ reservation_hours: e.target.value })} />
              </div>
            </div>
            <div className="form-check mt-3">
              <input id="rejection-emails" type="checkbox" className="form-check-input" checked={form.send_rejection_emails} onChange={(e) => patch({ send_rejection_emails: e.target.checked })} />
              <label className="form-check-label small" htmlFor="rejection-emails">
                Send rejection emails to buyers
              </label>
            </div>
            <div className="form-check">
              <input id="viewer-proof" type="checkbox" className="form-check-input" checked={form.allow_viewer_proof_access} onChange={(e) => patch({ allow_viewer_proof_access: e.target.checked })} />
              <label className="form-check-label small" htmlFor="viewer-proof">
                Allow the records viewer to open payment proof (default: no)
              </label>
            </div>
          </div>
        </div>

        <div className="col-lg-5">
          <div className="card-clean p-4 mb-3">
            <h2 className="section-title mb-1">Payment accounts</h2>
            <p className="small text-secondary mb-3">
              Buyers see only the accounts with a number filled in. Leave a number empty to turn that method off. Use QR
              codes with no fixed amount.
            </p>
            <h3 className="h6 fw-bold">GCash</h3>
            {field('gcash-number', 'GCash number', 'gcash_number')}
            {field('gcash-name', 'Account name', 'gcash_account_name')}
            {qrInput('gcash')}
            <hr />
            <h3 className="h6 fw-bold">Maya</h3>
            {field('maya-number', 'Maya number', 'maya_number')}
            {field('maya-name', 'Account name', 'maya_account_name')}
            {qrInput('maya')}
            <hr />
            <h3 className="h6 fw-bold">Bank transfer (InstaPay)</h3>
            {field('bank-name', 'Bank', 'bank_name', 'For example BPI, BDO, Landbank.')}
            {field('bank-number', 'Account number', 'bank_account_number')}
            {field('bank-account-name', 'Account name', 'bank_account_name')}
            {qrInput('bank')}
            <hr />
            <div className="mb-0">
              <label className="form-label small fw-semibold" htmlFor="instructions">
                Payment instructions
              </label>
              <textarea id="instructions" rows={3} className="form-control" value={form.payment_instructions} onChange={(e) => patch({ payment_instructions: e.target.value })} />
            </div>
          </div>

          <div className="card-clean p-4">
            <h2 className="section-title mb-2">Sales control</h2>
            <p className="small text-secondary">
              Pausing or closing sales blocks new submissions on the server. Pending purchases can still be reviewed.
            </p>
            <div className="d-flex flex-wrap gap-2">
              <button className="btn btn-success btn-sm" disabled={busy || settings?.sales_status === 'OPEN'} onClick={() => setPendingSales('OPEN')}>
                Open sales
              </button>
              <button className="btn btn-outline-warning btn-sm" disabled={busy || settings?.sales_status === 'PAUSED'} onClick={() => setPendingSales('PAUSED')}>
                Pause sales
              </button>
              <button className="btn btn-outline-danger btn-sm" disabled={busy || settings?.sales_status === 'CLOSED'} onClick={() => setPendingSales('CLOSED')}>
                Close sales
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="d-flex gap-2 mt-4">
        <button className="btn btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving...' : 'Save settings'}
        </button>
        <button className="btn btn-outline-secondary" onClick={() => void load()} disabled={busy}>
          Discard changes
        </button>
      </div>

      {pendingSales ? (
        <ConfirmDialog
          title={`Set sales status to ${pendingSales}?`}
          confirmLabel="Confirm"
          tone={pendingSales === 'CLOSED' ? 'danger' : 'primary'}
          busy={busy}
          onCancel={() => setPendingSales(null)}
          onConfirm={() => void changeSalesStatus()}
        >
          {pendingSales === 'OPEN'
            ? 'The public purchase form starts accepting new requests.'
            : 'New requests are blocked. Existing pending purchases keep their reservation until it expires.'}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
