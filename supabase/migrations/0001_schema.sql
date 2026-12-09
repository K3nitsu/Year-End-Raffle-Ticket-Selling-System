-- 0001_schema.sql
-- Core schema for the BSCpE Year-End Raffle ticket selling system.
-- Ticket numbers are fixed to 751-875 (125 tickets).

create extension if not exists pgcrypto;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'staff_role') then
    create type public.staff_role as enum ('SUPER_ADMIN', 'APPROVAL_ADMIN', 'VIEW_ONLY_ADMIN');
  end if;
  if not exists (select 1 from pg_type where typname = 'purchase_status') then
    create type public.purchase_status as enum ('PENDING', 'APPROVED', 'REJECTED');
  end if;
  if not exists (select 1 from pg_type where typname = 'sales_status') then
    create type public.sales_status as enum ('DRAFT', 'OPEN', 'PAUSED', 'CLOSED');
  end if;
  if not exists (select 1 from pg_type where typname = 'notification_type') then
    create type public.notification_type as enum ('APPROVAL', 'REJECTION');
  end if;
  if not exists (select 1 from pg_type where typname = 'notification_status') then
    create type public.notification_status as enum ('PENDING', 'SENT', 'FAILED');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Staff profiles (linked to auth.users). No public buyer accounts exist.
-- ---------------------------------------------------------------------------
create table if not exists public.staff_profiles (
  id uuid primary key references auth.users (id) on delete restrict,
  email text not null,
  full_name text not null default '',
  role public.staff_role not null default 'VIEW_ONLY_ADMIN',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_profiles_email_lowercase check (email = lower(email)),
  constraint staff_profiles_email_format check (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
);

create unique index if not exists staff_profiles_email_key on public.staff_profiles (lower(email));
create index if not exists staff_profiles_role_idx on public.staff_profiles (role) where is_active;

-- ---------------------------------------------------------------------------
-- Single-row raffle configuration. No secrets are stored here.
-- ---------------------------------------------------------------------------
create table if not exists public.raffle_settings (
  id integer primary key default 1,
  raffle_title text not null default 'BSCpE Year-End Raffle',
  raffle_description text not null default '',
  terms_text text not null default '',
  prize_details text not null default '',
  draw_at timestamptz,
  organizer_contact_email text not null default '',
  gcash_number text not null default '',
  gcash_account_name text not null default '',
  payment_instructions text not null default '',
  gcash_qr_path text,
  ticket_price numeric(10, 2) not null default 0,
  reservation_hours integer not null default 24,
  sales_status public.sales_status not null default 'DRAFT',
  send_rejection_emails boolean not null default true,
  allow_viewer_proof_access boolean not null default false,
  updated_by uuid references public.staff_profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint raffle_settings_singleton check (id = 1),
  constraint raffle_settings_price check (ticket_price >= 0),
  constraint raffle_settings_reservation_hours check (reservation_hours between 1 and 720)
);

insert into public.raffle_settings (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Purchases. Every purchase starts PENDING and has no ticket numbers.
-- ---------------------------------------------------------------------------
create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  purchase_reference text not null,
  buyer_email text not null,
  buyer_email_normalized text not null,
  buyer_full_name text not null,
  program text not null default 'BSCpE',
  section text not null,
  quantity integer not null,
  unit_price numeric(10, 2) not null,
  total_amount numeric(10, 2) not null,
  gcash_reference text,
  status public.purchase_status not null default 'PENDING',
  payment_proof_path text not null,
  rejection_reason text,
  reviewed_by uuid references public.staff_profiles (id) on delete restrict,
  reviewed_at timestamptz,
  status_token_hash text not null,
  reservation_expires_at timestamptz,
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint purchases_reference_format check (purchase_reference ~ '^YR-[A-Z0-9]{10}$'),
  constraint purchases_program_bscpe check (program = 'BSCpE'),
  constraint purchases_section_allowed check (section in ('Section 1-1', 'Section 1-2', 'Section 1-3', 'Section 2-1')),
  constraint purchases_quantity_positive check (quantity > 0 and quantity <= 125),
  constraint purchases_unit_price_positive check (unit_price >= 0),
  constraint purchases_total_positive check (total_amount >= 0),
  constraint purchases_total_matches_price check (total_amount = round(unit_price * quantity, 2)),
  constraint purchases_email_format check (buyer_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  constraint purchases_name_length check (char_length(buyer_full_name) between 2 and 120),
  constraint purchases_gcash_reference_format check (gcash_reference is null or gcash_reference ~ '^[A-Z0-9-]{6,32}$'),
  constraint purchases_rejection_reason_check check (status <> 'REJECTED' or rejection_reason is not null),
  constraint purchases_approved_reviewer_check check (
    status <> 'APPROVED' or (reviewed_by is not null and reviewed_at is not null)
  ),
  constraint purchases_reviewed_pair_check check ((reviewed_by is null) = (reviewed_at is null)),
  constraint purchases_proof_path_format check (payment_proof_path ~ '^[0-9]{4}-[0-9]{2}/[A-Za-z0-9-]{1,64}\.(jpg|jpeg|png|webp)$')
);

create unique index if not exists purchases_reference_key on public.purchases (purchase_reference);
create unique index if not exists purchases_token_hash_key on public.purchases (status_token_hash);
create unique index if not exists purchases_idempotency_key_key on public.purchases (idempotency_key) where idempotency_key is not null;
create index if not exists purchases_status_created_idx on public.purchases (status, created_at desc);
create index if not exists purchases_section_idx on public.purchases (section);
create index if not exists purchases_email_idx on public.purchases (buyer_email_normalized);
create index if not exists purchases_gcash_reference_idx on public.purchases (gcash_reference);
create index if not exists purchases_pending_expiry_idx on public.purchases (reservation_expires_at) where status = 'PENDING';

-- ---------------------------------------------------------------------------
-- Assigned tickets. Created only by approve_purchase().
-- ---------------------------------------------------------------------------
create table if not exists public.raffle_tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_number integer not null,
  purchase_id uuid not null references public.purchases (id) on delete restrict,
  assigned_at timestamptz not null default now(),
  constraint raffle_tickets_number_range check (ticket_number between 751 and 875),
  constraint raffle_tickets_number_key unique (ticket_number),
  constraint raffle_tickets_purchase_number_key unique (purchase_id, ticket_number)
);

create index if not exists raffle_tickets_purchase_idx on public.raffle_tickets (purchase_id);

-- ---------------------------------------------------------------------------
-- Email outbox: approval/rejection mails are queued in the same transaction.
-- ---------------------------------------------------------------------------
create table if not exists public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.purchases (id) on delete cascade,
  notification_type public.notification_type not null,
  recipient_email text not null,
  status public.notification_status not null default 'PENDING',
  attempt_count integer not null default 0,
  provider_message_id text,
  last_error_summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  constraint email_outbox_attempts check (attempt_count >= 0),
  constraint email_outbox_unique_type unique (purchase_id, notification_type)
);

create index if not exists email_outbox_status_idx on public.email_outbox (status, created_at);

-- ---------------------------------------------------------------------------
-- Audit log. Append-only for staff.
-- ---------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references public.staff_profiles (id) on delete set null,
  actor_email text,
  action text not null,
  target_type text,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_logs_created_idx on public.audit_logs (created_at desc);
create index if not exists audit_logs_action_idx on public.audit_logs (action);

-- ---------------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists staff_profiles_touch on public.staff_profiles;
create trigger staff_profiles_touch before update on public.staff_profiles
for each row execute function public.touch_updated_at();

drop trigger if exists purchases_touch on public.purchases;
create trigger purchases_touch before update on public.purchases
for each row execute function public.touch_updated_at();

drop trigger if exists email_outbox_touch on public.email_outbox;
create trigger email_outbox_touch before update on public.email_outbox
for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------------
-- Full ticket inventory, 751-875, no gaps. RLS of the caller applies.
drop view if exists public.v_ticket_inventory;
create view public.v_ticket_inventory
with (security_invoker = true) as
select
  g.ticket_number,
  case when t.id is null then 'AVAILABLE' else 'SOLD' end as state,
  t.purchase_id,
  p.purchase_reference,
  t.assigned_at
from generate_series(751, 875) as g (ticket_number)
left join public.raffle_tickets t on t.ticket_number = g.ticket_number
left join public.purchases p on p.id = t.purchase_id;

drop view if exists public.v_inventory_summary;
create view public.v_inventory_summary
with (security_invoker = true) as
select
  125::integer as capacity,
  (select count(*) from public.raffle_tickets)::integer as sold,
  coalesce((
    select sum(quantity) from public.purchases
    where status = 'PENDING' and reservation_expires_at > now()
  ), 0)::integer as reserved,
  125::integer
    - (select count(*) from public.raffle_tickets)::integer
    - coalesce((
        select sum(quantity) from public.purchases
        where status = 'PENDING' and reservation_expires_at > now()
      ), 0)::integer as available;
