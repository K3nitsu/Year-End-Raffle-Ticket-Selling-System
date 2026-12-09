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

  -- 1. A screenshot that was never uploaded is refused.
  perform pg_temp.expect_error(
    $q$select public.create_purchase('x@example.com', 'Sec X', 1, null, '2026-12/never-uploaded.png', 'sec-k0')$q$,
    'Upload a valid payment screenshot.');

  -- 2. One screenshot backs only one purchase.
  perform public.create_purchase('x@example.com', 'Sec X', 1, null, '2026-12/sec-1.png', 'sec-k1');
  perform pg_temp.expect_error(
    $q$select public.create_purchase('y@example.com', 'Sec Y', 1, null, '2026-12/sec-1.png', 'sec-k2')$q$,
    'This screenshot was already used%');

  -- 3. At most 3 pending purchases per email.
  perform public.create_purchase('x@example.com', 'Sec X', 1, null, '2026-12/sec-2.png', 'sec-k3');
  perform public.create_purchase('X@Example.com', 'Sec X', 1, null, '2026-12/sec-3.png', 'sec-k4');
  perform pg_temp.expect_error(
    $q$select public.create_purchase('x@example.com', 'Sec X', 1, null, '2026-12/sec-4.png', 'sec-k5')$q$,
    'This email already has 3 purchases%');

  -- 4. At most 10 submissions per network in 10 minutes. Only a hash is stored.
  perform set_config('request.headers', '{"cf-connecting-ip": "203.0.113.7"}', true);
  for i in 5..14 loop
    perform public.create_purchase('ip' || i || '@example.com', 'Sec IP', 1, null,
      '2026-12/sec-' || i || '.png', 'sec-ip-' || i);
  end loop;
  perform pg_temp.expect_error(
    $q$select public.create_purchase('ip15@example.com', 'Sec IP', 1, null, '2026-12/sec-15.png', 'sec-ip-15')$q$,
    'Too many purchases from this network%');
  if exists (select 1 from public.purchases where client_ip_hash like '%203.0.113.7%') then
    raise exception 'FAIL: raw IP address stored';
  end if;
  -- A different network is not affected.
  perform set_config('request.headers', '{"cf-connecting-ip": "198.51.100.9"}', true);
  perform public.create_purchase('ip16@example.com', 'Sec IP', 1, null, '2026-12/sec-16.png', 'sec-ip-16');
  perform set_config('request.headers', '', true);

  -- 5. Names with markup are refused.
  perform pg_temp.expect_error(
    $q$select public.create_purchase('z@example.com', '<script>x</script>', 1, null, '2026-12/sec-17.png', 'sec-k6')$q$,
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
