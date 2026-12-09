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
