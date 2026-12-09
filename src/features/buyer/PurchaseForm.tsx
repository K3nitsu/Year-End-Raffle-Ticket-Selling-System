import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { createPurchaseSchema, normalizePurchasePayload, type PurchaseFormValues } from '../../lib/validation';
import { SECTIONS } from '../../lib/constants';
import { computeTotal, formatPeso } from '../../lib/pricing';
import { safeProofPath, validateProofFile } from '../../lib/files';
import { PROOF_BUCKET, safeErrorMessage, supabase } from '../../lib/supabase';
import type { Availability, CreatePurchaseResult, RaffleSettings } from '../../types';

interface Props {
  settings: RaffleSettings;
  availability: Availability;
  onSubmitted: (result: CreatePurchaseResult) => void;
}

export function PurchaseForm({ settings, availability, onSubmitted }: Props) {
  const schema = useMemo(() => createPurchaseSchema(availability.available), [availability.available]);
  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PurchaseFormValues>({
    resolver: zodResolver(schema) as unknown as Resolver<PurchaseFormValues>,
    defaultValues: {
      email: '',
      fullName: '',
      section: 'Section 1-1',
      quantity: 1,
      gcashReference: '',
      paymentConfirmed: false,
    },
  });

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const idempotencyKey = useRef<string>(crypto.randomUUID());

  const quantity = Number(watch('quantity'));
  const unitPrice = Number(settings.ticket_price) || 0;
  const total = Number.isFinite(quantity) && quantity >= 1 ? computeTotal(unitPrice, quantity) : 0;

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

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
    setFileError(null);

    const payload = normalizePurchasePayload(values);
    const path = safeProofPath(file, crypto.randomUUID());

    const { error: uploadError } = await supabase.storage
      .from(PROOF_BUCKET)
      .upload(path, file, { contentType: file.type, upsert: false });

    if (uploadError) {
      setServerError('The screenshot could not be uploaded. Check your connection and try again.');
      return;
    }

    const { data, error } = await supabase.rpc('create_purchase', {
      p_email: payload.email,
      p_full_name: payload.fullName,
      p_section: payload.section,
      p_quantity: payload.quantity,
      p_gcash_reference: payload.gcashReference,
      p_payment_proof_path: path,
      p_idempotency_key: idempotencyKey.current,
    });

    if (error) {
      setServerError(safeErrorMessage(error));
      await supabase.storage.from(PROOF_BUCKET).remove([path]);
      return;
    }

    const result = data as CreatePurchaseResult;
    reset();
    setFile(null);
    onSubmitted(result);
  };

  return (
    <form className="card-clean p-4" onSubmit={handleSubmit(onSubmit)} noValidate>
      <h2 className="section-title mb-1">Buy your tickets</h2>
      <p className="small text-secondary mb-3">No account needed. Pay through GCash, then upload your receipt.</p>

      {serverError ? (
        <div className="alert alert-danger small py-2" role="alert">
          {serverError}
        </div>
      ) : null}

      <div className="mb-3">
        <label className="form-label small fw-semibold" htmlFor="email">
          Email address
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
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
          className={`form-control ${errors.fullName ? 'is-invalid' : ''}`}
          {...register('fullName')}
        />
        {errors.fullName ? <div className="invalid-feedback d-block">{errors.fullName.message}</div> : null}
      </div>

      <div className="row g-3 mb-3">
        <div className="col-12 col-sm-6">
          <label className="form-label small fw-semibold" htmlFor="program">
            Program
          </label>
          <input id="program" className="form-control" value="BSCpE" readOnly disabled />
          <div className="form-text">Fixed for this raffle.</div>
        </div>
        <div className="col-12 col-sm-6">
          <label className="form-label small fw-semibold" htmlFor="section">
            Section
          </label>
          <select id="section" className={`form-select ${errors.section ? 'is-invalid' : ''}`} {...register('section')}>
            {SECTIONS.map((section) => (
              <option key={section} value={section}>
                {section}
              </option>
            ))}
          </select>
          {errors.section ? <div className="invalid-feedback d-block">{errors.section.message}</div> : null}
        </div>
      </div>

      <div className="mb-3">
        <label className="form-label small fw-semibold" htmlFor="quantity">
          Number of tickets
        </label>
        <input
          id="quantity"
          type="number"
          inputMode="numeric"
          min={1}
          max={Math.max(1, availability.available)}
          step={1}
          className={`form-control ${errors.quantity ? 'is-invalid' : ''}`}
          {...register('quantity')}
        />
        <div className="form-text">{availability.available} ticket(s) can still be requested.</div>
        {errors.quantity ? <div className="invalid-feedback d-block">{errors.quantity.message}</div> : null}
      </div>

      <div className="mb-3">
        <label className="form-label small fw-semibold" htmlFor="gcashReference">
          GCash reference number <span className="text-secondary fw-normal">(optional)</span>
        </label>
        <input
          id="gcashReference"
          type="text"
          className={`form-control ${errors.gcashReference ? 'is-invalid' : ''}`}
          {...register('gcashReference')}
        />
        <div className="form-text">Use the reference shown in your GCash receipt. It helps the reviewer.</div>
        {errors.gcashReference ? <div className="invalid-feedback d-block">{errors.gcashReference.message}</div> : null}
      </div>

      <div className="mb-3">
        <label className="form-label small fw-semibold" htmlFor="proof">
          Payment screenshot
        </label>
        <input
          id="proof"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className={`form-control ${fileError ? 'is-invalid' : ''}`}
          onChange={(event) => {
            const next = event.target.files?.[0] ?? null;
            setFile(next);
            setFileError(next ? validateProofFile(next) : null);
          }}
        />
        <div className="form-text">JPEG, PNG or WebP. Maximum 5 MB.</div>
        {fileError ? <div className="invalid-feedback d-block">{fileError}</div> : null}
        {preview && !fileError ? (
          <img src={preview} alt="Preview of your payment screenshot" className="proof-preview mt-2" />
        ) : null}
      </div>

      <div className="form-check mb-3">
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

      <div className="d-flex flex-wrap gap-2 align-items-center">
        <button type="submit" className="btn btn-primary px-4" disabled={isSubmitting}>
          {isSubmitting ? 'Submitting\u2026' : 'Submit purchase for review'}
        </button>
        <span className="small text-secondary">Total to pay: {formatPeso(total)}</span>
      </div>
      <p className="small text-secondary mt-3 mb-0">
        Your purchase starts as pending. Ticket numbers are given only after a staff member checks your GCash payment.
      </p>
    </form>
  );
}
