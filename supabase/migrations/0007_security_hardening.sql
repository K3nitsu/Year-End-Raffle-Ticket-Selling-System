-- 0007_security_hardening.sql
-- Closes the ways a stranger could abuse the public buy form or storage:
--  * A purchase must point at a screenshot that was really uploaded, and one
--    screenshot can back only one purchase. Before this, any made-up path was
--    accepted, so a script could reserve every ticket without uploading.
--  * One email can have at most 3 purchases waiting for review.
--  * One network (IP address) can submit at most 10 purchases in 10 minutes.
--    Only a SHA-256 hash of the address is stored, never the address itself.
--  * Uploads to the private payment-proofs bucket are throttled and must use
--    the exact file name format the website creates.
--  * View-only staff can open payment screenshots only when the Super Admin
--    allows it in settings. Before this the storage rule let them read every
--    screenshot directly, even with that setting off.
--  * Functions that use pgcrypto also search the "extensions" schema, where
--    Supabase installs pgcrypto. Without it gen_random_bytes() and digest()
--    are not found and purchases fail.

-- ---------------------------------------------------------------------------
-- Columns and indexes
-- ---------------------------------------------------------------------------
alter table public.purchases add column if not exists client_ip_hash text;

create index if not exists purchases_client_ip_idx
  on public.purchases (client_ip_hash, created_at)
  where client_ip_hash is not null;

create index if not exists purchases_email_pending_idx
  on public.purchases (buyer_email_normalized)
  where status = 'PENDING';

-- One screenshot, one purchase. Skipped (with a notice) only if old data
-- already reuses a screenshot; the check in create_purchase still applies.
do $$
begin
  if exists (
    select 1 from public.purchases
    group by payment_proof_path having count(*) > 1
  ) then
    raise notice 'Some existing purchases share a screenshot; unique index not created.';
  else
    create unique index if not exists purchases_payment_proof_path_key
      on public.purchases (payment_proof_path);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Hash of the caller's IP address, from the headers PostgREST passes in.
-- Returns null outside an API request (SQL editor, tests).
create or replace function public.fn_client_ip_hash()
returns text
language plpgsql
stable
set search_path = public, extensions, pg_temp
as $$
declare
  v_headers json;
  v_ip text;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    return null;
  end;
  if v_headers is null then
    return null;
  end if;

  v_ip := coalesce(
    nullif(btrim(v_headers ->> 'cf-connecting-ip'), ''),
    nullif(btrim(v_headers ->> 'x-real-ip'), ''),
    nullif(btrim(split_part(v_headers ->> 'x-forwarded-for', ',', 1)), '')
  );
  if v_ip is null then
    return null;
  end if;

  return encode(digest('raffle-ip:' || lower(v_ip), 'sha256'), 'hex');
end;
$$;

revoke all on function public.fn_client_ip_hash() from public, anon, authenticated;

-- Global throttle for anonymous screenshot uploads.
create or replace function public.proof_upload_allowed()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select count(*) < 150
  from storage.objects
  where bucket_id = 'payment-proofs'
    and created_at > now() - interval '10 minutes';
$$;

revoke all on function public.proof_upload_allowed() from public;
grant execute on function public.proof_upload_allowed() to anon, authenticated;

-- Who may open payment screenshots. Same rule as the get-payment-proof-url
-- Edge Function.
create or replace function public.can_view_payment_proofs()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select sp.role in ('SUPER_ADMIN', 'APPROVAL_ADMIN')
        or (sp.role = 'VIEW_ONLY_ADMIN' and coalesce(s.allow_viewer_proof_access, false))
    from public.staff_profiles sp
    left join public.raffle_settings s on s.id = 1
    where sp.id = auth.uid() and sp.is_active
  ), false);
$$;

revoke all on function public.can_view_payment_proofs() from public, anon;
grant execute on function public.can_view_payment_proofs() to authenticated;

-- ---------------------------------------------------------------------------
-- Storage rules
-- ---------------------------------------------------------------------------
drop policy if exists payment_proofs_insert on storage.objects;
create policy payment_proofs_insert on storage.objects
for insert to anon, authenticated
with check (
  bucket_id = 'payment-proofs'
  and name ~ '^[0-9]{4}-[0-9]{2}/[A-Za-z0-9-]{1,64}\.(jpg|jpeg|png|webp)$'
  and public.proof_upload_allowed()
);

drop policy if exists payment_proofs_staff_select on storage.objects;
create policy payment_proofs_staff_select on storage.objects
for select to authenticated
using (bucket_id = 'payment-proofs' and public.can_view_payment_proofs());

-- ---------------------------------------------------------------------------
-- Public purchase submission
-- ---------------------------------------------------------------------------
create or replace function public.create_purchase(
  p_email text,
  p_full_name text,
  p_quantity integer,
  p_gcash_reference text,
  p_payment_proof_path text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_settings public.raffle_settings;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := btrim(coalesce(p_full_name, ''));
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_ip_hash text := public.fn_client_ip_hash();
  v_reference text;
  v_total numeric(10, 2);
  v_token text;
  v_sold integer;
  v_reserved integer;
  v_available integer;
  v_recent integer;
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

  if char_length(v_name) < 2 or char_length(v_name) > 120 or v_name ~ '[[:cntrl:]<>]' then
    raise exception 'Enter the buyer full name.' using errcode = '22023';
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

  if v_key is not null and char_length(v_key) > 100 then
    raise exception 'Invalid request.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('raffle_capacity_751_875'));

  -- A retry of the same submission returns the first result.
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

  -- The screenshot must really exist and must not back another purchase.
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'payment-proofs' and o.name = p_payment_proof_path
  ) then
    raise exception 'Upload a valid payment screenshot.' using errcode = '22023';
  end if;

  if exists (select 1 from public.purchases where payment_proof_path = p_payment_proof_path) then
    raise exception 'This screenshot was already used for another purchase.' using errcode = 'P0001';
  end if;

  -- Limits against fake bulk submissions.
  select count(*) into v_recent
  from public.purchases
  where buyer_email_normalized = v_email
    and status = 'PENDING'
    and reservation_expires_at > now();
  if v_recent >= 3 then
    raise exception 'This email already has 3 purchases waiting for review. Please wait for them to be checked.'
      using errcode = 'P0001';
  end if;

  if v_ip_hash is not null then
    select count(*) into v_recent
    from public.purchases
    where client_ip_hash = v_ip_hash
      and created_at > now() - interval '10 minutes';
    if v_recent >= 10 then
      raise exception 'Too many purchases from this network. Please wait a few minutes and try again.'
        using errcode = 'P0001';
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
    status, payment_proof_path, status_token_hash, reservation_expires_at, idempotency_key,
    client_ip_hash
  ) values (
    v_reference, v_email, v_email, v_name,
    null, null, p_quantity, v_settings.ticket_price, v_total,
    nullif(upper(btrim(coalesce(p_gcash_reference, ''))), ''),
    'PENDING', p_payment_proof_path,
    encode(digest(v_token, 'sha256'), 'hex'),
    now() + make_interval(hours => v_settings.reservation_hours),
    v_key,
    v_ip_hash
  )
  returning * into v_purchase;

  perform public.fn_audit(
    null, null, 'PURCHASE_SUBMITTED', 'purchase', v_purchase.id::text,
    jsonb_build_object('reference', v_reference, 'quantity', p_quantity, 'amount', v_total)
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

revoke all on function public.create_purchase(text, text, integer, text, text, text) from public;
grant execute on function public.create_purchase(text, text, integer, text, text, text) to anon, authenticated;

-- pgcrypto lives in the "extensions" schema on Supabase.
alter function public.get_purchase_status(text) set search_path = public, extensions, pg_temp;
alter function public.create_purchase(text, text, text, integer, text, text, text)
  set search_path = public, extensions, pg_temp;
