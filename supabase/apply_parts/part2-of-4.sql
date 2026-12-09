-- Raffle database setup, part 2 of 4. Run parts 1, 2, 3 and 4 in order,
-- each in a new empty query in the Supabase SQL Editor. Safe to run again.

-- ===== 0003c_settings_staff_functions.sql =====
-- 0003c_settings_staff_functions.sql
-- Privileged workflows (part 3): raffle settings, staff lifecycle,
-- reservation renewal and client-side audit events.
-- Depends on 0003a_public_functions.sql (fn_audit, fn_require_role).

-- ---------------------------------------------------------------------------
-- Settings update (Super Admin only)
-- ---------------------------------------------------------------------------
create or replace function public.update_raffle_settings(p_patch jsonb)
returns public.raffle_settings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_current public.raffle_settings;
  v_sales public.sales_status;
  v_row public.raffle_settings;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);
  select * into v_current from public.raffle_settings where id = 1;

  if p_patch ? 'sales_status' then
    v_sales := (p_patch ->> 'sales_status')::public.sales_status;
  else
    v_sales := v_current.sales_status;
  end if;

  update public.raffle_settings set
    raffle_title = coalesce(nullif(btrim(p_patch ->> 'raffle_title'), ''), raffle_title),
    raffle_description = coalesce(p_patch ->> 'raffle_description', raffle_description),
    terms_text = coalesce(p_patch ->> 'terms_text', terms_text),
    prize_details = coalesce(p_patch ->> 'prize_details', prize_details),
    draw_at = case when p_patch ? 'draw_at' then nullif(p_patch ->> 'draw_at', '')::timestamptz else draw_at end,
    organizer_contact_email = coalesce(p_patch ->> 'organizer_contact_email', organizer_contact_email),
    gcash_number = coalesce(p_patch ->> 'gcash_number', gcash_number),
    gcash_account_name = coalesce(p_patch ->> 'gcash_account_name', gcash_account_name),
    payment_instructions = coalesce(p_patch ->> 'payment_instructions', payment_instructions),
    gcash_qr_path = case when p_patch ? 'gcash_qr_path' then p_patch ->> 'gcash_qr_path' else gcash_qr_path end,
    ticket_price = case when p_patch ? 'ticket_price' then (p_patch ->> 'ticket_price')::numeric else ticket_price end,
    reservation_hours = case when p_patch ? 'reservation_hours' then (p_patch ->> 'reservation_hours')::integer else reservation_hours end,
    send_rejection_emails = case when p_patch ? 'send_rejection_emails' then (p_patch ->> 'send_rejection_emails')::boolean else send_rejection_emails end,
    allow_viewer_proof_access = case when p_patch ? 'allow_viewer_proof_access' then (p_patch ->> 'allow_viewer_proof_access')::boolean else allow_viewer_proof_access end,
    sales_status = v_sales,
    updated_by = v_actor.id
  where id = 1
  returning * into v_row;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'SETTINGS_UPDATED', 'raffle_settings', '1',
    jsonb_build_object('changed_keys', (select jsonb_agg(key) from jsonb_object_keys(p_patch) as key),
                       'sales_status', v_row.sales_status)
  );

  return v_row;
exception
  when invalid_text_representation or numeric_value_out_of_range or check_violation then
    raise exception 'One of the setting values is not valid.' using errcode = '22023';
end;
$$;

revoke all on function public.update_raffle_settings(jsonb) from public, anon;
grant execute on function public.update_raffle_settings(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Staff activation (Super Admin only, protects the last active Super Admin)
-- ---------------------------------------------------------------------------
create or replace function public.set_staff_active(p_staff_id uuid, p_active boolean)
returns public.staff_profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_target public.staff_profiles;
  v_active_supers integer;
  v_row public.staff_profiles;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);

  if p_staff_id = v_actor.id and p_active = false then
    raise exception 'You cannot deactivate your own account.' using errcode = 'P0001';
  end if;

  select * into v_target from public.staff_profiles where id = p_staff_id for update;
  if not found then
    raise exception 'Staff account not found.' using errcode = 'P0002';
  end if;

  if v_target.role = 'SUPER_ADMIN' and p_active = false then
    select count(*) into v_active_supers
    from public.staff_profiles where role = 'SUPER_ADMIN' and is_active;
    if v_active_supers <= 1 then
      raise exception 'The last active Super Admin cannot be deactivated.' using errcode = 'P0001';
    end if;
  end if;

  update public.staff_profiles set is_active = p_active where id = p_staff_id returning * into v_row;

  perform public.fn_audit(
    v_actor.id, v_actor.email,
    case when p_active then 'STAFF_ACTIVATED' else 'STAFF_DEACTIVATED' end,
    'staff_profile', v_row.id::text,
    jsonb_build_object('email', v_row.email, 'role', v_row.role)
  );

  return v_row;
end;
$$;

revoke all on function public.set_staff_active(uuid, boolean) from public, anon;
grant execute on function public.set_staff_active(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Refresh a reservation whose expiry passed (Super Admin only, audited)
-- ---------------------------------------------------------------------------
create or replace function public.renew_reservation(p_purchase_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_purchase public.purchases;
  v_settings public.raffle_settings;
  v_sold integer;
  v_reserved integer;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);
  select * into v_settings from public.raffle_settings where id = 1;

  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if not found then
    raise exception 'Purchase not found.' using errcode = 'P0002';
  end if;
  if v_purchase.status <> 'PENDING' then
    raise exception 'Only pending purchases can be renewed.' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('raffle_capacity_751_875'));
  select count(*) into v_sold from public.raffle_tickets;
  select coalesce(sum(quantity), 0) into v_reserved
    from public.purchases
    where status = 'PENDING' and reservation_expires_at > now() and id <> p_purchase_id;

  if v_sold + v_reserved + v_purchase.quantity > 125 then
    raise exception 'Not enough capacity to renew this reservation.' using errcode = 'P0001';
  end if;

  update public.purchases
  set reservation_expires_at = now() + make_interval(hours => v_settings.reservation_hours)
  where id = p_purchase_id
  returning * into v_purchase;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'RESERVATION_RENEWED', 'purchase', v_purchase.id::text,
    jsonb_build_object('expires_at', v_purchase.reservation_expires_at)
  );

  return jsonb_build_object('purchase_id', v_purchase.id, 'reservation_expires_at', v_purchase.reservation_expires_at);
end;
$$;

revoke all on function public.renew_reservation(uuid) from public, anon;
grant execute on function public.renew_reservation(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Audit a client-side action such as a CSV export
-- ---------------------------------------------------------------------------
create or replace function public.record_audit_event(
  p_action text,
  p_target_type text,
  p_target_id text,
  p_metadata jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN', 'VIEW_ONLY_ADMIN']::public.staff_role[]);
  perform public.fn_audit(v_actor.id, v_actor.email, p_action, p_target_type, p_target_id, coalesce(p_metadata, '{}'::jsonb));
end;
$$;

revoke all on function public.record_audit_event(text, text, text, jsonb) from public, anon;
grant execute on function public.record_audit_event(text, text, text, jsonb) to authenticated;

-- ===== 0004_storage.sql =====
-- 0004_storage.sql
-- Private bucket for payment proofs, public bucket for the GCash QR image.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('payment-proofs', 'payment-proofs', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('raffle-assets', 'raffle-assets', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Buyers may upload one proof into a dated folder. No read policy exists for
-- buyers, so the bucket stays private; staff read through signed URLs.
drop policy if exists payment_proofs_insert on storage.objects;
create policy payment_proofs_insert on storage.objects
for insert to anon, authenticated
with check (
  bucket_id = 'payment-proofs'
  and (storage.foldername(name))[1] ~ '^[0-9]{4}-[0-9]{2}$'
  and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
);

drop policy if exists payment_proofs_staff_select on storage.objects;
create policy payment_proofs_staff_select on storage.objects
for select to authenticated
using (bucket_id = 'payment-proofs' and public.is_active_staff());

-- Public QR asset: readable by anyone, writable by the Super Admin.
drop policy if exists raffle_assets_public_read on storage.objects;
create policy raffle_assets_public_read on storage.objects
for select to anon, authenticated
using (bucket_id = 'raffle-assets');

drop policy if exists raffle_assets_super_write on storage.objects;
create policy raffle_assets_super_write on storage.objects
for insert to authenticated
with check (bucket_id = 'raffle-assets' and public.current_staff_role() = 'SUPER_ADMIN');

drop policy if exists raffle_assets_super_update on storage.objects;
create policy raffle_assets_super_update on storage.objects
for update to authenticated
using (bucket_id = 'raffle-assets' and public.current_staff_role() = 'SUPER_ADMIN');

-- ===== 0005_logic_fixes.sql =====
-- 0005_logic_fixes.sql
-- Corrective migration (forward-only). Fixes found while testing the workflows
-- against a real Postgres database:
--
--  1. expire_reservations() always failed: it set reviewed_at but left
--     reviewed_by null, which broke purchases_reviewed_pair_check. Expired
--     purchases stayed PENDING forever. The check now only requires a review
--     time when a reviewer is recorded, and system expiry queues the rejection
--     email (when enabled) so the buyer learns what happened.
--  2. approve_purchase() / reject_purchase() on an already decided purchase
--     raised "function lower(purchase_status) does not exist" instead of a
--     readable message.
--  3. approve_purchase() now takes the same capacity lock as create_purchase()
--     and renew_reservation() (row lock first, like renew), so a submission cannot read the sold/reserved
--     counts halfway through an approval and over-reserve capacity.
--  4. create_purchase() checks the idempotency key after taking the lock, so a
--     double-click submits once instead of failing with a unique violation.
--  5. Sales cannot be opened while the ticket price is 0 or the GCash number is
--     empty (buyers would be told to pay PHP 0.00 to nobody).
--  6. get_dashboard_stats() reports pending purchases whose hold has expired.

-- ---------------------------------------------------------------------------
-- 1a. Review pair constraint: a reviewer always has a review time, but a system
--     action (reservation expiry) may have a time without a reviewer.
-- ---------------------------------------------------------------------------
alter table public.purchases drop constraint if exists purchases_reviewed_pair_check;
alter table public.purchases
  add constraint purchases_reviewed_pair_check check (reviewed_by is null or reviewed_at is not null);

-- ---------------------------------------------------------------------------
-- 1b. Expire stale reservations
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
  v_send_email boolean;
begin
  -- Only the service role or a Super Admin may run this.
  if coalesce(auth.role(), '') <> 'service_role' then
    perform public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);
  end if;

  select send_rejection_emails into v_send_email from public.raffle_settings where id = 1;

  for v_row in
    update public.purchases
    set status = 'REJECTED',
        rejection_reason = 'Reservation expired before review. No ticket numbers were assigned.',
        reviewed_at = now(),
        reviewed_by = null,
        reservation_expires_at = null
    where status = 'PENDING' and reservation_expires_at <= now()
    returning id, purchase_reference, buyer_email
  loop
    v_count := v_count + 1;

    if coalesce(v_send_email, true) then
      insert into public.email_outbox (purchase_id, notification_type, recipient_email)
      values (v_row.id, 'REJECTION', v_row.buyer_email)
      on conflict (purchase_id, notification_type) do nothing;
    end if;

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
-- 2 + 3. Approval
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

  -- Row lock first, then the capacity lock (same order as renew_reservation),
  -- so a concurrent submission never reads the sold/reserved counts halfway
  -- through an approval.
  perform pg_advisory_xact_lock(hashtext('raffle_capacity_751_875'));
  perform pg_advisory_xact_lock(hashtext('raffle_allocation_751_875'));

  if v_purchase.status <> 'PENDING' then
    raise exception 'This purchase is already %.', lower(v_purchase.status::text) using errcode = 'P0001';
  end if;

  if v_purchase.reservation_expires_at is null or v_purchase.reservation_expires_at <= now() then
    raise exception 'The reservation for this purchase has expired. It needs a new reservation before approval.'
      using errcode = 'P0001';
  end if;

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
-- 2. Rejection (expired reservations can be rejected too)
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
    raise exception 'This purchase is already %.', lower(v_purchase.status::text) using errcode = 'P0001';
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
-- 4. Public purchase submission (idempotency checked under the lock)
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
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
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

  if v_settings.ticket_price <= 0 then
    raise exception 'Ticket sales are not ready yet. Please try again later.' using errcode = 'P0001';
  end if;

  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(v_email) > 254 then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'Enter the buyer full name.' using errcode = '22023';
  end if;

  if p_section is null or p_section not in ('Section 1-1', 'Section 1-2', 'Section 1-3', 'Section 2-1') then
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

  -- Serialise capacity checks so two buyers cannot reserve the same capacity,
  -- and so two submits with the same idempotency key cannot both insert.
  perform pg_advisory_xact_lock(hashtext('raffle_capacity_751_875'));

  -- Idempotency: a repeated submit returns the first purchase reference only.
  if v_key is not null then
    select * into v_existing from public.purchases where idempotency_key = v_key;
    if found then
      return jsonb_build_object(
        'duplicate', true,
        'purchase_reference', v_existing.purchase_reference,
        'status', v_existing.status
      );
    end if;
  end if;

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
    v_key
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
-- 5. Settings update: refuse to open sales without a price and GCash number
-- ---------------------------------------------------------------------------
create or replace function public.update_raffle_settings(p_patch jsonb)
returns public.raffle_settings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_current public.raffle_settings;
  v_sales public.sales_status;
  v_row public.raffle_settings;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);
  select * into v_current from public.raffle_settings where id = 1;

  if p_patch ? 'sales_status' then
    v_sales := (p_patch ->> 'sales_status')::public.sales_status;
  else
    v_sales := v_current.sales_status;
  end if;

  update public.raffle_settings set
    raffle_title = coalesce(nullif(btrim(p_patch ->> 'raffle_title'), ''), raffle_title),
    raffle_description = coalesce(p_patch ->> 'raffle_description', raffle_description),
    terms_text = coalesce(p_patch ->> 'terms_text', terms_text),
    prize_details = coalesce(p_patch ->> 'prize_details', prize_details),
    draw_at = case when p_patch ? 'draw_at' then nullif(p_patch ->> 'draw_at', '')::timestamptz else draw_at end,
    organizer_contact_email = coalesce(btrim(p_patch ->> 'organizer_contact_email'), organizer_contact_email),
    gcash_number = coalesce(btrim(p_patch ->> 'gcash_number'), gcash_number),
    gcash_account_name = coalesce(btrim(p_patch ->> 'gcash_account_name'), gcash_account_name),
    payment_instructions = coalesce(p_patch ->> 'payment_instructions', payment_instructions),
    gcash_qr_path = case when p_patch ? 'gcash_qr_path' then p_patch ->> 'gcash_qr_path' else gcash_qr_path end,
    ticket_price = case when p_patch ? 'ticket_price' then (p_patch ->> 'ticket_price')::numeric else ticket_price end,
    reservation_hours = case when p_patch ? 'reservation_hours' then (p_patch ->> 'reservation_hours')::integer else reservation_hours end,
    send_rejection_emails = case when p_patch ? 'send_rejection_emails' then (p_patch ->> 'send_rejection_emails')::boolean else send_rejection_emails end,
    allow_viewer_proof_access = case when p_patch ? 'allow_viewer_proof_access' then (p_patch ->> 'allow_viewer_proof_access')::boolean else allow_viewer_proof_access end,
    sales_status = v_sales,
    updated_by = v_actor.id
  where id = 1
  returning * into v_row;

  if v_row.sales_status = 'OPEN' and (v_row.ticket_price <= 0 or btrim(v_row.gcash_number) = '') then
    raise exception 'Set a ticket price above 0 and the GCash number before opening sales.' using errcode = 'P0001';
  end if;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'SETTINGS_UPDATED', 'raffle_settings', '1',
    jsonb_build_object('changed_keys', (select jsonb_agg(key) from jsonb_object_keys(p_patch) as key),
                       'sales_status', v_row.sales_status)
  );

  return v_row;
exception
  when invalid_text_representation or numeric_value_out_of_range or check_violation then
    raise exception 'One of the setting values is not valid.' using errcode = '22023';
end;
$$;

revoke all on function public.update_raffle_settings(jsonb) from public, anon;
grant execute on function public.update_raffle_settings(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Dashboard statistics with expired-but-pending count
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
  v_pending_expired integer;
  v_rejected integer;
  v_approved integer;
  v_sales numeric(12, 2);
  v_total integer;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN', 'VIEW_ONLY_ADMIN']::public.staff_role[]);

  select count(*) into v_sold from public.raffle_tickets;
  select coalesce(sum(quantity), 0) into v_reserved
    from public.purchases where status = 'PENDING' and reservation_expires_at > now();
  select count(*), count(*) filter (where reservation_expires_at is null or reservation_expires_at <= now())
    into v_pending, v_pending_expired
    from public.purchases where status = 'PENDING';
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
    'pending_expired', v_pending_expired,
    'approved', v_approved,
    'rejected', v_rejected,
    'total_submissions', v_total,
    'approved_sales', v_sales
  );
end;
$$;

revoke all on function public.get_dashboard_stats() from public, anon;
grant execute on function public.get_dashboard_stats() to authenticated;

