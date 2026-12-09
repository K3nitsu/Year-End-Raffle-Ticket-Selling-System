-- security_smoke.sql
-- Checks the abuse protections from 0007_security_hardening.sql. Runs inside a
-- transaction and rolls back. Run it in a test project (never production):
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/security_smoke.sql

begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000aa', 'sec-owner@example.com'),
  ('00000000-0000-4000-8000-0000000000bb', 'sec-viewer@example.com');
insert into public.staff_profiles (id, email, full_name, role) values
  ('00000000-0000-4000-8000-0000000000aa', 'sec-owner@example.com', 'Sec Owner', 'SUPER_ADMIN'),
  ('00000000-0000-4000-8000-0000000000bb', 'sec-viewer@example.com', 'Sec Viewer', 'VIEW_ONLY_ADMIN');

insert into storage.objects (bucket_id, name)
select 'payment-proofs', '2026-12/sec-' || g || '.png' from generate_series(1, 20) g;

create or replace function pg_temp.expect_error(p_sql text, p_like text)
returns void language plpgsql as $f$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not like p_like then
      raise exception 'FAIL: expected error like "%", got "%" for: %', p_like, sqlerrm, p_sql;
    end if;
    return;
  end;
  raise exception 'FAIL: expected an error for: %', p_sql;
end;
$f$;

do $$
declare
  i integer;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000aa', true);
  perform public.update_raffle_settings('{"ticket_price": 20, "gcash_number": "09170000000", "sales_status": "OPEN", "allow_viewer_proof_access": false}');
  perform set_config('request.jwt.claim.sub', '', true);

  -- 0. The GCash Ref No. read from the receipt is required (10 to 13 digits).
  perform pg_temp.expect_error(
    $q$select public.create_purchase('x@example.com', 'Sec X', 1, null, '2026-12/sec-1.png', 'sec-r1', 20, 'GCASH')$q$,
    'We could not read the reference number%');
  perform pg_temp.expect_error(
    $q$select public.create_purchase('x@example.com', 'Sec X', 1, '4756', '2026-12/sec-1.png', 'sec-r2', 20, 'GCASH')$q$,
    'We could not read the reference number%');
  perform pg_temp.expect_error(
    $q$select public.create_purchase('x@example.com', 'Sec X', 1, '60288718842239', '2026-12/sec-1.png', 'sec-r3', 20, 'GCASH')$q$,
    'We could not read the reference number%');

  -- 1. A screenshot that was never uploaded is refused.
  perform pg_temp.expect_error(
    $q$select public.create_purchase('x@example.com', 'Sec X', 1, '6028871884999', '2026-12/never-uploaded.png', 'sec-k0', 20, 'GCASH')$q$,
    'Upload a valid payment screenshot.');

  -- 1b. The same GCash receipt (Ref No.) cannot back two purchases, even
  --     with a different screenshot file or spacing.
  insert into storage.objects (bucket_id, name) values ('payment-proofs', '2026-12/dup-ref.png');
  perform public.create_purchase('dup1@example.com', 'Sec Dup', 1, '7777 888 999000', '2026-12/sec-20.png', 'sec-d1', 20, 'GCASH');
  perform pg_temp.expect_error(
    $q$select public.create_purchase('dup2@example.com', 'Sec Dup', 1, '7777888999000', '2026-12/dup-ref.png', 'sec-d2', 20, 'GCASH')$q$,
    'This receipt (reference number) was already used%');
  -- After an ordinary rejection (e.g. expired), the receipt can be used again.
  update public.purchases set status = 'REJECTED', rejection_reason = 'Reservation expired', reviewed_at = now(), reservation_expires_at = null
  where idempotency_key = 'sec-d1';
  perform public.create_purchase('dup1@example.com', 'Sec Dup', 1, '7777888999000', '2026-12/dup-ref.png', 'sec-d3', 20, 'GCASH');
  delete from public.purchases where idempotency_key in ('sec-d1', 'sec-d3');

  -- 2. One screenshot backs only one purchase.
  perform public.create_purchase('x@example.com', 'Sec X', 1, '6028871884001', '2026-12/sec-1.png', 'sec-k1', 20, 'GCASH');
  perform pg_temp.expect_error(
    $q$select public.create_purchase('y@example.com', 'Sec Y', 1, '6028871884101', '2026-12/sec-1.png', 'sec-k2', 20, 'GCASH')$q$,
    'This screenshot was already used%');

  -- 3. At most 3 pending purchases per email.
  perform public.create_purchase('x@example.com', 'Sec X', 1, '6028871884002', '2026-12/sec-2.png', 'sec-k3', 20, 'GCASH');
  perform public.create_purchase('X@Example.com', 'Sec X', 1, '6028871884003', '2026-12/sec-3.png', 'sec-k4', 20, 'GCASH');
  perform pg_temp.expect_error(
    $q$select public.create_purchase('x@example.com', 'Sec X', 1, '6028871884004', '2026-12/sec-4.png', 'sec-k5', 20, 'GCASH')$q$,
    'This email already has 3 purchases%');

  -- 4. At most 10 submissions per network in 10 minutes. Only a hash is stored.
  perform set_config('request.headers', '{"cf-connecting-ip": "203.0.113.7"}', true);
  for i in 5..14 loop
    perform public.create_purchase('ip' || i || '@example.com', 'Sec IP', 1, '60288718840' || lpad(i::text, 2, '0'),
      '2026-12/sec-' || i || '.png', 'sec-ip-' || i, 20, 'GCASH');
  end loop;
  perform pg_temp.expect_error(
    $q$select public.create_purchase('ip15@example.com', 'Sec IP', 1, '6028871884015', '2026-12/sec-15.png', 'sec-ip-15', 20, 'GCASH')$q$,
    'Too many purchases from this network%');
  if exists (select 1 from public.purchases where client_ip_hash like '%203.0.113.7%') then
    raise exception 'FAIL: raw IP address stored';
  end if;
  -- A different network is not affected.
  perform set_config('request.headers', '{"cf-connecting-ip": "198.51.100.9"}', true);
  perform public.create_purchase('ip16@example.com', 'Sec IP', 1, '6028871884016', '2026-12/sec-16.png', 'sec-ip-16', 20, 'GCASH');
  perform set_config('request.headers', '', true);

  -- 5. Names with markup are refused.
  perform pg_temp.expect_error(
    $q$select public.create_purchase('z@example.com', '<script>x</script>', 1, '6028871884017', '2026-12/sec-17.png', 'sec-k6', 20, 'GCASH')$q$,
    'Enter the buyer full name.');

  -- 6. Proof access follows the role and the viewer setting.
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000bb', true);
  if public.can_view_payment_proofs() then
    raise exception 'FAIL: view-only staff can open screenshots with the setting off';
  end if;
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000aa', true);
  if not public.can_view_payment_proofs() then
    raise exception 'FAIL: Super Admin cannot open screenshots';
  end if;
  perform set_config('request.jwt.claim.sub', '', true);
  if public.can_view_payment_proofs() then
    raise exception 'FAIL: a signed-out caller can open screenshots';
  end if;

  -- 7. A fake payment bans the email and rejects its other pending purchases.
  perform set_config('request.jwt.claim.sub', '', true);
  perform public.create_purchase('fake@example.com', 'Sec Fake', 1, '6028871884018', '2026-12/sec-18.png', 'sec-f1', 20, 'GCASH');
  perform public.create_purchase('fake@example.com', 'Sec Fake', 1, '6028871884019', '2026-12/sec-19.png', 'sec-f2', 20, 'GCASH');
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000bb', true);
  perform pg_temp.expect_error(
    format($q$select public.reject_purchase_as_fake(%L, 'Edited receipt')$q$,
      (select id from public.purchases where idempotency_key = 'sec-f1')),
    'You do not have permission%');
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000aa', true);
  perform public.reject_purchase_as_fake((select id from public.purchases where idempotency_key = 'sec-f1'), 'Edited receipt');
  if exists (select 1 from public.purchases where buyer_email_normalized = 'fake@example.com' and status <> 'REJECTED') then
    raise exception 'FAIL: other pending purchase from a banned email was not rejected';
  end if;
  perform set_config('request.jwt.claim.sub', '', true);
  perform pg_temp.expect_error(
    $q$select public.create_purchase('FAKE@example.com', 'Sec Fake', 1, '6028871884020', '2026-12/sec-20.png', 'sec-f3', 20, 'GCASH')$q$,
    'This email can no longer join the raffle%');
  perform pg_temp.expect_error(
    $q$select public.create_purchase('fake@example.com', 'Sec Fake', 'Old', 1, '6028871884020', '2026-12/sec-20.png', 'sec-f4')$q$,
    'This page is out of date%');
  perform pg_temp.expect_error(
    $q$select public.create_purchase('other@example.com', 'Someone Else', 1, '6028871884018', '2026-12/sec-20.png', 'sec-f6', 20, 'GCASH')$q$,
    'This receipt (reference number) was already used%');
  perform pg_temp.expect_error($q$select public.unban_buyer('fake@example.com')$q$, '%');
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000aa', true);
  if not public.unban_buyer('fake@example.com') then raise exception 'FAIL: unban did nothing'; end if;
  perform set_config('request.jwt.claim.sub', '', true);
  perform public.create_purchase('fake@example.com', 'Sec Fake', 1, '6028871884020', '2026-12/sec-20.png', 'sec-f5', 20, 'GCASH');

  raise notice 'security_smoke: all checks passed';
end;
$$;

-- 7. Anonymous callers cannot touch protected tables or staff functions.
set local role anon;
do $$
begin
  -- Tables: either no grant at all, or Row Level Security returns nothing.
  begin
    if exists (select 1 from public.purchases) then raise exception 'FAIL: anonymous caller can read purchases'; end if;
  exception when insufficient_privilege then null;
  end;
  begin
    if exists (select 1 from public.audit_logs) then raise exception 'FAIL: anonymous caller can read audit logs'; end if;
  exception when insufficient_privilege then null;
  end;
  begin
    if exists (select 1 from public.raffle_tickets) then raise exception 'FAIL: anonymous caller can read tickets'; end if;
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.expect_error($q$select public.approve_purchase(gen_random_uuid())$q$, 'permission denied%');
  perform pg_temp.expect_error($q$select public.fn_client_ip_hash()$q$, 'permission denied%');
  perform pg_temp.expect_error($q$select public.fn_audit(null, null, 'X', null, null, '{}')$q$, 'permission denied%');
  perform pg_temp.expect_error($q$select public.unban_buyer('x@example.com')$q$, 'permission denied%');
  begin
    if exists (select 1 from public.banned_buyers) then raise exception 'FAIL: anonymous caller can read bans'; end if;
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.expect_error(
    $q$insert into storage.objects (bucket_id, name) values ('payment-proofs', '../../evil.html')$q$,
    '%row-level security%');
  begin
    if exists (select 1 from storage.objects where bucket_id = 'payment-proofs') then
      raise exception 'FAIL: anonymous caller can list payment screenshots';
    end if;
  exception when insufficient_privilege then null;
  end;
  raise notice 'security_smoke: anonymous access checks passed';
end;
$$;
reset role;

rollback;
