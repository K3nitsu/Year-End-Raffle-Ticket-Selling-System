# Operations

## Daily checks

1. Dashboard, pending count. Review purchases before their reservation expires.
2. Email delivery page, any `FAILED` job. Read the safe error summary, then retry.
3. Ticket inventory, `available + reserved + sold` must equal 125.

## Reservation policy

- A pending purchase reserves its quantity for `reservation_hours` (1-720, default 24).
- It has no ticket number.
- Approval converts the reservation into permanent numbers in one transaction.
- Rejection releases it immediately.
- Expiry is handled by `expire_reservations()`, which marks the purchase `REJECTED`
  with the reason "Reservation expired before review" and writes an audit event.
- A late approval fails. A Super Admin can renew the reservation first; that
  action re-checks capacity and is audited.

## Email retry

- Approval and rejection insert one row into `email_outbox`
  (`unique (purchase_id, notification_type)`), so a retry cannot queue a second mail.
- `process-email-outbox` claims `PENDING`/`FAILED` jobs under 5 attempts, builds
  the message from the current purchase and ticket rows, and marks `SENT` only
  when Brevo returns a message id.
- A failure never changes the purchase status or the allocated ticket numbers.
- The Super Admin **Retry** button sends one job by id.

## Sales control

`DRAFT` means sales closed. `OPEN` means accepting purchases. `PAUSED` and `CLOSED`
block new submissions on the server (`create_purchase` raises "Ticket sales are
closed"). Pending purchases can still be reviewed and approved while sales are
paused.

## Backup and restore

- Supabase Pro: enable daily backups and PITR. Test a restore into a separate project.
- The private `payment-proofs` bucket is not part of a database backup. Copy it
  with the Storage API or S3 compatibility before a restore, then restore both the
  database and the objects so proof paths stay valid.
- Never run destructive tests against production. Use a separate test project.

## Deploy and rollback

1. `npm run build` must pass locally.
2. Apply migrations in order in a staging project first.
3. Vercel, Deployments, Promote a previous deployment to roll back the frontend.
4. Database migrations are forward-only. Write a new corrective migration; do not
   assume a migration can be rolled back automatically.

## Monitoring

- Edge Function logs: watch `process-email-outbox` and `expire-reservations`.
- Alert on repeated `FAILED` email rows and on storage upload failures.
- Watch for a burst of `PURCHASE_SUBMITTED` audit rows (possible abuse).
- Health check: open `/` and confirm availability loads; open `/staff/login`.

## Data retention

Agree a retention period with the organizer (for example, delete payment proofs
90 days after the draw and anonymize buyer data after the event). The system does
not delete records automatically; keep an audited manual procedure.
