import { z } from 'zod';

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Last 4 digits of the GCash reference number. */
export const GCASH_REFERENCE_PATTERN = /^[0-9]{4}$/;

const basePurchaseSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Email address is required')
    .max(254, 'Email address is too long')
    .regex(EMAIL_PATTERN, 'Enter a valid email address'),
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name is required')
    .max(120, 'Full name is too long'),
  quantity: z.coerce
    .number({ invalid_type_error: 'Enter a ticket quantity' })
    .int('Enter a whole number of tickets')
    .min(1, 'Buy at least 1 ticket')
    .max(125, 'You cannot request more than 125 tickets'),
  gcashReference: z
    .string({ required_error: 'Enter the last 4 digits of your GCash reference number' })
    .trim()
    .regex(GCASH_REFERENCE_PATTERN, 'Enter the last 4 digits of your GCash reference number'),
  paymentConfirmed: z.boolean().refine((value) => value === true, {
    message: 'Confirm that you have paid through GCash',
  }),
  termsAccepted: z.boolean().refine((value) => value === true, {
    message: 'Agree to the terms and privacy notice to continue',
  }),
});

export type PurchaseFormValues = z.infer<typeof basePurchaseSchema>;

/** Form schema that also limits the quantity to the tickets still available. */
export function createPurchaseSchema(available: number) {
  const limit = Math.max(0, Math.min(available, 125));
  return basePurchaseSchema.superRefine((value, ctx) => {
    if (value.quantity > limit) {
      ctx.addIssue({
        code: 'custom',
        path: ['quantity'],
        message:
          limit === 0
            ? 'No tickets are available right now'
            : `Only ${limit} ticket${limit === 1 ? '' : 's'} can still be requested`,
      });
    }
  });
}

export const purchaseSchema = createPurchaseSchema(125);

export const loginSchema = z.object({
  email: z.string().trim().min(1, 'Email is required').regex(EMAIL_PATTERN, 'Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

export type LoginFormValues = z.infer<typeof loginSchema>;

export const rejectSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, 'Give a reason of at least 5 characters')
    .max(500, 'Reason is too long'),
});

export type RejectFormValues = z.infer<typeof rejectSchema>;

export const staffSchema = z.object({
  email: z.string().trim().min(1, 'Email is required').regex(EMAIL_PATTERN, 'Enter a valid email address'),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  role: z.enum(['APPROVAL_ADMIN', 'VIEW_ONLY_ADMIN']),
});

export type StaffFormValues = z.infer<typeof staffSchema>;

/** Validates the payload again, exactly as the server does. */
export function normalizePurchasePayload(values: PurchaseFormValues) {
  return {
    email: values.email.trim().toLowerCase(),
    fullName: values.fullName.trim(),
    quantity: values.quantity,
    gcashReference: values.gcashReference.trim(),
  };
}
