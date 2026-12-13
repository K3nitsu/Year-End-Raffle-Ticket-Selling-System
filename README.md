# MPC Year-End Convocation 2026 — Raffle Ticket Selling System

A raffle ticket selling website. Buyers do **not** create an account. They enter their
details, choose a section and quantity, pay through the GCash QR/number shown on the
page, and upload a screenshot of the payment. Staff review each purchase by hand.
Ticket numbers are assigned only after approval, and only from the fixed range
**751-875 (125 tickets)**.

Stack: Vite, React, TypeScript, React Router, Bootstrap 5, React Hook Form, Zod,
Supabase (Postgres, Auth, Storage, Edge Functions), Brevo.

---

## 1. What is implemented

**Public pages**
- Raffle page with live availability, price, GCash QR/number, total amount, terms and draw details.
- Purchase form (open to anyone): email, full name, quantity,
  optional GCash reference, payment screenshot (JPEG/PNG/WebP, max 5 MB), payment confirmation.
- Pending confirmation page with purchase reference and a private status link.
- Status lookup page that needs the secret token, never just an email or reference.

**Staff dashboard (Supabase Auth, no public staff sign-up)**
- Overview cards computed from the database.
- Purchase list: search (name, email, reference, GCash ref), filters (status, section),
  sorting, pagination, CSV export.
- Purchase detail: buyer data, expected amount, duplicate GCash reference warning,
  signed-URL payment proof, confirm-then-approve, reject-with-reason.
- Ticket inventory: all 125 numbers with state, sold numbers with references.
- Super Admin: staff invitations, raffle settings, GCash asset upload, sales
  pause/close, audit log, email delivery + retry.

**Server side**
- Postgres schema with constraints, RLS on every exposed table, views and RPCs.
- Atomic approval: advisory lock, lowest-free-number allocation, unique constraint,
  status update, email queue insert and audit event in one transaction.
- Reservations: a pending purchase holds capacity for a configurable window
  (default 24 hours), gets no ticket number, and releases on rejection or expiry.
- Edge Functions: `get-payment-proof-url`, `create-staff`, `process-email-outbox`,
  `expire-reservations`.
- Brevo email outbox with attempt counts, safe error summaries and idempotent jobs.

---

## 2. Project structure

```
src/
  components/       shared UI, layouts, route guards
  features/
    auth/           AuthProvider, staff login
    buyer/          purchase page, form, success, status lookup
    dashboard/      overview
    purchases/      list, detail, CSV
    inventory/      ticket grid
    staff/          staff invitations and activation
    settings/       raffle and GCash settings, sales control
    audit/          audit log
    emails/         email outbox and retry
  lib/              validation, pricing, tickets, permissions, files, format
  styles/
supabase/
  migrations/       0001 schema, 0002 RLS, 0003 functions, 0004 storage, 0005 logic fixes
  apply_all.sql     every migration + seed in one file (generated: npm run db:bundle)
  functions/        Edge Functions (Deno)
  tests/            pgTAP database tests
  seed.sql          safe defaults + Super Admin bootstrap notes
e2e/                Playwright specs (skipped without E2E_BASE_URL)
docs/               security and operations notes
```

---

## 3. Local development

```bash
npm install
cp .env.example .env      # fill in the Supabase URL and anon key
npm run dev               # http://localhost:3000
```

`npm run build` runs TypeScript then the production build. `npm test` runs the
unit tests (Vitest).

---

## 4. Supabase setup

1. Create a project (or use the connected one). Copy **Project URL** and the
   **anon public** key into `.env` as `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_ANON_KEY`. These two values are public; they are protected by RLS.
2. Apply the migrations in order. Either:
   - Dashboard, SQL Editor: paste `supabase/apply_all.sql` (all migrations and the
     seed in one file, safe to re-run), or paste each file from `supabase/migrations`
     in order (0001, 0002, 0003a-c, 0004, 0005), or
   - CLI: `supabase link --project-ref <ref>` then `supabase db push`.
3. Run `supabase/seed.sql` (adds the single settings row as `DRAFT`).
4. Create the first Super Admin:
   - Authentication, Users, **Add user** with a strong password.
   - Copy the user UUID and run:
     ```sql
     insert into public.staff_profiles (id, email, full_name, role, is_active)
     values ('<AUTH-USER-UUID>', 'owner@example.com', 'Owner Name', 'SUPER_ADMIN', true);
     ```
   There is no public Super Admin registration and no public recovery endpoint.
5. Sign in at `/staff/login`. In **Raffle settings** set the GCash number, account
   name, instructions, ticket price, reservation hours, terms, draw details and
   contact email. Upload the GCash QR image. Set sales to **OPEN** only when the
   organizer has confirmed the details.

**Secrets stay on the server.** Do not put the service-role key, Brevo key or
sender configuration in any `VITE_*` variable.

---

## 5. Brevo email

1. Verify the sender address or domain in Brevo.
2. Set the Edge Function secrets:
   ```bash
   supabase secrets set BREVO_API_KEY=xkeysib-...
   supabase secrets set BREVO_SENDER_EMAIL=raffle@yourdomain.com
   supabase secrets set BREVO_SENDER_NAME="MPC Year-End Convocation 2026"
   supabase secrets set APP_BASE_URL=https://your-site.vercel.app
   ```
3. Deploy the functions:
   ```bash
   supabase functions deploy get-payment-proof-url
   supabase functions deploy create-staff
   supabase functions deploy process-email-outbox
   supabase functions deploy send-buyer-email --no-verify-jwt
   supabase functions deploy expire-reservations
   ```
   In **Staff → Compose email**, Super Admins and Approval Admins can look up a
   buyer by purchase reference and send a custom plain-text email. The function
   checks the caller’s staff role and uses the same Brevo sender as automated
   emails. Replies go to the organizer contact email when configured.

4. Schedule the two jobs (Dashboard, Integrations, Cron, or pg_cron):
   - `process-email-outbox` every 1 minute.
   - `expire-reservations` every 15 minutes.
   Both are called with the service-role bearer token.

   Buyers get two emails: **order received** (right after they submit) and
   **approved** or **not approved** (after a staff check). The site also asks
   `process-email-outbox` to send right away after a buyer submits and after
   staff approve or reject, so the cron job is only the backup. Without a
   staff sign-in the function only sends fresh "order received" emails, and it
   claims each job before sending, so nothing is sent twice. If your project
   uses the new `sb_publishable_...` keys, deploy it with
   `supabase functions deploy process-email-outbox --no-verify-jwt` (the
   function checks callers itself).

Approval and ticket allocation are committed **before** the email is queued.
A Brevo outage leaves the purchase approved, marks the job `FAILED`, and the
job can be retried without assigning tickets twice.

---

## 6. Deployment (Vercel)

1. Push this repository to GitHub (`main`).
2. Vercel, **Add New Project**, import the repository. Framework: Vite.
   Build command `npm run build`, output directory `dist` (also set in `vercel.json`).
3. Add Production environment variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_DISPLAY_TIMEZONE` (for example `Asia/Manila`)
4. Deploy. `vercel.json` rewrites every route to `index.html` so React Router
   deep links work.
5. In Supabase, Authentication, URL Configuration, add the Vercel production
   URL and preview URLs to **Site URL** and **Redirect URLs**.
6. Re-check the whole flow on the deployed URL: purchase, proof upload, approval,
   ticket numbers, email.

`npm run preview` serves the production build locally on port 3000.

---

## 7. Roles

| Action | Super Admin | Approval Admin | Records Viewer |
| --- | --- | --- | --- |
| View purchases and statistics | yes | yes | yes |
| Open payment proof | yes | yes | only if the owner enables it |
| Approve / reject | yes | yes | no |
| Create or deactivate staff | yes | no | no |
| Change raffle, price, GCash settings | yes | no | no |
| Open / pause / close sales | yes | no | no |
| Audit log, email delivery | yes | no | no |
| Export CSV | yes | yes | yes |

These rules exist in three places: the React navigation, the RLS policies, and the
`SECURITY DEFINER` functions. Editing the frontend cannot grant access.

---

## 8. Purchase lifecycle

1. Buyer submits, reservation created, status `PENDING`, no ticket number.
2. Staff compare the screenshot with the organizer GCash records.
3. Approve, lowest free numbers allocated in one transaction, status `APPROVED`,
   approval email queued.
4. Reject (reason required), status `REJECTED`, reservation released, rejection
   email queued if enabled.
5. No decision before the reservation expires, the expiry job rejects the purchase
   with an audit event and queues the rejection email (if enabled); a late approval
   fails safely. Staff can also reject an expired purchase by hand.
6. A Super Admin can renew an expired reservation before approving it.

Capacity rule: `available + reserved + sold = 125` at all times. The server checks
capacity again at approval, even if the public page showed tickets as available.

---

## 9. Tests

```bash
npm test          # Vitest unit and logic tests
npm run typecheck # TypeScript
npm run build     # production build
```

Covered by the unit tests: form validation (required email, invalid email, missing
name, fixed program, four sections, positive whole quantity, quantity above
availability, confirmation checkbox, GCash reference format), proof file rules,
pricing, role matrix, ticket range and allocation policy, inventory reconciliation,
approval/rejection email content (all numbers, no secrets), CSV export (no proof
paths or internal ids).

Database tests: `supabase/tests/workflow_smoke.sql` exercises the real database
functions (zero-price guard, idempotent resubmit, approval with ticket numbers,
double approval, reservation expiry, no duplicate numbers) inside a transaction
that rolls back. Run it against a test project, never production:
`psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/workflow_smoke.sql`.

Browser tests: `E2E_BASE_URL=https://your-test-site npm run e2e`. They are skipped
without that variable, so a normal test run never sends real email.

---

## 10. Security

What the code enforces:

- Row Level Security on every table. Buyers have no direct table access; they
  only call `create_purchase`, `get_purchase_status` and
  `get_public_availability`. Staff functions check the caller's role inside
  the database.
- A purchase must reference a screenshot that was really uploaded, and one
  screenshot can back only one purchase.
- Limits on the public form: 3 pending purchases per email, 10 submissions per
  network every 10 minutes (only a hash of the IP is stored), 150 screenshot
  uploads per 10 minutes overall.
- The GCash Ref No. is read from the screenshot with OCR (tesseract.js) in the
  buyer's browser; buyers do not type it. A screenshot whose Ref No. is
  missing, cropped or unreadable cannot be submitted, and the database refuses
  a Ref No. already used by a pending or approved purchase, or by a purchase
  rejected as a fake payment. The OCR files are copied to `public/ocr` by
  `scripts/copy-ocr-assets.mjs` before `dev` and `build`, so nothing loads from
  a CDN. OCR runs in the browser, so a technical attacker could send a made-up
  number: staff must still compare the Ref No. with the screenshot and the
  GCash history before approving.
- Screenshots are checked by their file header, not only the file name, and
  stay in a private bucket. View-only staff can open them only when the Super
  Admin allows it.
- Security headers on Vercel: Content-Security-Policy, HSTS,
  X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy.
- `supabase/tests/security_smoke.sql` checks these rules.

Settings to set in the Supabase dashboard (the code cannot do this):

- Authentication > Providers > Email (or Sign In / Up): turn off
  "Allow new users to sign up". Staff are invited by the Super Admin, so
  public sign-up is not needed.
- Authentication > URL Configuration: set the Site URL to the live site.
- Use a strong, unique password and turn on two-factor sign-in for the
  Supabase, Vercel, GitHub and Brevo accounts.
- Never put the service role key in a `VITE_` variable or in the repo.

## 11. Known limitations

- **GCash is manual.** The screenshot is evidence for a human. The system does not
  confirm that money arrived and does not issue automatic refunds. Rejected
  purchases are handled outside the website; record any refund follow-up with the
  organizers.
- Ticket price, terms, draw time and contact details are empty until the Super
  Admin fills them in. The app does not invent them.
- Staff invitations use Supabase Auth email. Configure custom SMTP/Brevo in
  Supabase Auth, or copy the invite link from the Auth dashboard.
- The database tests and Playwright specs are included but were not run in the
  environment that produced this repository (no local Supabase stack, no test
  deployment).
- CSV export is capped at 1000 rows per export. Use filters for larger sets.
- `VIEW_ONLY_ADMIN` proof access is off by default and controlled by a setting.
- Vercel deploys a commit only when its author is the owner of the project. Set your Git email to your GitHub email before you push.
