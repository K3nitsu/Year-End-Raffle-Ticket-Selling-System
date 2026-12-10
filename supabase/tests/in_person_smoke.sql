-- in_person_smoke.sql
-- In-person sales with exact numbers, and in-person money in the dashboard total.
-- Runs in a transaction and rolls back. Run after the migrations, in a test project:
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/in_person_smoke.sql

begin;

insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000bb', 'smoke-ip@example.com');
insert into public.staff_profiles (id, email, full_name, role)
values ('00000000-0000-4000-8000-0000000000bb', 'smoke-ip@example.com', 'Smoke IP', 'SUPER_ADMIN');

do $$
declare
  v jsonb;
  v_stats jsonb;
  v_before numeric;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000bb', true);
  perform public.update_raffle_settings('{"ticket_price": 20, "gcash_number": "09170000000", "sales_status": "OPEN"}');

  v_before := (public.get_dashboard_stats() ->> 'approved_sales')::numeric;

  -- Exact numbers from paper stubs, with a duplicate that is ignored.
  v := public.add_manual_sale_numbers(array[760, 751, 752, 760], 'Paper buyer', 'stubs 0751 0752 0760');
  if v -> 'ticket_numbers' <> '[751, 752, 760]'::jsonb then
    raise exception 'FAIL: wrong numbers %', v;
  end if;
  if (v ->> 'total_amount')::numeric <> 60 then
    raise exception 'FAIL: amount should be 3 x 20 = 60, got %', v ->> 'total_amount';
  end if;

  -- A number already sold is refused, and nothing is saved.
  begin
    perform public.add_manual_sale_numbers(array[752, 753], null, null);
    raise exception 'FAIL: sold a number twice';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    if sqlerrm not like 'Already sold: 752%' then raise exception 'FAIL: wrong message %', sqlerrm; end if;
  end;
  if exists (select 1 from public.raffle_tickets where ticket_number = 753) then
    raise exception 'FAIL: 753 was saved after an error';
  end if;

  -- Numbers outside 751-875 are refused.
  begin
    perform public.add_manual_sale_numbers(array[750], null, null);
    raise exception 'FAIL: accepted 750';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;

  -- The count-only version still works and also gets an amount.
  v := public.add_manual_sale(2, null, null);
  if v -> 'ticket_numbers' <> '[753, 754]'::jsonb then
    raise exception 'FAIL: next free numbers should be 753, 754, got %', v;
  end if;

  v_stats := public.get_dashboard_stats();
  if (v_stats ->> 'approved_sales')::numeric <> v_before + 100 then
    raise exception 'FAIL: total should grow by 100 (5 tickets x 20), stats %', v_stats;
  end if;
  if (v_stats ->> 'in_person_tickets')::integer <> 5 then
    raise exception 'FAIL: in_person_tickets should be 5, stats %', v_stats;
  end if;

  -- Undoing a sale takes its money back out of the total.
  perform public.void_manual_sale((v ->> 'sale_id')::uuid, 'typed by mistake');
  v_stats := public.get_dashboard_stats();
  if (v_stats ->> 'approved_sales')::numeric <> v_before + 60 then
    raise exception 'FAIL: undone sale still counted, stats %', v_stats;
  end if;

  raise notice 'in_person_smoke: all checks passed';
end;
$$;

rollback;
