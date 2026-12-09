-- 0006_open_to_everyone.sql
-- The raffle is now the MPC Year-End Convocation 2026 raffle and anyone can buy.
--  * program and section are no longer collected. The columns stay (nullable)
--    so earlier purchases keep their values.
--  * create_purchase() gets a version without p_section. The old 7-argument
--    version stays as a thin wrapper, so a browser still running the previous
--    build keeps working until it reloads.
--  * The default raffle title changes; a title still set to the old default is
--    renamed.

alter table public.purchases drop constraint if exists purchases_program_bscpe;
alter table public.purchases drop constraint if exists purchases_section_allowed;
alter table public.purchases alter column program drop not null;
alter table public.purchases alter column program drop default;
alter table public.purchases alter column section drop not null;

alter table public.raffle_settings alter column raffle_title set default 'MPC Year-End Convocation 2026';
update public.raffle_settings
set raffle_title = 'MPC Year-End Convocation 2026'
where id = 1 and raffle_title = 'BSCpE Year-End Raffle';

-- ---------------------------------------------------------------------------
-- Public purchase submission (no program, no section)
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

  perform pg_advisory_xact_lock(hashtext('raffle_capacity_751_875'));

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
    null, null, p_quantity, v_settings.ticket_price, v_total,
    nullif(upper(btrim(coalesce(p_gcash_reference, ''))), ''),
    'PENDING', p_payment_proof_path,
    encode(digest(v_token, 'sha256'), 'hex'),
    now() + make_interval(hours => v_settings.reservation_hours),
    v_key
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

-- Previous signature, kept for browsers that still run the old build.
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
language sql
security definer
set search_path = public
as $$
  select public.create_purchase(p_email, p_full_name, p_quantity, p_gcash_reference, p_payment_proof_path, p_idempotency_key);
$$;

revoke all on function public.create_purchase(text, text, text, integer, text, text, text) from public;
grant execute on function public.create_purchase(text, text, text, integer, text, text, text) to anon, authenticated;
