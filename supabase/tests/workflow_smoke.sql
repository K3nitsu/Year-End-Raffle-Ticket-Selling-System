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

  v_a := public.create_purchase('a@example.com', 'Smoke A', 3, '1029384756001', '2026-12/smoke-a.png', 'smoke-key-a');
  v_dup := public.create_purchase('a@example.com', 'Smoke A', 3, '1029384756001', '2026-12/smoke-a.png', 'smoke-key-a');
  if (v_dup ->> 'duplicate')::boolean is not true then raise exception 'FAIL: idempotent resubmit created a second purchase'; end if;
  if (v_a ->> 'total_amount')::numeric <> 150 then raise exception 'FAIL: total should be 150, got %', v_a ->> 'total_amount'; end if;

  -- The old signature (with a section) still works for browsers on the previous build.
  v_b := public.create_purchase('b@example.com', 'Smoke B', 'Section 2-1', 2, '1029384756002', '2026-12/smoke-b.png', 'smoke-key-b');
  if exists (select 1 from public.purchases where purchase_reference = v_b ->> 'purchase_reference' and (program is not null or section is not null)) then
    raise exception 'FAIL: program/section should no longer be stored';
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

rollback;
