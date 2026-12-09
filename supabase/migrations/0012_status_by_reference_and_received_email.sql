-- 0012_status_by_reference_and_received_email.sql
--  * Buyers can check their purchase (and pay a remaining balance) with their
--    purchase reference plus the email they used. The private status link
--    still works. Lookups are limited per network to stop guessing.
--  * A "purchase received" email is queued for every new purchase, next to
--    the approval and rejection emails.

-- New email type. (Used only inside function bodies below, so it is safe to
-- add in the same run.)
alter type public.notification_type add value if not exists 'RECEIVED';

create or replace function public.fn_queue_received_email()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.email_outbox (purchase_id, notification_type, recipient_email)
  values (new.id, 'RECEIVED'::public.notification_type, new.buyer_email)
  on conflict (purchase_id, notification_type) do nothing;
  return new;
end;
$$;

revoke all on function public.fn_queue_received_email() from public, anon, authenticated;

drop trigger if exists purchases_queue_received_email on public.purchases;
create trigger purchases_queue_received_email
after insert on public.purchases
for each row execute function public.fn_queue_received_email();

-- ---------------------------------------------------------------------------
-- Lookup limit: 20 reference + email checks per network per 10 minutes.
-- ---------------------------------------------------------------------------
create table if not exists public.status_lookup_attempts (
  id bigint generated always as identity primary key,
  ip_hash text,
  attempted_at timestamptz not null default now()
);

create index if not exists status_lookup_attempts_ip_idx on public.status_lookup_attempts (ip_hash, attempted_at);

alter table public.status_lookup_attempts enable row level security;
revoke all on public.status_lookup_attempts from anon, authenticated;

-- Returns the purchase id for a reference + email, or null. Records the try.
create or replace function public.fn_find_purchase(p_reference text, p_email text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_ref text := upper(regexp_replace(coalesce(p_reference, ''), '\s', '', 'g'));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_ip text := public.fn_client_ip_hash();
  v_tries integer;
  v_id uuid;
begin
  if v_ref !~ '^YR-' then
    v_ref := 'YR-' || v_ref;
  end if;
  if v_ref !~ '^YR-[A-Z0-9]{10}$' or v_email = '' then
    return null;
  end if;

  if v_ip is not null then
    select count(*) into v_tries from public.status_lookup_attempts
    where ip_hash = v_ip and attempted_at > now() - interval '10 minutes';
    if v_tries >= 20 then
      raise exception 'Too many tries. Please wait 10 minutes and try again.' using errcode = 'P0001';
    end if;
  end if;

  insert into public.status_lookup_attempts (ip_hash) values (v_ip);
  delete from public.status_lookup_attempts where attempted_at < now() - interval '1 day';

  select id into v_id from public.purchases
  where purchase_reference = v_ref and buyer_email_normalized = v_email;
  return v_id;
end;
$$;

revoke all on function public.fn_find_purchase(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Status JSON shared by both lookups.
-- ---------------------------------------------------------------------------
create or replace function public.fn_purchase_status_json(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_purchase public.purchases;
  v_numbers integer[];
begin
  select * into v_purchase from public.purchases where id = p_id;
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
    'payment_method', v_purchase.payment_method,
    'amount_paid', v_purchase.amount_paid,
    'balance_due', case when v_purchase.amount_paid is null then 0
                        else greatest(v_purchase.total_amount - v_purchase.amount_paid, 0) end,
    'change_due', case when v_purchase.amount_paid is null then 0
                       else greatest(v_purchase.amount_paid - v_purchase.total_amount, 0) end,
    'top_up_due_at', case when v_purchase.status = 'PENDING' then v_purchase.top_up_due_at end,
    'status', v_purchase.status,
    'ticket_numbers', to_jsonb(v_numbers),
    'created_at', v_purchase.created_at,
    'reviewed_at', v_purchase.reviewed_at,
    'rejection_reason', case when v_purchase.status = 'REJECTED' then v_purchase.rejection_reason end
  );
end;
$$;

revoke all on function public.fn_purchase_status_json(uuid) from public, anon, authenticated;

create or replace function public.get_purchase_status(p_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_id uuid;
begin
  if p_token is null or char_length(btrim(p_token)) < 32 then
    return null;
  end if;
  perform public.fn_enforce_unpaid_balances();
  select id into v_id from public.purchases
  where status_token_hash = encode(digest(btrim(p_token), 'sha256'), 'hex');
  if v_id is null then
    return null;
  end if;
  return public.fn_purchase_status_json(v_id);
end;
$$;

revoke all on function public.get_purchase_status(text) from public;
grant execute on function public.get_purchase_status(text) to anon, authenticated;

create or replace function public.get_purchase_status_by_reference(p_reference text, p_email text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_id uuid;
begin
  perform public.fn_enforce_unpaid_balances();
  v_id := public.fn_find_purchase(p_reference, p_email);
  if v_id is null then
    return null;
  end if;
  return public.fn_purchase_status_json(v_id);
end;
$$;

revoke all on function public.get_purchase_status_by_reference(text, text) from public;
grant execute on function public.get_purchase_status_by_reference(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Pay the rest: one internal function, two ways in (status link, or
-- reference + email).
-- ---------------------------------------------------------------------------
create or replace function public.fn_submit_top_up(
  p_purchase_id uuid,
  p_gcash_reference text,
  p_payment_proof_path text,
  p_receipt_amount numeric,
  p_payment_method text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_purchase public.purchases;
  v_gcash_ref text := upper(regexp_replace(coalesce(p_gcash_reference, ''), '[^A-Za-z0-9]', '', 'g'));
  v_method text := upper(btrim(coalesce(p_payment_method, '')));
  v_amount numeric(10, 2);
  v_paid numeric(10, 2);
  v_recent integer;
begin
  perform public.fn_enforce_unpaid_balances();

  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if not found then
    raise exception 'No purchase matches these details.' using errcode = 'P0001';
  end if;

  if v_purchase.status <> 'PENDING'
     or v_purchase.amount_paid is null
     or v_purchase.amount_paid >= v_purchase.total_amount
     or v_purchase.top_up_due_at is null then
    raise exception 'This purchase does not owe any balance.' using errcode = 'P0001';
  end if;

  if v_purchase.top_up_due_at <= now() then
    raise exception 'The deadline to pay the balance has passed.' using errcode = 'P0001';
  end if;

  if p_payment_proof_path is null
     or p_payment_proof_path !~ '^[0-9]{4}-[0-9]{2}/[A-Za-z0-9-]{1,64}\.(jpg|jpeg|png|webp)$'
     or not exists (
       select 1 from storage.objects o
       where o.bucket_id = 'payment-proofs' and o.name = p_payment_proof_path
     ) then
    raise exception 'Upload a valid payment screenshot.' using errcode = '22023';
  end if;

  if not public.fn_payment_reference_valid(v_method, v_gcash_ref) then
    raise exception 'We could not read the reference number in your receipt. Upload the full screenshot with the reference number clearly visible.'
      using errcode = '22023';
  end if;

  if not public.fn_payment_method_enabled(v_method) then
    raise exception 'Choose a payment method that is offered on this page.' using errcode = '22023';
  end if;

  if p_receipt_amount is null or p_receipt_amount <= 0 or p_receipt_amount > 1000000 then
    raise exception 'We could not read the amount in your receipt. Upload the full screenshot with the amount clearly visible.'
      using errcode = '22023';
  end if;
  v_amount := round(p_receipt_amount, 2);

  if public.fn_gcash_reference_used(v_gcash_ref) then
    raise exception 'This receipt (reference number) was already used for another purchase.' using errcode = 'P0001';
  end if;
  if public.fn_proof_path_used(p_payment_proof_path) then
    raise exception 'This screenshot was already used for another purchase.' using errcode = 'P0001';
  end if;

  select count(*) into v_recent from public.purchase_top_ups where purchase_id = v_purchase.id;
  if v_recent >= 5 then
    raise exception 'Too many receipts for this purchase. Contact the SSC staff.' using errcode = 'P0001';
  end if;

  insert into public.purchase_top_ups (purchase_id, payment_method, gcash_reference, payment_proof_path, amount)
  values (v_purchase.id, v_method, v_gcash_ref, p_payment_proof_path, v_amount);

  v_paid := v_purchase.amount_paid + v_amount;
  update public.purchases
  set amount_paid = v_paid,
      top_up_due_at = case when v_paid >= total_amount then null else top_up_due_at end
  where id = v_purchase.id;

  perform public.fn_audit(
    null, null, 'PURCHASE_TOP_UP', 'purchase', v_purchase.id::text,
    jsonb_build_object('reference', v_purchase.purchase_reference, 'amount', v_amount, 'paid', v_paid)
  );

  return jsonb_build_object(
    'purchase_reference', v_purchase.purchase_reference,
    'amount_paid', v_paid,
    'total_amount', v_purchase.total_amount,
    'balance_due', greatest(v_purchase.total_amount - v_paid, 0),
    'change_due', greatest(v_paid - v_purchase.total_amount, 0),
    'top_up_due_at', case when v_paid >= v_purchase.total_amount then null else v_purchase.top_up_due_at end
  );
end;
$$;


revoke all on function public.fn_submit_top_up(uuid, text, text, numeric, text) from public, anon, authenticated;

create or replace function public.submit_top_up(
  p_token text,
  p_gcash_reference text,
  p_payment_proof_path text,
  p_receipt_amount numeric,
  p_payment_method text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_id uuid;
begin
  if p_token is null or char_length(btrim(p_token)) < 32 then
    raise exception 'Open the private status link from your purchase.' using errcode = '22023';
  end if;
  select id into v_id from public.purchases
  where status_token_hash = encode(digest(btrim(p_token), 'sha256'), 'hex');
  if v_id is null then
    raise exception 'No purchase matches this link.' using errcode = 'P0001';
  end if;
  return public.fn_submit_top_up(v_id, p_gcash_reference, p_payment_proof_path, p_receipt_amount, p_payment_method);
end;
$$;

revoke all on function public.submit_top_up(text, text, text, numeric, text) from public;
grant execute on function public.submit_top_up(text, text, text, numeric, text) to anon, authenticated;

create or replace function public.submit_top_up_by_reference(
  p_reference text,
  p_email text,
  p_gcash_reference text,
  p_payment_proof_path text,
  p_receipt_amount numeric,
  p_payment_method text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_id uuid;
begin
  v_id := public.fn_find_purchase(p_reference, p_email);
  if v_id is null then
    -- Returned, not raised, so the lookup attempt is kept for the limit.
    return jsonb_build_object('error', 'No purchase matches this reference and email.');
  end if;
  return public.fn_submit_top_up(v_id, p_gcash_reference, p_payment_proof_path, p_receipt_amount, p_payment_method);
end;
$$;

revoke all on function public.submit_top_up_by_reference(text, text, text, text, numeric, text) from public;
grant execute on function public.submit_top_up_by_reference(text, text, text, text, numeric, text) to anon, authenticated;
