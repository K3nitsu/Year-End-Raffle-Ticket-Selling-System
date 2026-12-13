import { useEffect, useRef, useState } from 'react';
import { formatPeso } from '../../lib/pricing';
import { formatDateTime, relativeExpiry } from '../../lib/format';
import { safeProofPath, sniffImageType, validateProofFile } from '../../lib/files';
import { PROOF_BUCKET, safeErrorMessage, supabase } from '../../lib/supabase';
import { readReceipt } from '../../lib/ocr';
import { detectOtherPaymentApp, otherAppMessage } from '../../lib/acceptedApps';
import { formatPaymentReference } from '../../lib/gcashReference';
import { METHOD_LABELS, REFERENCE_LABELS, type PaymentAccount, type PaymentMethod } from '../../lib/paymentMethods';
import { CopyButton } from '../../components/UI';
import type { TopUpResult } from '../../types';

/** How the buyer proved it is their purchase: status link, or reference + email. */
export type PurchaseAccess = { token: string } | { reference: string; email: string };

interface Props {
  access: PurchaseAccess;
  accounts: PaymentAccount[];
  balanceDue: number;
  dueAt: string | null;
  onPaid: (result: TopUpResult) => void;
}

/** Upload the payment receipt for the rest of a short payment. */
export function TopUpForm({ access, accounts, balanceDue, dueAt, onPaid }: Props) {
  const [method, setMethod] = useState<PaymentMethod>(accounts[0]?.method ?? 'GCASH');
  const account = accounts.find((item) => item.method === method) ?? null;
  const refLabel = REFERENCE_LABELS[method];

  // The account list arrives after the page loads.
  useEffect(() => {
    if (accounts.length > 0 && !accounts.some((item) => item.method === method)) setMethod(accounts[0].method);
  }, [accounts, method]);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const readRun = useRef(0);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const choose = async (next: File | null, useMethod: PaymentMethod = method) => {
    const run = ++readRun.current;
    setFile(next);
    setReference(null);
    setAmount(null);
    setError(null);
    if (!next) return;
    const problem = validateProofFile(next);
    if (problem) {
      setError(problem);
      return;
    }
    if (!(await sniffImageType(next))) {
      if (run === readRun.current) setError('This file is not a real JPEG, PNG or WebP image. Upload the screenshot itself.');
      return;
    }
    setReading(true);
    try {
      const result = await readReceipt(next, useMethod);
      if (run !== readRun.current) return;
      const otherApp = result.otherApp ?? detectOtherPaymentApp(result.text);
      if (otherApp) {
        setError(otherAppMessage(otherApp));
      } else if (!result.reference) {
        setError(
          `We could not read the ${REFERENCE_LABELS[useMethod]} in this ${METHOD_LABELS[useMethod]} screenshot. Check the payment app you picked and upload the full receipt, not cropped.`,
        );
      } else if (result.amount === null) {
        setError('We could not read the amount in this screenshot. Upload the full receipt, not cropped.');
      } else {
        setReference(result.reference);
        setAmount(result.amount);
      }
    } catch {
      if (run === readRun.current) setError('Your receipt could not be checked on this device. Try another browser.');
    } finally {
      if (run === readRun.current) setReading(false);
    }
  };

  const submit = async () => {
    if (!file || !reference || amount === null) return;
    const realType = await sniffImageType(file);
    if (!realType) {
      setError('This file is not a real JPEG, PNG or WebP image. Upload the screenshot itself.');
      return;
    }
    setBusy(true);
    setError(null);
    const path = safeProofPath({ name: file.name, size: file.size, type: realType }, crypto.randomUUID());
    const { error: uploadError } = await supabase.storage
      .from(PROOF_BUCKET)
      .upload(path, file, { contentType: realType, upsert: false });
    if (uploadError) {
      setBusy(false);
      setError('The screenshot could not be uploaded. Check your connection, wait a minute and try again.');
      return;
    }
    const receipt = {
      p_gcash_reference: reference,
      p_payment_proof_path: path,
      p_receipt_amount: amount,
      p_payment_method: method,
    };
    const { data, error: rpcError } =
      'token' in access
        ? await supabase.rpc('submit_top_up', { p_token: access.token, ...receipt })
        : await supabase.rpc('submit_top_up_by_reference', {
            p_reference: access.reference,
            p_email: access.email,
            ...receipt,
          });
    setBusy(false);
    if (data && typeof data === 'object' && 'error' in data) {
      setError(String((data as { error: unknown }).error));
      return;
    }
    if (rpcError || !data) {
      setError(safeErrorMessage(rpcError, 'The receipt could not be added. Please try again.'));
      return;
    }
    setFile(null);
    setReference(null);
    setAmount(null);
    onPaid(data as TopUpResult);
  };

  const shortAfter = amount !== null ? Math.round((balanceDue - amount) * 100) / 100 : 0;

  return (
    <div className="topup-card mb-4">
      <h3 className="h6 fw-bold mb-1">Pay the remaining {formatPeso(balanceDue)}</h3>
      <p className="small mb-3">
        Send {formatPeso(balanceDue)} by GCash or Maya, then upload that receipt here
        {dueAt ? (
          <>
            {' '}
            before <strong>{formatDateTime(dueAt)}</strong> ({relativeExpiry(dueAt).toLowerCase()})
          </>
        ) : null}
        . If you don&apos;t, this order is invalid and your email is blocked.
      </p>

      {accounts.length > 1 ? (
        <div className="mb-2">
          <label className="form-label small fw-semibold" htmlFor="topup-method">
            I paid the rest with
          </label>
          <select
            id="topup-method"
            className="form-select"
            value={method}
            onChange={(event) => {
              const next = event.target.value as PaymentMethod;
              setMethod(next);
              if (file) void choose(file, next);
            }}
          >
            {accounts.map((item) => (
              <option key={item.method} value={item.method}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {account ? (
        <div className="copy-row mb-3">
          <div>
            <div className="small">
              {account.numberLabel}
            </div>
            <div className="fw-bold mono">{account.number}</div>
            <div className="small">{account.accountName}</div>
          </div>
          <CopyButton text={account.number.replace(/\s+/g, '')} label="Copy" />
        </div>
      ) : null}

      <label className="form-label small fw-semibold" htmlFor="topup-proof">
        Receipt for the rest
      </label>
      <div className={`dropzone ${error ? 'is-invalid' : ''}`}>
        {preview && !error ? (
          <img src={preview} alt="Preview of your top-up receipt" className="thumb" />
        ) : (
          <span className="icon" aria-hidden="true">
            {'⇧'}
          </span>
        )}
        <div className="small">
          <div className="fw-semibold text-break">{file ? file.name : 'Tap to choose your receipt'}</div>
          <div className="text-secondary">JPEG, PNG or WebP. Maximum 5 MB.</div>
        </div>
        <input
          id="topup-proof"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => void choose(event.target.files?.[0] ?? null)}
        />
      </div>
      {error ? <div className="invalid-feedback d-block">{error}</div> : null}
      {reading ? (
        <div className="ocr-status" role="status">
          <span className="spinner-border spinner-border-sm" aria-hidden="true" />
          <span>Checking your receipt{'…'}</span>
        </div>
      ) : reference && amount !== null && !error ? (
        <div className={`ocr-status ${shortAfter > 0 ? 'warn' : 'ok'}`} role="status">
          <span aria-hidden="true">{shortAfter > 0 ? '!' : '✓'}</span>
          <span>
            {refLabel.charAt(0).toUpperCase() + refLabel.slice(1)} <strong className="mono">{formatPaymentReference(reference, method)}</strong> {'·'} amount{' '}
            <strong>{formatPeso(amount)}</strong>
            {shortAfter > 0
              ? `. You will still owe ${formatPeso(shortAfter)} after this.`
              : shortAfter < 0
                ? `. That is ${formatPeso(-shortAfter)} more than needed: contact the SSC staff for your change.`
                : '. This pays the full balance.'}
          </span>
        </div>
      ) : null}

      <button
        type="button"
        className="btn btn-primary w-100 mt-3"
        disabled={!reference || amount === null || reading || busy || Boolean(error)}
        onClick={() => void submit()}
      >
        {busy ? 'Sending…' : 'Send this receipt'}
      </button>
    </div>
  );
}
