-- other_app_smoke.sql
-- Checks mark_receipt_app (0016). Runs in a transaction and rolls back.
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/other_app_smoke.sql

begin;

insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000ab', 'smoke-owner2@example.com');
insert into public.staff_profiles (id, email, full_name, role)
values ('00000000-0000-4000-8000-0000000000ab', 'smoke-owner2@example.com', 'Smoke Owner', 'SUPER_ADMIN');
insert into storage.objects (bucket_id, name) values ('payment-proofs', '2026-12/smoke-bank.png');

do $$
declare
  v jsonb;
  v_app text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000ab', true);
  perform public.update_raffle_settings('{"ticket_price": 20, "gcash_number": "09170000000", "sales_status": "OPEN"}');
  perform set_config('request.jwt.claim.sub', '', true);

  v := public.create_purchase('bank@example.com', 'Bank Buyer', 1, '2312131234', '2026-12/smoke-bank.png', 'smoke-key-bank', 20, 'GCASH');

  -- A wrong token changes nothing.
  perform public.mark_receipt_app(repeat('x', 40), 'BPI');
  select receipt_app into v_app from public.purchases where purchase_reference = v ->> 'purchase_reference';
  if v_app is not null then raise exception 'FAIL: wrong token marked the order'; end if;

  -- The buyer's own token marks it once.
  perform public.mark_receipt_app(v ->> 'status_token', 'BPI');
  perform public.mark_receipt_app(v ->> 'status_token', 'GCash');
  select receipt_app into v_app from public.purchases where purchase_reference = v ->> 'purchase_reference';
  if v_app is distinct from 'BPI' then raise exception 'FAIL: expected BPI, got %', v_app; end if;

  raise notice 'other_app_smoke: all checks passed';
end;
$$;

rollback;
