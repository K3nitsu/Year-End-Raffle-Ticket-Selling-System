import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { createPurchaseSchema, normalizePurchasePayload, type PurchaseFormValues } from '../../lib/validation';
import { computeTotal, formatPeso } from '../../lib/pricing';
import { safeProofPath, sniffImageType, validateProofFile } from '../../lib/files';
import { PROOF_BUCKET, safeErrorMessage, supabase } from '../../lib/supabase';
import { readReceipt } from '../../lib/ocr';
import { detectOtherPaymentApp, otherAppMessage } from '../../lib/acceptedApps';
import { formatPaymentReference } from '../../lib/gcashReference';
import { METHOD_LABELS, REFERENCE_LABELS, type PaymentAccount, type PaymentMethod } from '../../lib/paymentMethods';
import type { Availability, CreatePurchaseResult, RaffleSettings } from '../../types';
import { sendQueuedEmailsNow } from '../../lib/sendEmails';

interface Props {
  settings: RaffleSettings;
  /** Payment accounts the organizers set up. */
  accounts: PaymentAccount[];
  /** The app the buyer pays with. */
  method: PaymentMethod;
  onMethodChange: (method: PaymentMethod) => void;
  availability: Availability;
  onSubmitted: (result: CreatePurchaseResult) => void;
  /** Called when the server says capacity changed, so the page can refresh counts. */
  onCapacityChanged?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function PurchaseForm({ settings, accounts, method, onMethodChange, availability, onSubmitted, onCapacityChanged }: Props) {
  const methodName = METHOD_LABELS[method];
  const refLabel = REFERENCE_LABELS[method];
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
  const errorRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const idempotencyKey = useRef<string>(crypto.randomUUID());
  const [reference, setReference] = useState<string | null>(null);
  const [receiptAmount, setReceiptAmount] = useState<number | null>(null);
  const [otherApp, setOtherApp] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readProgress, setReadProgress] = useState(0);
  const readRun = useRef(0);

  const rawQuantity = Number(watch('quantity'));
  const quantity = Number.isInteger(rawQuantity) && rawQuantity >= 1 ? rawQuantity : 0;
  const unitPrice = Number(settings.ticket_price) || 0;
  const total = quantity >= 1 ? computeTotal(unitPrice, quantity) : 0;
  // Compare in centavos to avoid floating-point surprises.
  const amountMatches = receiptAmount !== null && Math.round(receiptAmount * 100) === Math.round(total * 100);
  const paidQuantity =
    receiptAmount !== null && unitPrice > 0 && Math.round(receiptAmount * 100) % Math.round(unitPrice * 100) === 0
      ? Math.round(receiptAmount * 100) / Math.round(unitPrice * 100)
      : null;
  const canFixQuantity = paidQuantity !== null && paidQuantity >= 1 && paidQuantity <= maxQuantity && paidQuantity !== quantity;
  const paidCents = receiptAmount === null ? 0 : Math.round(receiptAmount * 100);
  const totalCents = Math.round(total * 100);
  const balanceDue = receiptAmount !== null && paidCents < totalCents ? (totalCents - paidCents) / 100 : 0;
  const changeDue = receiptAmount !== null && paidCents > totalCents ? (paidCents - totalCents) / 100 : 0;
  // A receipt must cover at least one ticket.
  const belowOneTicket = receiptAmount !== null && paidCents < Math.min(totalCents, Math.round(unitPrice * 100));
  const topUpHours = availability.reservation_hours || settings.reservation_hours || 24;
  const [shortAck, setShortAck] = useState(false);
  const [shortAckError, setShortAckError] = useState(false);

  // The error sits next to the Send button. Bring it into view so a buyer on a
  // phone sees why the order did not go through.
  useEffect(() => {
    if (!serverError) return;
    errorRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    errorRef.current?.focus?.({ preventScroll: true });
  }, [serverError]);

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
    setReceiptAmount(null);
    setOtherApp(null);
    setServerError(null);
    setShortAck(false);
    setShortAckError(false);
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
      const result = await readReceipt(next, method, (fraction) => {
        if (run === readRun.current) setReadProgress(fraction);
      });
      if (run !== readRun.current) return;
      setOtherApp(result.otherApp ?? detectOtherPaymentApp(result.text));
      if (!result.reference) {
        setFileError(
          `We could not read the ${refLabel} in this ${methodName} screenshot. Check that you picked the right payment app, then upload the full receipt, not cropped, with the ${refLabel} clearly visible. If it still fails, you can buy in person at the SSC Office.`,
        );
      } else if (result.amount === null) {
        setFileError(
          'We could not read the amount in this screenshot. Upload the full receipt, not cropped, with the amount clearly visible. If it still fails, you can buy in person at the SSC Office.',
        );
      } else {
        setReference(result.reference);
        setReceiptAmount(result.amount);
      }
    } catch {
      if (run === readRun.current) {
        setFileError('Your receipt could not be checked on this device. Try again, or use another browser.');
      }
    } finally {
      if (run === readRun.current) setReading(false);
    }
  };

  // The reference looks different on each app: read the receipt again.
  const lastMethod = useRef(method);
  useEffect(() => {
    if (lastMethod.current === method) return;
    lastMethod.current = method;
    if (file) void chooseFile(file);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method]);

  const stepQuantity = (delta: number) => {
    const base = quantity >= 1 ? quantity : 1;
    const next = Math.min(maxQuantity, Math.max(1, base + delta));
    setValue('quantity', next, { shouldValidate: true, shouldDirty: true });
  };

  const onSubmit = async (values: PurchaseFormValues) => {
    setServerError(null);

    if (!file) {
      setFileError(`Upload your ${methodName} payment screenshot.`);
      return;
    }
    const problem = validateProofFile(file);
    if (problem) {
      setFileError(problem);
      return;
    }
    if (reading) return;
    if (fileError) {
      setServerError(fileError);
      return;
    }
    if (!reference || receiptAmount === null) {
      setFileError(
        `We could not read the ${refLabel} and amount in this screenshot. Upload the full receipt, not cropped.`,
      );
      return;
    }
    if (belowOneTicket) {
      setServerError(
        `Your receipt shows ${formatPeso(receiptAmount)}, which is less than the price of one ticket (${formatPeso(unitPrice)}).`,
      );
      return;
    }
    if (balanceDue > 0 && !shortAck) {
      setShortAckError(true);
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
      p_receipt_amount: receiptAmount,
      p_payment_method: method,
      p_payment_proof_path: path,
      p_idempotency_key: idempotencyKey.current,
    });

    if (error) {
      const message = safeErrorMessage(error);
      if (/already used for another purchase/i.test(message)) {
        const reused = `This ${methodName} receipt was already used for another order. Each receipt can be used only once. To buy more raffle tickets, send a new payment and upload that new receipt.`;
        setFileError(reused);
        setServerError(reused);
        return;
      }
      setServerError(message);
      // The live count changed (someone else reserved tickets): refresh it.
      if (/not enough tickets|sales are closed|not ready/i.test(message)) onCapacityChanged?.();
      return;
    }

    sendQueuedEmailsNow();
    const result = data as CreatePurchaseResult | null;
    if (!result || !result.purchase_reference) {
      setServerError('Your purchase could not be confirmed. Please try again.');
      return;
    }
    if (otherApp && result.status_token) {
      // Tell staff to check this one by hand. The order is saved either way.
      await supabase
        .rpc('mark_receipt_app', { p_token: result.status_token, p_app: otherApp })
        .then(
          () => undefined,
          () => undefined,
        );
    }
    reset();
    setFile(null);
    setReference(null);
    setReceiptAmount(null);
    setOtherApp(null);
    setShortAck(false);
    onSubmitted(result);
  };

  return (
    <form className="card-clean p-4" onSubmit={handleSubmit(onSubmit)} noValidate>
      <h2 className="section-title mb-1">Buy your raffle tickets</h2>
      <p className="small text-secondary mb-2">No account needed. Pay, then upload your receipt.</p>
      <p className="accepted-apps mb-4">
        <span aria-hidden="true">{'\u2713'}</span> Pay with <strong>GCash</strong> or <strong>Maya</strong> for the fastest check
      </p>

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
          We send your raffle ticket numbers here.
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
        <span className="num">2</span>Raffle tickets and payment
      </p>

      <div className="row g-3 align-items-stretch mb-3">
        <div className="col-12 col-sm-6">
          <label className="form-label small fw-semibold" htmlFor="quantity">
            Number of raffle tickets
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
            {availability.available} ticket{availability.available === 1 ? '' : 's'} left.
          </div>
          {errors.quantity ? <div className="invalid-feedback d-block">{errors.quantity.message}</div> : null}
        </div>
        <div className="col-12 col-sm-6">
          <div className="order-summary h-100" aria-live="polite">
            <div className="small text-secondary">
              {quantity >= 1 ? `${quantity} × ${formatPeso(unitPrice)}` : 'Enter a quantity'}
            </div>
            <div className="total">{formatPeso(total)}</div>
            <div className="small text-secondary">Send this exact amount by GCash or Maya.</div>
          </div>
        </div>
      </div>

      <div className="form-divider" />

      <p className="form-step">
        <span className="num">3</span>Upload your receipt
      </p>

      {accounts.length > 1 ? (
        <div className="mb-3">
          <label className="form-label small fw-semibold" htmlFor="method">
            I paid with
          </label>
          <select
            id="method"
            className="form-select"
            value={method}
            onChange={(event) => onMethodChange(event.target.value as PaymentMethod)}
          >
            {accounts.map((item) => (
              <option key={item.method} value={item.method}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div className="mb-3">
        <label className="form-label small fw-semibold" htmlFor="proof">
          {methodName} receipt screenshot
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
                  {formatBytes(file.size)} {'·'} tap to change
                </div>
              </>
            ) : (
              <>
                <div className="fw-semibold">Tap to choose your receipt</div>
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
              Reading your receipt{'\u2026'}
              {readProgress > 0 ? ` ${Math.round(readProgress * 100)}%` : ''}
            </span>
          </div>
        ) : reference && receiptAmount !== null && !fileError ? (
          <>
            <div className="ocr-status ok" role="status">
              <span aria-hidden="true">{'\u2713'}</span>
              <span>
                {otherApp ?? methodName} {refLabel} found:{' '}
                <strong className="mono">{formatPaymentReference(reference, method)}</strong>
              </span>
            </div>
            {amountMatches ? (
              <div className="ocr-status ok" role="status">
                <span aria-hidden="true">{'\u2713'}</span>
                <span>
                  Amount paid: <strong>{formatPeso(receiptAmount)}</strong> {'\u00b7'} matches {quantity} ticket(s)
                </span>
              </div>
            ) : belowOneTicket ? (
              <div className="ocr-status bad" role="alert">
                <span aria-hidden="true">{'\u2715'}</span>
                <span>
                  You paid <strong>{formatPeso(receiptAmount)}</strong>. One raffle ticket is {formatPeso(unitPrice)}. Pay at
                  least that, then upload the new receipt.
                </span>
              </div>
            ) : balanceDue > 0 ? (
              <div className="ocr-status warn" role="alert">
                <span aria-hidden="true">!</span>
                <span>
                  You paid <strong>{formatPeso(receiptAmount)}</strong> of <strong>{formatPeso(total)}</strong>. You
                  still owe <strong>{formatPeso(balanceDue)}</strong>.
                  {canFixQuantity ? (
                    <>
                      {' '}
                      <button
                        type="button"
                        className="btn btn-sm btn-light ms-1"
                        onClick={() => setValue('quantity', paidQuantity, { shouldValidate: true, shouldDirty: true })}
                      >
                        Buy {paidQuantity} raffle ticket(s) instead
                      </button>
                    </>
                  ) : null}
                  <span className="d-block mt-1">
                    {canFixQuantity ? 'Or send it now ' : 'Send it now '}and pay the rest within {topUpHours} hour
                    {topUpHours === 1 ? '' : 's'}.
                  </span>
                </span>
              </div>
            ) : (
              <div className="ocr-status warn" role="status">
                <span aria-hidden="true">!</span>
                <span>
                  You paid <strong>{formatPeso(changeDue)}</strong> extra. You can still send this order. Ask SSC
                  staff for your change.
                  {canFixQuantity ? (
                    <>
                      {' '}
                      <button
                        type="button"
                        className="btn btn-sm btn-light ms-1"
                        onClick={() => setValue('quantity', paidQuantity, { shouldValidate: true, shouldDirty: true })}
                      >
                        Buy {paidQuantity} raffle ticket(s) instead
                      </button>
                    </>
                  ) : null}
                </span>
              </div>
            )}
          </>
        ) : null}
        {otherApp && !reading && !fileError ? (
          <div className="ocr-status warn" role="status">
            <span aria-hidden="true">!</span>
            <span>{otherAppMessage(otherApp)}</span>
          </div>
        ) : null}
        <div className="form-text">
          GCash or Maya receipts are checked fastest. Show the whole receipt, with the Ref No. and amount clear. Each receipt can be used once.
        </div>
      </div>

      {balanceDue > 0 && !belowOneTicket ? (
        <div className="form-check mb-3 short-ack">
          <input
            className={`form-check-input ${shortAckError ? 'is-invalid' : ''}`}
            type="checkbox"
            id="shortAck"
            checked={shortAck}
            onChange={(event) => {
              setShortAck(event.target.checked);
              if (event.target.checked) setShortAckError(false);
            }}
          />
          <label className="form-check-label small" htmlFor="shortAck">
            I will pay the other <strong>{formatPeso(balanceDue)}</strong> within {topUpHours} hour
            {topUpHours === 1 ? '' : 's'}. If I don&apos;t, this order is invalid and my email is blocked.
          </label>
          {shortAckError ? (
            <div className="invalid-feedback d-block">Tick this box to continue.</div>
          ) : null}
        </div>
      ) : null}

      <div className="form-check mb-4">
        <input
          className={`form-check-input ${errors.paymentConfirmed ? 'is-invalid' : ''}`}
          type="checkbox"
          id="paymentConfirmed"
          {...register('paymentConfirmed')}
        />
        <label className="form-check-label small" htmlFor="paymentConfirmed">
          I paid <strong>{formatPeso(receiptAmount ?? total)}</strong> with {methodName} and this is my receipt.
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
            terms
          </Link>{' '}
          and{' '}
          <Link to="/privacy" target="_blank" rel="noopener">
            privacy notice
          </Link>
          .
        </label>
        {errors.termsAccepted ? (
          <div className="invalid-feedback d-block">{errors.termsAccepted.message}</div>
        ) : null}
      </div>

      {serverError ? (
        <div ref={errorRef} tabIndex={-1} className="alert alert-danger small py-2" role="alert">
          <strong className="d-block">Your order was not sent.</strong>
          {serverError}
        </div>
      ) : null}

      <button type="submit" className="btn btn-primary btn-lg w-100" disabled={isSubmitting || reading || belowOneTicket}>
        {isSubmitting ? (
          <>
            <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
            Sending{'…'}
          </>
        ) : balanceDue > 0 ? (
          `Send order (${formatPeso(balanceDue)} still owed)`
        ) : (
          `Send order · ${formatPeso(total)}`
        )}
      </button>
      <p className="small text-secondary mt-3 mb-0 text-center">
        You get your raffle ticket numbers by email after we check your payment. Fake receipts get your email blocked.
      </p>
    </form>
  );
}
