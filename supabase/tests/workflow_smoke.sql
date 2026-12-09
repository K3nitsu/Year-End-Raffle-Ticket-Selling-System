-- workflow_smoke.sql
-- End-to-end smoke test of the purchase workflow functions. Runs inside a
-- transaction and rolls back, so it leaves no data behind. Run it in a test
-- project (never production) after applying the migrations:
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/workflow_smoke.sql
-- Any failed check raises an exception and stops the script.

begin;

insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000aa', 'smoke-owner@example.com');
insert into public.staff_profiles (id, email, full_name, role)
values ('00000000-0000-4000-8000-0000000000aa', 'smoke-owner@example.com', 'Smoke Owner', 'SUPER_ADMIN');

-- Screenshots the buyers "uploaded".
insert into storage.objects (bucket_id, name) values
  ('payment-proofs', '2026-12/smoke-a.png'),
  ('payment-proofs', '2026-12/smoke-b.png');

do $$
declare
  v_a jsonb;
  v_b jsonb;
  v_dup jsonb;
  v_numbers jsonb;
  v_expired integer;
  v_message text;
begin
  -- Act as the Super Admin for settings and approvals.
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000aa', true);

  begin
    perform public.update_raffle_settings('{"ticket_price": 0, "gcash_number": "", "sales_status": "OPEN"}');
    raise exception 'FAIL: sales opened with a zero price';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  perform public.update_raffle_settings('{"ticket_price": 50, "gcash_number": "09170000000", "sales_status": "OPEN"}');

  v_a := public.create_purchase('a@example.com', 'Smoke A', 3, '1029384756001', '2026-12/smoke-a.png', 'smoke-key-a', 150, 'GCASH');
  v_dup := public.create_purchase('a@example.com', 'Smoke A', 3, '1029384756001', '2026-12/smoke-a.png', 'smoke-key-a', 150, 'GCASH');
  if (v_dup ->> 'duplicate')::boolean is not true then raise exception 'FAIL: idempotent resubmit created a second purchase'; end if;
  if (v_a ->> 'total_amount')::numeric <> 150 then raise exception 'FAIL: total should be 150, got %', v_a ->> 'total_amount'; end if;

  -- Older signatures cannot check the receipt amount: they ask for a reload.
  begin
    perform public.create_purchase('b@example.com', 'Smoke B', 'Section 2-1', 2, '1029384756002', '2026-12/smoke-b.png', 'smoke-key-b');
    raise exception 'FAIL: old signature still accepted a purchase';
  exception when others then
    if sqlerrm not like 'This page is out of date%' then raise exception 'FAIL: unexpected old-signature message: %', sqlerrm; end if;
  end;

  -- Less than one ticket's price is refused outright.
  begin
    perform public.create_purchase('b@example.com', 'Smoke B', 2, '1029384756002', '2026-12/smoke-b.png', 'smoke-key-b0', 10, 'GCASH');
    raise exception 'FAIL: a receipt below one ticket price was accepted';
  exception when others then
    if sqlerrm not like 'Your receipt shows PHP 10.00, which is less than the price of one ticket%' then
      raise exception 'FAIL: unexpected low-amount message: %', sqlerrm;
    end if;
  end;
  v_b := public.create_purchase('b@example.com', 'Smoke B', 2, '1029384756002', '2026-12/smoke-b.png', 'smoke-key-b', 100, 'GCASH');
  if (select receipt_amount from public.purchases where purchase_reference = v_b ->> 'purchase_reference') <> 100 then
    raise exception 'FAIL: receipt amount not stored';
  end if;
  if (v_b ->> 'balance_due')::numeric <> 0 or (v_b ->> 'change_due')::numeric <> 0 then
    raise exception 'FAIL: exact payment reported a balance or change: %', v_b;
  end if;
  update public.purchases set reservation_expires_at = now() - interval '1 minute'
  where purchase_reference = v_b ->> 'purchase_reference';

  v_numbers := public.approve_purchase((v_a ->> 'purchase_id')::uuid) -> 'ticket_numbers';
  if jsonb_array_length(v_numbers) <> 3 then raise exception 'FAIL: expected 3 ticket numbers, got %', v_numbers; end if;

  begin
    perform public.approve_purchase((v_a ->> 'purchase_id')::uuid);
    raise exception 'FAIL: a purchase was approved twice';
  exception when others then
    v_message := sqlerrm;
    if v_message like 'FAIL:%' then raise; end if;
    if v_message <> 'This purchase is already approved.' then
      raise exception 'FAIL: unexpected double-approval message: %', v_message;
    end if;
  end;

  -- Expiry job (service role) rejects the stale reservation and queues an email.
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_expired := public.expire_reservations();
  if v_expired < 1 then raise exception 'FAIL: expire_reservations() released nothing'; end if;
  if not exists (
    select 1 from public.purchases
    where purchase_reference = v_b ->> 'purchase_reference' and status = 'REJECTED'
  ) then
    raise exception 'FAIL: expired purchase is not rejected';
  end if;

  if (select count(*) from public.raffle_tickets) <> (select count(distinct ticket_number) from public.raffle_tickets) then
    raise exception 'FAIL: duplicate ticket numbers';
  end if;

  raise notice 'workflow_smoke: all checks passed';
end;
$$;

-- Short and extra payments.
insert into storage.objects (bucket_id, name) values
  ('payment-proofs', '2026-12/smoke-c.png'),
  ('payment-proofs', '2026-12/smoke-c2.png'),
  ('payment-proofs', '2026-12/smoke-c3.png'),
  ('payment-proofs', '2026-12/smoke-d.png'),
  ('payment-proofs', '2026-12/smoke-e.png'),
  ('payment-proofs', '2026-12/smoke-e2.png'),
  ('payment-proofs', '2026-12/smoke-f.png'),
  ('payment-proofs', '2026-12/smoke-m.png'),
  ('payment-proofs', '2026-12/smoke-m2.png'),
  ('payment-proofs', '2026-12/smoke-k.png');

do $$
declare
  v_c jsonb;
  v_d jsonb;
  v_e jsonb;
  v_r jsonb;
  v_status jsonb;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000aa', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  -- Paid 50 for 3 tickets (150): saved, owes 100.
  v_c := public.create_purchase('c@example.com', 'Smoke C', 3, '1029384756010', '2026-12/smoke-c.png', 'smoke-key-c', 50, 'GCASH');
  if (v_c ->> 'balance_due')::numeric <> 100 or v_c ->> 'top_up_due_at' is null then
    raise exception 'FAIL: short payment should owe 100 with a deadline: %', v_c;
  end if;

  begin
    perform public.approve_purchase((v_c ->> 'purchase_id')::uuid);
    raise exception 'FAIL: a purchase that owes money was approved';
  exception when others then
    if sqlerrm not like 'This buyer still owes PHP 100.00%' then raise exception 'FAIL: unexpected approve message: %', sqlerrm; end if;
  end;

  -- A wrong token, a reused Ref No. and a reused screenshot are refused.
  begin
    perform public.submit_top_up(repeat('0', 64), '1029384756011', '2026-12/smoke-c2.png', 50, 'GCASH');
    raise exception 'FAIL: top-up accepted with a wrong token';
  exception when others then
    if sqlerrm <> 'No purchase matches this link.' then raise exception 'FAIL: unexpected token message: %', sqlerrm; end if;
  end;
  begin
    perform public.submit_top_up(v_c ->> 'status_token', '1029384756010', '2026-12/smoke-c2.png', 50, 'GCASH');
    raise exception 'FAIL: top-up reused the first Ref No.';
  exception when others then
    if sqlerrm not like 'This receipt (reference number) was already used%' then raise exception 'FAIL: unexpected reuse message: %', sqlerrm; end if;
  end;
  begin
    perform public.submit_top_up(v_c ->> 'status_token', '1029384756011', '2026-12/smoke-c.png', 50, 'GCASH');
    raise exception 'FAIL: top-up reused the first screenshot';
  exception when others then
    if sqlerrm not like 'This screenshot was already used%' then raise exception 'FAIL: unexpected screenshot message: %', sqlerrm; end if;
  end;

  -- Two top-ups: 50 then 70 (20 change).
  -- First top-up through reference + email (no status link).
  v_r := public.submit_top_up_by_reference(v_c ->> 'purchase_reference', 'wrong@example.com', '1029384756011', '2026-12/smoke-c2.png', 50, 'GCASH');
  if v_r ->> 'error' is null then raise exception 'FAIL: top-up by reference accepted a wrong email'; end if;
  v_r := public.submit_top_up_by_reference(v_c ->> 'purchase_reference', 'c@example.com', '1029384756011', '2026-12/smoke-c2.png', 50, 'GCASH');
  if (v_r ->> 'balance_due')::numeric <> 50 then raise exception 'FAIL: balance after first top-up: %', v_r; end if;
  v_r := public.submit_top_up(v_c ->> 'status_token', '1029384756012', '2026-12/smoke-c3.png', 70, 'GCASH');
  if (v_r ->> 'balance_due')::numeric <> 0 or (v_r ->> 'change_due')::numeric <> 20 then
    raise exception 'FAIL: balance/change after second top-up: %', v_r;
  end if;
  if exists (select 1 from public.purchases where id = (v_c ->> 'purchase_id')::uuid and top_up_due_at is not null) then
    raise exception 'FAIL: deadline not cleared after full payment';
  end if;
  begin
    perform public.submit_top_up(v_c ->> 'status_token', '1029384756013', '2026-12/smoke-f.png', 20, 'GCASH');
    raise exception 'FAIL: top-up accepted on a paid purchase';
  exception when others then
    if sqlerrm <> 'This purchase does not owe any balance.' then raise exception 'FAIL: unexpected paid message: %', sqlerrm; end if;
  end;
  perform public.approve_purchase((v_c ->> 'purchase_id')::uuid);

  -- Paid too much: accepted, change shown.
  v_d := public.create_purchase('d@example.com', 'Smoke D', 1, '1029384756020', '2026-12/smoke-d.png', 'smoke-key-d', 100, 'GCASH');
  if (v_d ->> 'change_due')::numeric <> 50 or (v_d ->> 'balance_due')::numeric <> 0 then
    raise exception 'FAIL: overpayment should show 50 change: %', v_d;
  end if;
  v_status := public.get_purchase_status(v_d ->> 'status_token');
  if (v_status ->> 'change_due')::numeric <> 50 then raise exception 'FAIL: status page change: %', v_status; end if;

  -- Every new purchase queues a "purchase received" email.
  if not exists (
    select 1 from public.email_outbox
    where purchase_id = (v_d ->> 'purchase_id')::uuid and notification_type::text = 'RECEIVED'
  ) then
    raise exception 'FAIL: no purchase-received email queued';
  end if;

  -- Status by reference + email (the email must match too).
  v_status := public.get_purchase_status_by_reference(lower(v_d ->> 'purchase_reference'), ' D@Example.com ');
  if v_status ->> 'purchase_reference' <> v_d ->> 'purchase_reference' then
    raise exception 'FAIL: reference + email lookup did not find the purchase: %', v_status;
  end if;
  if public.get_purchase_status_by_reference(v_d ->> 'purchase_reference', 'someone@example.com') is not null then
    raise exception 'FAIL: lookup worked with the wrong email';
  end if;
  if public.get_purchase_status_by_reference(substr(v_d ->> 'purchase_reference', 4), 'd@example.com') is null then
    raise exception 'FAIL: lookup without the YR- prefix failed';
  end if;


  v_e := public.create_purchase('e@example.com', 'Smoke E', 2, '1029384756030', '2026-12/smoke-e.png', 'smoke-key-e', 50, 'GCASH');
  update public.purchases set top_up_due_at = now() - interval '1 minute' where id = (v_e ->> 'purchase_id')::uuid;
  begin
    perform public.submit_top_up(v_e ->> 'status_token', '1029384756031', '2026-12/smoke-e2.png', 50, 'GCASH');
    raise exception 'FAIL: late top-up accepted';
  exception when others then
    if sqlerrm <> 'This purchase does not owe any balance.' then raise exception 'FAIL: unexpected late message: %', sqlerrm; end if;
  end;
  v_status := public.get_purchase_status(v_e ->> 'status_token');
  if v_status ->> 'status' <> 'REJECTED' or v_status ->> 'rejection_reason' not like 'The remaining balance was not paid%' then
    raise exception 'FAIL: unpaid purchase not invalidated: %', v_status;
  end if;
  if not exists (select 1 from public.banned_buyers where email_normalized = 'e@example.com') then
    raise exception 'FAIL: unpaid buyer not banned';
  end if;
  begin
    perform public.create_purchase('E@example.com', 'Smoke E', 1, '1029384756032', '2026-12/smoke-f.png', 'smoke-key-e2', 50, 'GCASH');
    raise exception 'FAIL: banned unpaid buyer could buy again';
  exception when others then
    if sqlerrm not like 'This email can no longer join the raffle%' then raise exception 'FAIL: unexpected ban message: %', sqlerrm; end if;
  end;
  -- The unpaid receipt cannot be reused by someone else either.
  begin
    perform public.create_purchase('g@example.com', 'Smoke G', 1, '1029384756030', '2026-12/smoke-f.png', 'smoke-key-g', 50, 'GCASH');
    raise exception 'FAIL: unpaid receipt reused';
  exception when others then
    if sqlerrm not like 'This receipt (reference number) was already used%' then raise exception 'FAIL: unexpected reuse message: %', sqlerrm; end if;
  end;

  -- The system expiry closing it first still leads to the ban.
  perform public.unban_buyer('e@example.com');
  v_e := public.create_purchase('h@example.com', 'Smoke H', 2, '1029384756040', '2026-12/smoke-e2.png', 'smoke-key-h', 50, 'GCASH');
  update public.purchases set top_up_due_at = now() - interval '1 minute', reservation_expires_at = now() - interval '1 minute'
  where id = (v_e ->> 'purchase_id')::uuid;
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform public.expire_reservations();
  perform public.enforce_unpaid_balances();
  if not exists (select 1 from public.banned_buyers where email_normalized = 'h@example.com') then
    raise exception 'FAIL: buyer whose short reservation expired was not banned';
  end if;

  -- Maya: paid to the same GCash QR, read as a Maya receipt.
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  begin
    perform public.create_purchase('m@example.com', 'Smoke M', 1, '12345', '2026-12/smoke-m.png', 'smoke-key-m1', 50, 'MAYA');
    raise exception 'FAIL: short Maya reference accepted';
  exception when others then
    if sqlerrm not like 'We could not read the reference number%' then raise exception 'FAIL: unexpected Maya ref message: %', sqlerrm; end if;
  end;
  v_c := public.create_purchase('m@example.com', 'Smoke M', 2, 'a1b2 c3d4 e5f6', '2026-12/smoke-m.png', 'smoke-key-m', 50, 'maya');
  if (select payment_method || ':' || gcash_reference from public.purchases where id = (v_c ->> 'purchase_id')::uuid) <> 'MAYA:A1B2C3D4E5F6' then
    raise exception 'FAIL: Maya method/reference not stored';
  end if;
  -- The rest can come from the other app (GCash here).
  v_r := public.submit_top_up(v_c ->> 'status_token', '1029384756050', '2026-12/smoke-m2.png', 50, 'GCASH');
  if (v_r ->> 'balance_due')::numeric <> 0 then raise exception 'FAIL: GCash top-up did not pay the balance: %', v_r; end if;
  if (select payment_method from public.purchase_top_ups where purchase_id = (v_c ->> 'purchase_id')::uuid) <> 'GCASH' then
    raise exception 'FAIL: top-up method not stored';
  end if;
  begin
    perform public.create_purchase('k@example.com', 'Smoke K', 1, '1029 384 756050', '2026-12/smoke-k.png', 'smoke-key-k', 50, 'GCASH');
    raise exception 'FAIL: top-up reference reused';
  exception when others then
    if sqlerrm not like 'This receipt (reference number) was already used%' then raise exception 'FAIL: unexpected reuse message: %', sqlerrm; end if;
  end;
  -- No receiving account: neither app is offered.
  perform public.update_raffle_settings('{"sales_status": "PAUSED"}');
  perform public.update_raffle_settings('{"gcash_number": ""}');
  if public.fn_payment_method_enabled('MAYA') or public.fn_payment_method_enabled('GCASH') then
    raise exception 'FAIL: payment methods still on without a GCash number';
  end if;
  begin
    perform public.create_purchase('k@example.com', 'Smoke K', 1, '1029384756098', '2026-12/smoke-k.png', 'smoke-key-k1', 50, 'BANK');
    raise exception 'FAIL: an unknown payment method was accepted';
  exception when others then
    if sqlerrm not like 'Ticket sales are%' and sqlerrm <> 'Choose a payment method that is offered on this page.' then
      raise exception 'FAIL: unexpected unknown-method message: %', sqlerrm;
    end if;
  end;

  raise notice 'workflow_smoke: short and extra payment checks passed';
end;
$$;

rollback;
