# Security model

## Trust boundaries

- The browser holds only the Supabase URL and the **anon** key. Both are public.
- Every privileged action runs in Postgres (`SECURITY DEFINER` functions) or in an
  Edge Function with the service-role key.
- The service-role key and the Brevo API key exist only as Edge Function secrets.
  They are never in `VITE_*` variables, browser code, responses or logs.

## Row Level Security

| Table | anon | authenticated staff | notes |
| --- | --- | --- | --- |
| `staff_profiles` | none | own row; all rows for Super Admin | no write policies |
| `purchases` | none | select for active staff | no insert/update/delete policies |
| `raffle_tickets` | none | select for active staff | written only by `approve_purchase` |
| `raffle_settings` | select | select | writes via `update_raffle_settings` |
| `email_outbox` | none | Super Admin select | written by approval/rejection functions |
| `audit_logs` | none | Super Admin select | append-only; no update/delete policy |
| `storage.objects` (`payment-proofs`) | insert only, dated path, image types | select for active staff | bucket is private |
| `storage.objects` (`raffle-assets`) | select | select; Super Admin insert/update | public bucket for the QR image |

Direct table writes are also revoked from `anon` and `authenticated`.

## Function guards

`fn_require_role()` reads `auth.uid()`, loads `staff_profiles`, and rejects
inactive staff or a wrong role. It is used by approval, rejection, settings,
staff activation, reservation renewal, audit writes and dashboard statistics.
`expire_reservations()` accepts the service role or a Super Admin.

## What a buyer can do

- Call `create_purchase` through the RPC. The function validates all fields,
  checks `sales_status = 'OPEN'`, checks capacity under an advisory lock, stores
  the price snapshot, and returns a one-time status token.
- Upload a single proof file into `payment-proofs` with a dated, image-only path.
- Read `raffle_settings` and the aggregate `get_public_availability` counts.
- Read their own purchase through `get_purchase_status(token)`. The token is 32
  random bytes; only its SHA-256 hash is stored. Email or reference alone is not
  accepted.

A buyer cannot list purchases, read another buyer's record, read proofs, or edit a
submitted purchase.

## Sensitive actions

- Approval locks the purchase row and takes an advisory lock on the ticket range,
  then inserts the lowest free numbers. The unique constraint on `ticket_number`
  is the final guard against duplicates.
- Rejection requires a reason of 5-500 characters and releases the reservation.
- The last active Super Admin cannot be deactivated.
- Staff cannot change their own role: role changes are not exposed through any
  client-facing policy.
- Every sensitive action writes an `audit_logs` row with actor, target and safe
  metadata. Passwords, tokens and API keys are never logged.

## Data protection

- Payment proofs live in a private bucket and are served through 60-second signed
  URLs, created only after a server-side role check.
- Upload names are random UUIDs; the original file name is discarded.
- Buyer email is stored twice: the entered value and a lower-cased form used for
  search and duplicate checks.
- Do not put purchase data in `localStorage`. Only the in-memory router state is
  used for the success page.

## Known gaps and operator duties

- No CAPTCHA. Add one before a high-traffic public launch; the public RPC already
  validates input and enforces capacity.
- Rate limiting is not built in. Use Vercel/Supabase limits or a WAF rule for
  `/rest/v1/rpc/create_purchase` and the storage upload endpoint.
- Enable MFA for Super Admin accounts in Supabase Auth if the plan supports it,
  and set a short session/JWT lifetime.
- Keep a second Super Admin for recovery, and store the recovery procedure
  offline. There is no public recovery endpoint.
