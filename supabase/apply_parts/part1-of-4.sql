-- Raffle database setup, part 1 of 4. Run parts 1, 2, 3 and 4 in order,
-- each in a new empty query in the Supabase SQL Editor. Safe to run again.

-- ===== 0001_schema.sql =====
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

-- ===== 0002_rls_policies.sql =====
-- 0002_rls_policies.sql
-- Row Level Security for every client-accessible table.
-- Default deny: a table with RLS and no policy allows nothing.

alter table public.staff_profiles enable row level security;
alter table public.purchases enable row level security;
alter table public.raffle_tickets enable row level security;
alter table public.raffle_settings enable row level security;
alter table public.email_outbox enable row level security;
alter table public.audit_logs enable row level security;

-- Helper: role of the caller, but only when the staff account is active.
create or replace function public.current_staff_role()
returns public.staff_role
language sql
stable
security definer
set search_path = public
as $$
  select sp.role
  from public.staff_profiles sp
  where sp.id = auth.uid() and sp.is_active;
$$;

revoke all on function public.current_staff_role() from public, anon;
grant execute on function public.current_staff_role() to authenticated;

create or replace function public.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.staff_profiles sp
    where sp.id = auth.uid() and sp.is_active
  );
$$;

revoke all on function public.is_active_staff() from public, anon;
grant execute on function public.is_active_staff() to authenticated;

-- staff_profiles: own row, or all rows for a Super Admin.
drop policy if exists staff_profiles_select on public.staff_profiles;
create policy staff_profiles_select on public.staff_profiles
for select to authenticated
using (id = auth.uid() or public.current_staff_role() = 'SUPER_ADMIN');

-- No insert/update/delete policies: writes run only through server functions.

-- purchases: every active staff member can read; nobody can write directly.
drop policy if exists purchases_select on public.purchases;
create policy purchases_select on public.purchases
for select to authenticated
using (public.is_active_staff());

-- raffle_tickets: read only, active staff.
drop policy if exists raffle_tickets_select on public.raffle_tickets;
create policy raffle_tickets_select on public.raffle_tickets
for select to authenticated
using (public.is_active_staff());

-- raffle_settings: public read (no secrets stored), writes through RPC only.
drop policy if exists raffle_settings_select on public.raffle_settings;
create policy raffle_settings_select on public.raffle_settings
for select to anon, authenticated
using (true);

-- email_outbox: Super Admin only.
drop policy if exists email_outbox_select on public.email_outbox;
create policy email_outbox_select on public.email_outbox
for select to authenticated
using (public.current_staff_role() = 'SUPER_ADMIN');

-- audit_logs: Super Admin only, and append-only for everyone.
drop policy if exists audit_logs_select on public.audit_logs;
create policy audit_logs_select on public.audit_logs
for select to authenticated
using (public.current_staff_role() = 'SUPER_ADMIN');

-- Views are read-only for the caller.
grant select on public.v_ticket_inventory to authenticated;
grant select on public.v_inventory_summary to authenticated;

-- Belt and braces: no direct write grants on protected tables.
revoke insert, update, delete on public.purchases from anon, authenticated;
revoke insert, update, delete on public.raffle_tickets from anon, authenticated;
revoke insert, update, delete on public.raffle_settings from anon, authenticated;
revoke insert, update, delete on public.email_outbox from anon, authenticated;
revoke insert, update, delete on public.audit_logs from anon, authenticated;
revoke insert, update, delete on public.staff_profiles from anon, authenticated;

-- ===== 0003a_public_functions.sql =====
-- 0003a_public_functions.sql
-- Privileged workflows (part 1): audit helper, role guard, public availability,
-- purchase submission and buyer status lookup.

-- Internal audit helper. Not callable by clients.
create or replace function public.fn_audit(
  p_actor_id uuid,
  p_actor_email text,
  p_action text,
  p_target_type text,
  p_target_id text,
  p_metadata jsonb
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.audit_logs (actor_id, actor_email, action, target_type, target_id, metadata)
  values (p_actor_id, p_actor_email, p_action, p_target_type, p_target_id, coalesce(p_metadata, '{}'::jsonb));
$$;

revoke all on function public.fn_audit(uuid, text, text, text, text, jsonb) from public, anon, authenticated;

-- Guard used by every privileged function. Raises when the caller is not allowed.
create or replace function public.fn_require_role(p_roles public.staff_role[])
returns public.staff_profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.staff_profiles;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required.' using errcode = '42501';
  end if;

  select * into v_profile from public.staff_profiles
  where id = auth.uid() and is_active;

  if not found then
    raise exception 'Your staff account is not active.' using errcode = '42501';
  end if;

  if not (v_profile.role = any (p_roles)) then
    raise exception 'You do not have permission for this action.' using errcode = '42501';
  end if;

  return v_profile;
end;
$$;

revoke all on function public.fn_require_role(public.staff_role[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Public availability
-- ---------------------------------------------------------------------------
create or replace function public.get_public_availability()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with counts as (
    select
      (select count(*) from public.raffle_tickets)::integer as sold,
      coalesce((
        select sum(quantity) from public.purchases
        where status = 'PENDING' and reservation_expires_at > now()
      ), 0)::integer as reserved
  )
  select jsonb_build_object(
    'capacity', 125,
    'sold', c.sold,
    'reserved', c.reserved,
    'available', 125 - c.sold - c.reserved,
    'sales_status', s.sales_status,
    'ticket_price', s.ticket_price,
    'reservation_hours', s.reservation_hours
  )
  from counts c cross join public.raffle_settings s where s.id = 1;
$$;

revoke all on function public.get_public_availability() from public;
grant execute on function public.get_public_availability() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Public purchase submission
-- ---------------------------------------------------------------------------
create or replace function public.create_purchase(
  p_email text,
  p_full_name text,
  p_section text,
  p_quantity integer,
  p_gcash_reference text,
  p_payment_proof_path text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.raffle_settings;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := btrim(coalesce(p_full_name, ''));
  v_reference text;
  v_total numeric(10, 2);
  v_token text;
  v_sold integer;
  v_reserved integer;
  v_available integer;
  v_existing public.purchases;
  v_purchase public.purchases;
begin
  select * into v_settings from public.raffle_settings where id = 1;
  if not found then
    raise exception 'Raffle settings are not configured.' using errcode = 'P0001';
  end if;

  if v_settings.sales_status <> 'OPEN' then
    raise exception 'Ticket sales are closed.' using errcode = 'P0001';
  end if;

  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(v_email) > 254 then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'Enter the buyer full name.' using errcode = '22023';
  end if;

  if p_section not in ('Section 1-1', 'Section 1-2', 'Section 1-3', 'Section 2-1') then
    raise exception 'Choose one of the allowed sections.' using errcode = '22023';
  end if;

  if p_quantity is null or p_quantity < 1 or p_quantity > 125 then
    raise exception 'Quantity must be a whole number from 1 to 125.' using errcode = '22023';
  end if;

  if p_payment_proof_path is null
     or p_payment_proof_path !~ '^[0-9]{4}-[0-9]{2}/[A-Za-z0-9-]{1,64}\.(jpg|jpeg|png|webp)$' then
    raise exception 'Upload a valid payment screenshot.' using errcode = '22023';
  end if;

  if p_gcash_reference is not null and btrim(p_gcash_reference) <> ''
     and upper(btrim(p_gcash_reference)) !~ '^[A-Z0-9-]{6,32}$' then
    raise exception 'Enter a valid GCash reference number.' using errcode = '22023';
  end if;

  -- Idempotency: a repeated submit returns the first purchase reference only.
  if p_idempotency_key is not null and btrim(p_idempotency_key) <> '' then
    select * into v_existing from public.purchases where idempotency_key = btrim(p_idempotency_key);
    if found then
      return jsonb_build_object(
        'duplicate', true,
        'purchase_reference', v_existing.purchase_reference,
        'status', v_existing.status
      );
    end if;
  end if;

  -- Serialise capacity checks so two buyers cannot reserve the same capacity.
  perform pg_advisory_xact_lock(hashtext('raffle_capacity_751_875'));

  select count(*) into v_sold from public.raffle_tickets;
  select coalesce(sum(quantity), 0) into v_reserved
  from public.purchases
  where status = 'PENDING' and reservation_expires_at > now();

  v_available := 125 - v_sold - v_reserved;
  if p_quantity > v_available then
    raise exception 'Not enough tickets remain. % ticket(s) available.', greatest(v_available, 0)
      using errcode = 'P0001';
  end if;

  v_reference := 'YR-' || upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 10));
  v_total := round(v_settings.ticket_price * p_quantity, 2);
  v_token := encode(gen_random_bytes(32), 'hex');

  insert into public.purchases (
    purchase_reference, buyer_email, buyer_email_normalized, buyer_full_name,
    program, section, quantity, unit_price, total_amount, gcash_reference,
    status, payment_proof_path, status_token_hash, reservation_expires_at, idempotency_key
  ) values (
    v_reference, v_email, v_email, v_name,
    'BSCpE', p_section, p_quantity, v_settings.ticket_price, v_total,
    nullif(upper(btrim(coalesce(p_gcash_reference, ''))), ''),
    'PENDING', p_payment_proof_path,
    encode(digest(v_token, 'sha256'), 'hex'),
    now() + make_interval(hours => v_settings.reservation_hours),
    nullif(btrim(coalesce(p_idempotency_key, '')), '')
  )
  returning * into v_purchase;

  perform public.fn_audit(
    null, null, 'PURCHASE_SUBMITTED', 'purchase', v_purchase.id::text,
    jsonb_build_object('reference', v_reference, 'quantity', p_quantity, 'section', p_section, 'amount', v_total)
  );

  return jsonb_build_object(
    'duplicate', false,
    'purchase_id', v_purchase.id,
    'purchase_reference', v_reference,
    'status', v_purchase.status,
    'status_token', v_token,
    'quantity', p_quantity,
    'total_amount', v_total,
    'reservation_expires_at', v_purchase.reservation_expires_at
  );
end;
$$;

revoke all on function public.create_purchase(text, text, text, integer, text, text, text) from public;
grant execute on function public.create_purchase(text, text, text, integer, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Buyer status lookup (requires the secret status token)
-- ---------------------------------------------------------------------------
create or replace function public.get_purchase_status(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_purchase public.purchases;
  v_numbers integer[];
begin
  if p_token is null or char_length(btrim(p_token)) < 32 then
    return null;
  end if;

  select * into v_purchase from public.purchases
  where status_token_hash = encode(digest(btrim(p_token), 'sha256'), 'hex');

  if not found then
    return null;
  end if;

  select coalesce(array_agg(t.ticket_number order by t.ticket_number), '{}')
  into v_numbers
  from public.raffle_tickets t where t.purchase_id = v_purchase.id;

  return jsonb_build_object(
    'purchase_reference', v_purchase.purchase_reference,
    'buyer_full_name', v_purchase.buyer_full_name,
    'program', v_purchase.program,
    'section', v_purchase.section,
    'quantity', v_purchase.quantity,
    'total_amount', v_purchase.total_amount,
    'status', v_purchase.status,
    'ticket_numbers', to_jsonb(v_numbers),
    'created_at', v_purchase.created_at,
    'reviewed_at', v_purchase.reviewed_at,
    'rejection_reason', case when v_purchase.status = 'REJECTED' then v_purchase.rejection_reason end
  );
end;
$$;

revoke all on function public.get_purchase_status(text) from public;
grant execute on function public.get_purchase_status(text) to anon, authenticated;

-- ===== 0003b_admin_functions.sql =====
-- 0003b_admin_functions.sql
-- Privileged workflows (part 2): approval with atomic allocation, rejection,
-- reservation expiry, dashboard statistics, settings, staff lifecycle and audit.
-- Depends on 0003a_public_functions.sql (fn_audit, fn_require_role).

-- ---------------------------------------------------------------------------
-- Approval: atomic status change, allocation and email queue entry
-- ---------------------------------------------------------------------------
create or replace function public.approve_purchase(p_purchase_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_purchase public.purchases;
  v_numbers integer[];
  v_settings public.raffle_settings;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN']::public.staff_role[]);
  select * into v_settings from public.raffle_settings where id = 1;

  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if not found then
    raise exception 'Purchase not found.' using errcode = 'P0002';
  end if;

  if v_purchase.status <> 'PENDING' then
    raise exception 'This purchase is already % .', lower(v_purchase.status) using errcode = 'P0001';
  end if;

  if v_purchase.reservation_expires_at is null or v_purchase.reservation_expires_at <= now() then
    raise exception 'The reservation for this purchase has expired. It needs a new reservation before approval.'
      using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('raffle_allocation_751_875'));

  select coalesce(array_agg(c.ticket_number order by c.ticket_number), '{}')
  into v_numbers
  from (
    select g.ticket_number
    from generate_series(751, 875) as g (ticket_number)
    where not exists (
      select 1 from public.raffle_tickets t where t.ticket_number = g.ticket_number
    )
    order by g.ticket_number
    limit v_purchase.quantity
  ) c;

  if coalesce(array_length(v_numbers, 1), 0) <> v_purchase.quantity then
    raise exception 'Not enough ticket numbers remain to approve this purchase.' using errcode = 'P0001';
  end if;

  insert into public.raffle_tickets (ticket_number, purchase_id)
  select unnest(v_numbers), v_purchase.id;

  update public.purchases
  set status = 'APPROVED',
      reviewed_by = v_actor.id,
      reviewed_at = now(),
      reservation_expires_at = null
  where id = v_purchase.id;

  insert into public.email_outbox (purchase_id, notification_type, recipient_email)
  values (v_purchase.id, 'APPROVAL', v_purchase.buyer_email)
  on conflict (purchase_id, notification_type) do nothing;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'PURCHASE_APPROVED', 'purchase', v_purchase.id::text,
    jsonb_build_object(
      'reference', v_purchase.purchase_reference,
      'quantity', v_purchase.quantity,
      'ticket_numbers', to_jsonb(v_numbers),
      'amount', v_purchase.total_amount
    )
  );

  return jsonb_build_object(
    'purchase_id', v_purchase.id,
    'purchase_reference', v_purchase.purchase_reference,
    'status', 'APPROVED',
    'ticket_numbers', to_jsonb(v_numbers),
    'support_email', v_settings.organizer_contact_email
  );
end;
$$;

revoke all on function public.approve_purchase(uuid) from public, anon;
grant execute on function public.approve_purchase(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Rejection: releases the reservation, requires a reason
-- ---------------------------------------------------------------------------
create or replace function public.reject_purchase(p_purchase_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_purchase public.purchases;
  v_settings public.raffle_settings;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN']::public.staff_role[]);
  select * into v_settings from public.raffle_settings where id = 1;

  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
    raise exception 'Give a rejection reason of 5 to 500 characters.' using errcode = '22023';
  end if;

  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if not found then
    raise exception 'Purchase not found.' using errcode = 'P0002';
  end if;

  if v_purchase.status <> 'PENDING' then
    raise exception 'This purchase is already % .', lower(v_purchase.status) using errcode = 'P0001';
  end if;

  update public.purchases
  set status = 'REJECTED',
      rejection_reason = v_reason,
      reviewed_by = v_actor.id,
      reviewed_at = now(),
      reservation_expires_at = null
  where id = v_purchase.id;

  if v_settings.send_rejection_emails then
    insert into public.email_outbox (purchase_id, notification_type, recipient_email)
    values (v_purchase.id, 'REJECTION', v_purchase.buyer_email)
    on conflict (purchase_id, notification_type) do nothing;
  end if;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'PURCHASE_REJECTED', 'purchase', v_purchase.id::text,
    jsonb_build_object('reference', v_purchase.purchase_reference, 'reason', v_reason)
  );

  return jsonb_build_object(
    'purchase_id', v_purchase.id,
    'purchase_reference', v_purchase.purchase_reference,
    'status', 'REJECTED',
    'email_queued', v_settings.send_rejection_emails
  );
end;
$$;

revoke all on function public.reject_purchase(uuid, text) from public, anon;
grant execute on function public.reject_purchase(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Expire stale reservations. Called by a scheduled job or an Edge Function.
-- ---------------------------------------------------------------------------
create or replace function public.expire_reservations()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_count integer := 0;
begin
  -- Only the service role or a Super Admin may run this.
  if auth.role() <> 'service_role' then
    perform public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);
  end if;

  for v_row in
    update public.purchases
    set status = 'REJECTED',
        rejection_reason = 'Reservation expired before review. No ticket numbers were assigned.',
        reviewed_at = now(),
        reviewed_by = null,
        reservation_expires_at = null
    where status = 'PENDING' and reservation_expires_at <= now()
    returning id, purchase_reference
  loop
    v_count := v_count + 1;
    perform public.fn_audit(
      null, 'system', 'RESERVATION_EXPIRED', 'purchase', v_row.id::text,
      jsonb_build_object('reference', v_row.purchase_reference)
    );
  end loop;

  return v_count;
end;
$$;

revoke all on function public.expire_reservations() from public, anon;
grant execute on function public.expire_reservations() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Dashboard statistics (single query, no hardcoded UI counts)
-- ---------------------------------------------------------------------------
create or replace function public.get_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_sold integer;
  v_reserved integer;
  v_pending integer;
  v_rejected integer;
  v_approved integer;
  v_sales numeric(12, 2);
  v_total integer;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN', 'VIEW_ONLY_ADMIN']::public.staff_role[]);

  select count(*) into v_sold from public.raffle_tickets;
  select coalesce(sum(quantity), 0) into v_reserved
    from public.purchases where status = 'PENDING' and reservation_expires_at > now();
  select count(*) into v_pending from public.purchases where status = 'PENDING';
  select count(*) into v_rejected from public.purchases where status = 'REJECTED';
  select count(*), coalesce(sum(total_amount), 0) into v_approved, v_sales
    from public.purchases where status = 'APPROVED';
  select count(*) into v_total from public.purchases;

  return jsonb_build_object(
    'capacity', 125,
    'sold', v_sold,
    'reserved', v_reserved,
    'available', 125 - v_sold - v_reserved,
    'pending', v_pending,
    'approved', v_approved,
    'rejected', v_rejected,
    'total_submissions', v_total,
    'approved_sales', v_sales
  );
end;
$$;

revoke all on function public.get_dashboard_stats() from public, anon;
grant execute on function public.get_dashboard_stats() to authenticated;

