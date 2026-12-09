import { z } from 'zod';
import { PROGRAM, SECTIONS } from './constants';

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const GCASH_REFERENCE_PATTERN = /^[A-Za-z0-9-]{6,32}$/;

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
  section: z.enum(SECTIONS, {
    errorMap: () => ({ message: 'Choose one of the allowed sections' }),
  }),
  quantity: z.coerce
    .number({ invalid_type_error: 'Enter a ticket quantity' })
    .int('Enter a whole number of tickets')
    .min(1, 'Buy at least 1 ticket')
    .max(125, 'You cannot request more than 125 tickets'),
  gcashReference: z
    .string()
    .trim()
    .max(32, 'Reference number is too long')
    .refine((value) => value === '' || GCASH_REFERENCE_PATTERN.test(value), {
      message: 'Use 6-32 letters, numbers or dashes',
    })
    .optional(),
  paymentConfirmed: z.boolean().refine((value) => value === true, {
    message: 'Confirm that you have paid through GCash',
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
    program: PROGRAM,
    section: values.section,
    quantity: values.quantity,
    gcashReference: values.gcashReference ? values.gcashReference.trim().toUpperCase() : null,
  };
}
