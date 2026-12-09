-- Raffle database setup, part 4 of 4. Run parts 1, 2, 3 and 4 in order,
-- each in a new empty query in the Supabase SQL Editor. Safe to run again.

-- ===== 0010_receipt_amount_check.sql =====
-- 0010_receipt_amount_check.sql
-- Online payments: GCash and Maya.
--  * Each method has its own account details in raffle_settings; a method is
--    offered to buyers only when its account number is filled in.
--  * Every purchase and top-up records the method and the reference number
--    read from that receipt (column gcash_reference keeps its old name but
--    holds the reference of any method).
-- The amount on the receipt is checked against the total for the tickets
-- requested, so nobody can pay for 1 ticket and claim 3.
--  * The website reads the amount from the screenshot (OCR, in the buyer's
--    browser) and sends it as p_receipt_amount.
--  * Exact amount: the purchase goes to staff review as before.
--  * Too little: the purchase is saved, but it owes a balance. The buyer must
--    send the rest by GCash and upload that receipt (submit_top_up) before the
--    reservation ends. Staff cannot approve it while a balance is owed.
--    If the balance is not paid in time, the purchase becomes invalid and the
--    email is banned, so the raffle accepts no more purchases from it.
--  * Too much: the purchase is accepted; the buyer collects the change from
--    SSC staff.
--  * Earlier create_purchase versions cannot check the amount, so they now ask
--    the buyer to reload the page (which loads the current website).

-- Payment accounts besides GCash.
alter table public.raffle_settings add column if not exists maya_number text not null default '';
alter table public.raffle_settings add column if not exists maya_account_name text not null default '';
alter table public.raffle_settings add column if not exists maya_qr_path text;

alter table public.purchases add column if not exists payment_method text not null default 'GCASH';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'purchases_payment_method_check') then
    alter table public.purchases
      add constraint purchases_payment_method_check check (payment_method in ('GCASH', 'MAYA'));
  end if;
end;
$$;

alter table public.purchases add column if not exists receipt_amount numeric(10, 2);
alter table public.purchases add column if not exists amount_paid numeric(10, 2);
alter table public.purchases add column if not exists top_up_due_at timestamptz;
alter table public.purchases add column if not exists unpaid_balance_banned_at timestamptz;

-- Extra receipts sent to pay the rest of a purchase.
create table if not exists public.purchase_top_ups (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.purchases (id) on delete cascade,
  payment_method text not null default 'GCASH',
  gcash_reference text not null,
  payment_proof_path text not null,
  amount numeric(10, 2) not null,
  created_at timestamptz not null default now(),
  constraint purchase_top_ups_amount_positive check (amount > 0),
  constraint purchase_top_ups_method_check check (payment_method in ('GCASH', 'MAYA')),
  constraint purchase_top_ups_reference_format check (gcash_reference ~ '^[A-Z0-9]{6,32}$')
);

create unique index if not exists purchase_top_ups_reference_key on public.purchase_top_ups (gcash_reference);
create unique index if not exists purchase_top_ups_proof_key on public.purchase_top_ups (payment_proof_path);
create index if not exists purchase_top_ups_purchase_idx on public.purchase_top_ups (purchase_id, created_at);
create index if not exists purchases_top_up_due_idx on public.purchases (top_up_due_at) where top_up_due_at is not null;

alter table public.purchase_top_ups enable row level security;

drop policy if exists purchase_top_ups_select on public.purchase_top_ups;
create policy purchase_top_ups_select on public.purchase_top_ups
for select to authenticated
using (public.is_active_staff());

revoke insert, update, delete on public.purchase_top_ups from anon, authenticated;
revoke all on public.purchase_top_ups from anon;
grant select on public.purchase_top_ups to authenticated;

-- ---------------------------------------------------------------------------
-- Reference numbers: the shape each payment app prints on its receipt.
-- ---------------------------------------------------------------------------
create or replace function public.fn_payment_reference_valid(p_method text, p_reference text)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case p_method
    when 'GCASH' then coalesce(p_reference, '') ~ '^[0-9]{10,13}$'
    when 'MAYA' then coalesce(p_reference, '') ~ '^[A-Z0-9]{8,20}$'
    else false
  end;
$$;

-- Is a payment method switched on (its account number filled in)?
create or replace function public.fn_payment_method_enabled(p_method text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select case p_method
      when 'GCASH' then btrim(s.gcash_number) <> ''
      when 'MAYA' then btrim(s.maya_number) <> ''
      else false
    end
    from public.raffle_settings s where s.id = 1
  ), false);
$$;

revoke all on function public.fn_payment_method_enabled(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Is this reference number or screenshot already behind a purchase or top-up?
-- ---------------------------------------------------------------------------
create or replace function public.fn_gcash_reference_used(p_reference text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.purchases p
    where p.gcash_reference = p_reference
      and (
        p.status <> 'REJECTED'
        or exists (select 1 from public.banned_buyers b where b.purchase_id = p.id)
      )
  ) or exists (
    select 1 from public.purchase_top_ups t where t.gcash_reference = p_reference
  );
$$;

revoke all on function public.fn_gcash_reference_used(text) from public, anon, authenticated;

create or replace function public.fn_proof_path_used(p_path text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.purchases where payment_proof_path = p_path)
      or exists (select 1 from public.purchase_top_ups where payment_proof_path = p_path);
$$;

revoke all on function public.fn_proof_path_used(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Banned-email message (covers fake payments and unpaid balances)
-- ---------------------------------------------------------------------------
create or replace function public.fn_block_banned_buyer()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1 from public.banned_buyers b
    where b.email_normalized = lower(btrim(new.buyer_email_normalized))
  ) then
    raise exception 'This email can no longer join the raffle because of a payment problem (a fake payment or an unpaid balance). Contact the organizers if you think this is a mistake.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Staff cannot approve a purchase that still owes money.
-- ---------------------------------------------------------------------------
create or replace function public.fn_block_unpaid_approval()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'APPROVED' and old.status <> 'APPROVED'
     and new.amount_paid is not null and new.amount_paid < new.total_amount then
    raise exception 'This buyer still owes PHP %. Wait for the receipt of the remaining balance before approving.',
      to_char(new.total_amount - new.amount_paid, 'FM999,990.00')
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.fn_block_unpaid_approval() from public, anon, authenticated;

drop trigger if exists purchases_block_unpaid_approval on public.purchases;
create trigger purchases_block_unpaid_approval
before update of status on public.purchases
for each row execute function public.fn_block_unpaid_approval();

-- ---------------------------------------------------------------------------
-- Unpaid balance after the deadline: invalid purchase and banned email.
-- Runs on every purchase, top-up and status check, and from staff pages.
-- ---------------------------------------------------------------------------
create or replace function public.fn_enforce_unpaid_balances()
returns integer
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_row public.purchases;
  v_other public.purchases;
  v_send boolean;
  v_count integer := 0;
begin
  select send_rejection_emails into v_send from public.raffle_settings where id = 1;

  for v_row in
    select * from public.purchases
    where top_up_due_at is not null
      and top_up_due_at <= now()
      and unpaid_balance_banned_at is null
      and amount_paid is not null
      and amount_paid < total_amount
      -- Still waiting, or closed by the system when its reservation ran out.
      and (status = 'PENDING' or (status = 'REJECTED' and reviewed_by is null))
    for update skip locked
  loop
    update public.purchases
    set unpaid_balance_banned_at = now(),
        top_up_due_at = null
    where id = v_row.id;

    if v_row.status = 'PENDING' then
      update public.purchases
      set status = 'REJECTED',
          rejection_reason = 'The remaining balance was not paid before the deadline, so this purchase is invalid.',
          reviewed_by = null,
          reviewed_at = now(),
          reservation_expires_at = null
      where id = v_row.id;

      if coalesce(v_send, true) then
        insert into public.email_outbox (purchase_id, notification_type, recipient_email)
        values (v_row.id, 'REJECTION', v_row.buyer_email)
        on conflict (purchase_id, notification_type) do nothing;
      end if;
    end if;

    insert into public.banned_buyers (email_normalized, reason, purchase_id, banned_by)
    values (
      v_row.buyer_email_normalized,
      'Did not pay the remaining balance of ' || v_row.purchase_reference || ' before the deadline.',
      v_row.id,
      null
    )
    on conflict (email_normalized) do nothing;

    for v_other in
      select * from public.purchases
      where buyer_email_normalized = v_row.buyer_email_normalized
        and status = 'PENDING'
        and id <> v_row.id
      for update
    loop
      update public.purchases
      set status = 'REJECTED',
          rejection_reason = 'Another purchase from this email was left unpaid.',
          reviewed_by = null,
          reviewed_at = now(),
          reservation_expires_at = null,
          top_up_due_at = null
      where id = v_other.id;

      if coalesce(v_send, true) then
        insert into public.email_outbox (purchase_id, notification_type, recipient_email)
        values (v_other.id, 'REJECTION', v_other.buyer_email)
        on conflict (purchase_id, notification_type) do nothing;
      end if;
    end loop;

    perform public.fn_audit(
      null, 'system', 'BUYER_BANNED_UNPAID', 'purchase', v_row.id::text,
      jsonb_build_object(
        'reference', v_row.purchase_reference,
        'email', v_row.buyer_email_normalized,
        'amount_paid', v_row.amount_paid,
        'total_amount', v_row.total_amount
      )
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.fn_enforce_unpaid_balances() from public, anon, authenticated;

-- Staff pages call this so the list is up to date.
create or replace function public.enforce_unpaid_balances()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_active_staff() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return public.fn_enforce_unpaid_balances();
end;
$$;

revoke all on function public.enforce_unpaid_balances() from public, anon;
grant execute on function public.enforce_unpaid_balances() to authenticated, service_role;

-- If pg_cron is enabled, also run it every 10 minutes.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'enforce-unpaid-balances';
    perform cron.schedule('enforce-unpaid-balances', '*/10 * * * *', 'select public.fn_enforce_unpaid_balances()');
  end if;
end;
$$;

drop function if exists public.create_purchase(text, text, integer, text, text, text, numeric);

create or replace function public.create_purchase(
  p_email text,
  p_full_name text,
  p_quantity integer,
  p_gcash_reference text,
  p_payment_proof_path text,
  p_idempotency_key text,
  p_receipt_amount numeric,
  p_payment_method text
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
  v_gcash_ref text := upper(regexp_replace(coalesce(p_gcash_reference, ''), '[^A-Za-z0-9]', '', 'g'));
  v_method text := upper(btrim(coalesce(p_payment_method, '')));
  v_reference text;
  v_total numeric(10, 2);
  v_paid numeric(10, 2);
  v_due timestamptz;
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

  if not public.fn_payment_method_enabled(v_method) then
    raise exception 'Choose a payment method that is offered on this page.' using errcode = '22023';
  end if;

  if not public.fn_payment_reference_valid(v_method, v_gcash_ref) then
    raise exception 'We could not read the reference number in your receipt. Upload the full screenshot with the reference number clearly visible.'
      using errcode = '22023';
  end if;

  -- Amount on the receipt. Less than the total is allowed (the buyer pays
  -- the rest later), but it must cover at least one ticket.
  v_total := round(v_settings.ticket_price * p_quantity, 2);
  if p_receipt_amount is null or p_receipt_amount <= 0 or p_receipt_amount > 1000000 then
    raise exception 'We could not read the amount in your receipt. Upload the full screenshot with the amount clearly visible.'
      using errcode = '22023';
  end if;
  v_paid := round(p_receipt_amount, 2);
  if v_paid < least(v_total, v_settings.ticket_price) then
    raise exception 'Your receipt shows PHP %, which is less than the price of one ticket (PHP %).',
      to_char(v_paid, 'FM999,990.00'), to_char(v_settings.ticket_price, 'FM999,990.00')
      using errcode = 'P0001';
  end if;

  if v_key is not null and char_length(v_key) > 100 then
    raise exception 'Invalid request.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('raffle_capacity_751_875'));
  perform public.fn_enforce_unpaid_balances();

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

  -- The same GCash receipt cannot be used twice.
  if public.fn_gcash_reference_used(v_gcash_ref) then
    raise exception 'This receipt (reference number) was already used for another purchase.' using errcode = 'P0001';
  end if;

  if public.fn_proof_path_used(p_payment_proof_path) then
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
  v_token := encode(gen_random_bytes(32), 'hex');

  insert into public.purchases (
    purchase_reference, buyer_email, buyer_email_normalized, buyer_full_name,
    program, section, quantity, unit_price, total_amount, gcash_reference,
    status, payment_proof_path, status_token_hash, reservation_expires_at, idempotency_key,
    client_ip_hash, receipt_amount, amount_paid, top_up_due_at, payment_method
  ) values (
    v_reference, v_email, v_email, v_name,
    null, null, p_quantity, v_settings.ticket_price, v_total,
    v_gcash_ref,
    'PENDING', p_payment_proof_path,
    encode(digest(v_token, 'sha256'), 'hex'),
    now() + make_interval(hours => v_settings.reservation_hours),
    v_key,
    v_ip_hash,
    v_paid,
    v_paid,
    case when v_paid < v_total then now() + make_interval(hours => v_settings.reservation_hours) end,
    v_method
  )
  returning * into v_purchase;

  perform public.fn_audit(
    null, null, 'PURCHASE_SUBMITTED', 'purchase', v_purchase.id::text,
    jsonb_build_object('reference', v_reference, 'quantity', p_quantity, 'amount', v_total, 'paid', v_paid)
  );

  return jsonb_build_object(
    'duplicate', false,
    'purchase_id', v_purchase.id,
    'purchase_reference', v_reference,
    'status', v_purchase.status,
    'status_token', v_token,
    'quantity', p_quantity,
    'total_amount', v_total,
    'reservation_expires_at', v_purchase.reservation_expires_at,
    'amount_paid', v_paid,
    'balance_due', greatest(v_total - v_paid, 0),
    'change_due', greatest(v_paid - v_total, 0),
    'top_up_due_at', v_purchase.top_up_due_at
  );
end;
$$;

revoke all on function public.create_purchase(text, text, integer, text, text, text, numeric, text) from public;
grant execute on function public.create_purchase(text, text, integer, text, text, text, numeric, text) to anon, authenticated;


-- Older signatures: no receipt amount, so refuse and ask for a reload.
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
set search_path = public, pg_temp
as $$
begin
  raise exception 'This page is out of date. Please reload the page and try again.' using errcode = 'P0001';
end;
$$;

revoke all on function public.create_purchase(text, text, integer, text, text, text) from public;
grant execute on function public.create_purchase(text, text, integer, text, text, text) to anon, authenticated;


-- ---------------------------------------------------------------------------
-- Pay the rest: the buyer uploads the receipt of the extra GCash payment.
-- The status token (from the buyer's private status link) identifies the
-- purchase.
-- ---------------------------------------------------------------------------
drop function if exists public.submit_top_up(text, text, text, numeric);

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
  v_purchase public.purchases;
  v_gcash_ref text := upper(regexp_replace(coalesce(p_gcash_reference, ''), '[^A-Za-z0-9]', '', 'g'));
  v_method text := upper(btrim(coalesce(p_payment_method, '')));
  v_amount numeric(10, 2);
  v_paid numeric(10, 2);
  v_recent integer;
begin
  if p_token is null or char_length(btrim(p_token)) < 32 then
    raise exception 'Open the private status link from your purchase.' using errcode = '22023';
  end if;

  perform public.fn_enforce_unpaid_balances();

  select * into v_purchase from public.purchases
  where status_token_hash = encode(digest(btrim(p_token), 'sha256'), 'hex')
  for update;
  if not found then
    raise exception 'No purchase matches this link.' using errcode = 'P0001';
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

revoke all on function public.submit_top_up(text, text, text, numeric, text) from public;
grant execute on function public.submit_top_up(text, text, text, numeric, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Status page: also shows what was paid and any balance or change.
-- ---------------------------------------------------------------------------
create or replace function public.get_purchase_status(p_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_purchase public.purchases;
  v_numbers integer[];
begin
  if p_token is null or char_length(btrim(p_token)) < 32 then
    return null;
  end if;

  perform public.fn_enforce_unpaid_balances();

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

revoke all on function public.get_purchase_status(text) from public;
grant execute on function public.get_purchase_status(text) to anon, authenticated;


-- ---------------------------------------------------------------------------
-- Settings: Maya account. Sales can open with either method set.
-- ---------------------------------------------------------------------------
create or replace function public.update_raffle_settings(p_patch jsonb)
returns public.raffle_settings
language plpgsql
security definer
set search_path = public, pg_temp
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
    maya_number = coalesce(btrim(p_patch ->> 'maya_number'), maya_number),
    maya_account_name = coalesce(btrim(p_patch ->> 'maya_account_name'), maya_account_name),
    maya_qr_path = case when p_patch ? 'maya_qr_path' then p_patch ->> 'maya_qr_path' else maya_qr_path end,
    ticket_price = case when p_patch ? 'ticket_price' then (p_patch ->> 'ticket_price')::numeric else ticket_price end,
    reservation_hours = case when p_patch ? 'reservation_hours' then (p_patch ->> 'reservation_hours')::integer else reservation_hours end,
    send_rejection_emails = case when p_patch ? 'send_rejection_emails' then (p_patch ->> 'send_rejection_emails')::boolean else send_rejection_emails end,
    allow_viewer_proof_access = case when p_patch ? 'allow_viewer_proof_access' then (p_patch ->> 'allow_viewer_proof_access')::boolean else allow_viewer_proof_access end,
    sales_status = v_sales,
    updated_by = v_actor.id
  where id = 1
  returning * into v_row;

  if v_row.sales_status = 'OPEN' and (
    v_row.ticket_price <= 0
    or (btrim(v_row.gcash_number) = '' and btrim(v_row.maya_number) = '')
  ) then
    raise exception 'Set a ticket price above 0 and a GCash or Maya account before opening sales.'
      using errcode = 'P0001';
  end if;

  -- The QR image must be one the staff uploaded to the public assets bucket.
  if coalesce(v_row.maya_qr_path, '') ~ '[^A-Za-z0-9._/-]' then
    raise exception 'One of the setting values is not valid.' using errcode = '22023';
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

-- ===== 0011_one_qr_for_gcash_and_maya.sql =====
-- 0011_one_qr_for_gcash_and_maya.sql
-- One receiving account: the GCash QR is a QR Ph code, so Maya users can scan
-- and pay it too. The buyer still says which app they paid with, because the
-- receipt comes from that app (GCash "Ref No." or Maya "Reference ID").
-- Both choices are on whenever the GCash number is set. The maya_* settings
-- columns from 0010 are no longer used by the website.

create or replace function public.fn_payment_method_enabled(p_method text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select p_method in ('GCASH', 'MAYA')
       and (btrim(s.gcash_number) <> '' or btrim(s.maya_number) <> '')
    from public.raffle_settings s where s.id = 1
  ), false);
$$;

revoke all on function public.fn_payment_method_enabled(text) from public, anon, authenticated;

