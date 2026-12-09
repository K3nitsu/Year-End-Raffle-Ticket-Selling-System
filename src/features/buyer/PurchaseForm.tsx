import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { createPurchaseSchema, normalizePurchasePayload, type PurchaseFormValues } from '../../lib/validation';
import { computeTotal, formatPeso } from '../../lib/pricing';
import { safeProofPath, sniffImageType, validateProofFile } from '../../lib/files';
import { PROOF_BUCKET, safeErrorMessage, supabase } from '../../lib/supabase';
import { readReceiptReference } from '../../lib/ocr';
import { formatGcashReference } from '../../lib/gcashReference';
import type { Availability, CreatePurchaseResult, RaffleSettings } from '../../types';

interface Props {
  settings: RaffleSettings;
  availability: Availability;
  onSubmitted: (result: CreatePurchaseResult) => void;
  /** Called when the server says capacity changed, so the page can refresh counts. */
  onCapacityChanged?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function PurchaseForm({ settings, availability, onSubmitted, onCapacityChanged }: Props) {
  const maxQuantity = Math.max(1, Math.min(availability.available, 125));
  const schema = useMemo(() => createPurchaseSchema(availability.available), [availability.available]);
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PurchaseFormValues>({
    resolver: zodResolver(schema) as unknown as Resolver<PurchaseFormValues>,
    defaultValues: {
      email: '',
      fullName: '',
      quantity: 1,
      paymentConfirmed: false,
      termsAccepted: false,
    },
  });

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const idempotencyKey = useRef<string>(crypto.randomUUID());
  const [reference, setReference] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readProgress, setReadProgress] = useState(0);
  const readRun = useRef(0);

  const rawQuantity = Number(watch('quantity'));
  const quantity = Number.isInteger(rawQuantity) && rawQuantity >= 1 ? rawQuantity : 0;
  const unitPrice = Number(settings.ticket_price) || 0;
  const total = quantity >= 1 ? computeTotal(unitPrice, quantity) : 0;

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const chooseFile = async (next: File | null) => {
    const run = ++readRun.current;
    setFile(next);
    setReference(null);
    setServerError(null);
    const problem = next ? validateProofFile(next) : null;
    setFileError(problem);
    if (!next || problem) return;

    if (!(await sniffImageType(next))) {
      if (run === readRun.current) {
        setFileError('This file is not a real JPEG, PNG or WebP image. Upload the screenshot itself.');
      }
      return;
    }

    setReading(true);
    setReadProgress(0);
    try {
      const result = await readReceiptReference(next, (fraction) => {
        if (run === readRun.current) setReadProgress(fraction);
      });
      if (run !== readRun.current) return;
      if (result.reference) {
        setReference(result.reference);
      } else {
        setFileError(
          'We could not read the GCash Ref No. in this screenshot. Upload the full receipt, not cropped, with the Ref No. clearly visible. If it still fails, you can buy in person at the SSC Office.',
        );
      }
    } catch {
      if (run === readRun.current) {
        setFileError('Your receipt could not be checked on this device. Try again, or use another browser.');
      }
    } finally {
      if (run === readRun.current) setReading(false);
    }
  };

  const stepQuantity = (delta: number) => {
    const base = quantity >= 1 ? quantity : 1;
    const next = Math.min(maxQuantity, Math.max(1, base + delta));
    setValue('quantity', next, { shouldValidate: true, shouldDirty: true });
  };

  const onSubmit = async (values: PurchaseFormValues) => {
    setServerError(null);

    if (!file) {
      setFileError('Upload your GCash payment screenshot.');
      return;
    }
    const problem = validateProofFile(file);
    if (problem) {
      setFileError(problem);
      return;
    }
    if (reading) return;
    if (!reference) {
      setFileError(
        'We could not read the GCash Ref No. in this screenshot. Upload the full receipt, not cropped, with the Ref No. clearly visible.',
      );
      return;
    }
    const realType = await sniffImageType(file);
    if (!realType) {
      setFileError('This file is not a real JPEG, PNG or WebP image. Upload the screenshot itself.');
      return;
    }
    setFileError(null);

    const payload = normalizePurchasePayload(values);
    const path = safeProofPath({ name: file.name, size: file.size, type: realType }, crypto.randomUUID());

    const { error: uploadError } = await supabase.storage
      .from(PROOF_BUCKET)
      .upload(path, file, { contentType: realType, upsert: false });

    if (uploadError) {
      setServerError(
        'The screenshot could not be uploaded. Check your connection, wait a minute and try again.',
      );
      return;
    }

    const { data, error } = await supabase.rpc('create_purchase', {
      p_email: payload.email,
      p_full_name: payload.fullName,
      p_quantity: payload.quantity,
      p_gcash_reference: reference,
      p_payment_proof_path: path,
      p_idempotency_key: idempotencyKey.current,
    });

    if (error) {
      const message = safeErrorMessage(error);
      setServerError(message);
      // The live count changed (someone else reserved tickets): refresh it.
      if (/not enough tickets|sales are closed|not ready/i.test(message)) onCapacityChanged?.();
      return;
    }

    const result = data as CreatePurchaseResult | null;
    if (!result || !result.purchase_reference) {
      setServerError('Your purchase could not be confirmed. Please try again.');
      return;
    }
    reset();
    setFile(null);
    setReference(null);
    onSubmitted(result);
  };

  return (
    <form className="card-clean p-4" onSubmit={handleSubmit(onSubmit)} noValidate>
      <h2 className="section-title mb-1">Buy your tickets</h2>
      <p className="small text-secondary mb-4">No account needed. Pay through GCash, then upload your receipt.</p>

      {serverError ? (
        <div className="alert alert-danger small py-2" role="alert">
          {serverError}
        </div>
      ) : null}

      <p className="form-step">
        <span className="num">1</span>Your details
      </p>

      <div className="mb-3">
        <label className="form-label small fw-semibold" htmlFor="email">
          Email address
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          className={`form-control ${errors.email ? 'is-invalid' : ''}`}
          aria-describedby="email-help"
          {...register('email')}
        />
        <div id="email-help" className="form-text">
          Your ticket confirmation is sent to this address.
        </div>
        {errors.email ? <div className="invalid-feedback d-block">{errors.email.message}</div> : null}
      </div>

      <div className="mb-3">
        <label className="form-label small fw-semibold" htmlFor="fullName">
          Full name
        </label>
        <input
          id="fullName"
          type="text"
          autoComplete="name"
          placeholder="Juan Dela Cruz"
          className={`form-control ${errors.fullName ? 'is-invalid' : ''}`}
          {...register('fullName')}
        />
        {errors.fullName ? <div className="invalid-feedback d-block">{errors.fullName.message}</div> : null}
      </div>

      <div className="form-divider" />

      <p className="form-step">
        <span className="num">2</span>Tickets and payment
      </p>

      <div className="row g-3 align-items-stretch mb-3">
        <div className="col-12 col-sm-6">
          <label className="form-label small fw-semibold" htmlFor="quantity">
            Number of tickets
          </label>
          <div className="qty-stepper input-group">
            <button
              type="button"
              className="btn btn-outline-secondary"
              onClick={() => stepQuantity(-1)}
              disabled={quantity <= 1}
              aria-label="One ticket fewer"
            >
              {'−'}
            </button>
            <input
              id="quantity"
              type="number"
              inputMode="numeric"
              min={1}
              max={maxQuantity}
              step={1}
              className={`form-control ${errors.quantity ? 'is-invalid' : ''}`}
              {...register('quantity')}
            />
            <button
              type="button"
              className="btn btn-outline-secondary"
              onClick={() => stepQuantity(1)}
              disabled={quantity >= maxQuantity}
              aria-label="One ticket more"
            >
              +
            </button>
          </div>
          <div className="form-text">
            {availability.available} ticket{availability.available === 1 ? '' : 's'} can still be requested.
          </div>
          {errors.quantity ? <div className="invalid-feedback d-block">{errors.quantity.message}</div> : null}
        </div>
        <div className="col-12 col-sm-6">
          <div className="order-summary h-100" aria-live="polite">
            <div className="small text-secondary">
              {quantity >= 1 ? `${quantity} × ${formatPeso(unitPrice)}` : 'Enter a quantity'}
            </div>
            <div className="total">{formatPeso(total)}</div>
            <div className="small text-secondary">Send this exact amount by GCash.</div>
          </div>
        </div>
      </div>

      <div className="form-divider" />

      <p className="form-step">
        <span className="num">3</span>Upload your receipt
      </p>

      <div className="mb-3">
        <label className="form-label small fw-semibold" htmlFor="proof">
          Payment screenshot
        </label>
        <div
          className={`dropzone ${dragging ? 'is-dragging' : ''} ${fileError ? 'is-invalid' : ''}`}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void chooseFile(event.dataTransfer.files?.[0] ?? null);
          }}
        >
          {preview && !fileError ? (
            <img src={preview} alt="Preview of your payment screenshot" className="thumb" />
          ) : (
            <span className="icon" aria-hidden="true">
              {'⇧'}
            </span>
          )}
          <div className="small">
            {file ? (
              <>
                <div className="fw-semibold text-break">{file.name}</div>
                <div className="text-secondary">
                  {formatBytes(file.size)} {'·'} click to choose another file
                </div>
              </>
            ) : (
              <>
                <div className="fw-semibold">Click to choose or drag your screenshot here</div>
                <div className="text-secondary">JPEG, PNG or WebP. Maximum 5 MB.</div>
              </>
            )}
          </div>
          <input
            id="proof"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => void chooseFile(event.target.files?.[0] ?? null)}
          />
        </div>
        {fileError ? <div className="invalid-feedback d-block">{fileError}</div> : null}
        {reading ? (
          <div className="ocr-status" role="status">
            <span className="spinner-border spinner-border-sm" aria-hidden="true" />
            <span>
              Checking your receipt for the GCash Ref No.{'\u2026'}
              {readProgress > 0 ? ` ${Math.round(readProgress * 100)}%` : ''}
            </span>
          </div>
        ) : reference && !fileError ? (
          <div className="ocr-status ok" role="status">
            <span aria-hidden="true">{'\u2713'}</span>
            <span>
              GCash Ref No. found: <strong className="mono">{formatGcashReference(reference)}</strong>
            </span>
          </div>
        ) : null}
        <div className="form-text">
          Upload the whole receipt. The Ref No. must be clearly visible. A receipt that was already used cannot be used
          again.
        </div>
      </div>

      <div className="form-check mb-4">
        <input
          className={`form-check-input ${errors.paymentConfirmed ? 'is-invalid' : ''}`}
          type="checkbox"
          id="paymentConfirmed"
          {...register('paymentConfirmed')}
        />
        <label className="form-check-label small" htmlFor="paymentConfirmed">
          I have paid <strong>{formatPeso(total)}</strong> through GCash and uploaded the correct screenshot.
        </label>
        {errors.paymentConfirmed ? (
          <div className="invalid-feedback d-block">{errors.paymentConfirmed.message}</div>
        ) : null}
      </div>

      <div className="form-check mb-4">
        <input
          className={`form-check-input ${errors.termsAccepted ? 'is-invalid' : ''}`}
          type="checkbox"
          id="termsAccepted"
          {...register('termsAccepted')}
        />
        <label className="form-check-label small" htmlFor="termsAccepted">
          I agree to the{' '}
          <Link to="/terms" target="_blank" rel="noopener">
            terms and conditions
          </Link>{' '}
          and the{' '}
          <Link to="/privacy" target="_blank" rel="noopener">
            privacy notice
          </Link>
          .
        </label>
        {errors.termsAccepted ? (
          <div className="invalid-feedback d-block">{errors.termsAccepted.message}</div>
        ) : null}
      </div>

      <button type="submit" className="btn btn-primary btn-lg w-100" disabled={isSubmitting || reading}>
        {isSubmitting ? (
          <>
            <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
            Submitting{'…'}
          </>
        ) : (
          `Submit purchase for review · ${formatPeso(total)}`
        )}
      </button>
      <p className="small text-secondary mt-3 mb-0 text-center">
        Your purchase starts as pending. Ticket numbers are given only after a staff member checks your GCash payment.
      </p>
      <p className="small text-danger mt-2 mb-0 text-center">
        Fake or edited receipts are rejected and the email used is banned from the raffle.
      </p>
    </form>
  );
}
