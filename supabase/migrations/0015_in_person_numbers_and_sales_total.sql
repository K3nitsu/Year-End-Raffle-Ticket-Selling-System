-- 0015_in_person_numbers_and_sales_total.sql
-- 1. In-person sales can use the exact numbers written on the paper stubs
--    (add_manual_sale_numbers), not only the next free numbers.
-- 2. In-person sales count in the money total: each sale keeps its amount
--    (quantity x ticket price at the time of sale), and the dashboard adds
--    in-person money and tickets to the totals.

alter table public.manual_ticket_sales add column if not exists unit_price numeric(10, 2);
alter table public.manual_ticket_sales add column if not exists total_amount numeric(12, 2);

-- Older in-person sales: use the current ticket price.
update public.manual_ticket_sales m
set unit_price = s.ticket_price,
    total_amount = s.ticket_price * m.quantity
from public.raffle_settings s
where s.id = 1 and m.total_amount is null;

-- Fills the price on every new in-person sale, whichever function adds it.
create or replace function public.fn_manual_sale_price()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.unit_price is null then
    select ticket_price into new.unit_price from public.raffle_settings where id = 1;
    new.unit_price := coalesce(new.unit_price, 0);
  end if;
  new.total_amount := new.unit_price * new.quantity;
  return new;
end;
$$;

drop trigger if exists manual_ticket_sales_price on public.manual_ticket_sales;
create trigger manual_ticket_sales_price before insert on public.manual_ticket_sales
for each row execute function public.fn_manual_sale_price();

-- ---------------------------------------------------------------------------
-- In-person sale with exact ticket numbers
-- ---------------------------------------------------------------------------
create or replace function public.add_manual_sale_numbers(
  p_numbers integer[],
  p_buyer_name text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor public.staff_profiles;
  v_name text := nullif(btrim(coalesce(p_buyer_name, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_numbers integer[];
  v_count integer;
  v_bad integer[];
  v_taken integer[];
  v_sold integer;
  v_reserved integer;
  v_available integer;
  v_sale public.manual_ticket_sales;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN']::public.staff_role[]);

  select coalesce(array_agg(distinct n order by n), '{}') into v_numbers
  from unnest(coalesce(p_numbers, '{}')) as n where n is not null;
  v_count := coalesce(array_length(v_numbers, 1), 0);

  if v_count = 0 then
    raise exception 'Type at least one ticket number.' using errcode = '22023';
  end if;
  if v_count > 125 then
    raise exception 'Too many ticket numbers.' using errcode = '22023';
  end if;

  select array_agg(n order by n) into v_bad from unnest(v_numbers) n where n < 751 or n > 875;
  if v_bad is not null then
    raise exception 'These numbers are not raffle tickets (751 to 875 only): %.', array_to_string(v_bad, ', ')
      using errcode = '22023';
  end if;

  if v_name is not null and char_length(v_name) > 120 then
    raise exception 'The buyer name is too long (120 characters at most).' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'The note is too long (500 characters at most).' using errcode = '22023';
  end if;

  -- Same lock order as approve_purchase(): capacity, then allocation.
  perform pg_advisory_xact_lock(hashtext('raffle_capacity_751_875'));
  perform pg_advisory_xact_lock(hashtext('raffle_allocation_751_875'));

  select array_agg(t.ticket_number order by t.ticket_number) into v_taken
  from public.raffle_tickets t where t.ticket_number = any (v_numbers);
  if v_taken is not null then
    raise exception 'Already sold: %. Check the paper stubs and leave these out.', array_to_string(v_taken, ', ')
      using errcode = 'P0001';
  end if;

  select count(*) into v_sold from public.raffle_tickets;
  select coalesce(sum(quantity), 0) into v_reserved
  from public.purchases
  where status = 'PENDING' and reservation_expires_at > now();

  v_available := 125 - v_sold - v_reserved;
  if v_count > v_available then
    raise exception 'Only % ticket(s) can be sold in person right now (% are held for pending online orders).',
      greatest(v_available, 0), v_reserved
      using errcode = 'P0001';
  end if;

  insert into public.manual_ticket_sales (quantity, buyer_name, note, created_by, created_by_email)
  values (v_count, v_name, v_note, v_actor.id, v_actor.email)
  returning * into v_sale;

  insert into public.raffle_tickets (ticket_number, manual_sale_id)
  select unnest(v_numbers), v_sale.id;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'MANUAL_SALE_ADDED', 'manual_sale', v_sale.id::text,
    jsonb_build_object(
      'quantity', v_count,
      'ticket_numbers', to_jsonb(v_numbers),
      'amount', v_sale.total_amount,
      'buyer_name', v_name,
      'note', v_note,
      'chosen_numbers', true
    )
  );

  return jsonb_build_object(
    'sale_id', v_sale.id,
    'quantity', v_count,
    'ticket_numbers', to_jsonb(v_numbers),
    'total_amount', v_sale.total_amount,
    'remaining_available', v_available - v_count
  );
end;
$$;

revoke all on function public.add_manual_sale_numbers(integer[], text, text) from public, anon;
grant execute on function public.add_manual_sale_numbers(integer[], text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Dashboard: in-person money and tickets count in the totals.
-- approved_sales = online approved + in-person (not undone).
-- ---------------------------------------------------------------------------
create or replace function public.get_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_sold integer;
  v_reserved integer;
  v_pending integer;
  v_pending_expired integer;
  v_rejected integer;
  v_approved integer;
  v_online_sales numeric(12, 2);
  v_in_person_sales numeric(12, 2);
  v_in_person_tickets integer;
  v_in_person_count integer;
  v_total integer;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN', 'VIEW_ONLY_ADMIN']::public.staff_role[]);

  select count(*) into v_sold from public.raffle_tickets;
  select coalesce(sum(quantity), 0) into v_reserved
    from public.purchases where status = 'PENDING' and reservation_expires_at > now();
  select count(*), count(*) filter (where reservation_expires_at is null or reservation_expires_at <= now())
    into v_pending, v_pending_expired
    from public.purchases where status = 'PENDING';
  select count(*) into v_rejected from public.purchases where status = 'REJECTED';
  select count(*), coalesce(sum(total_amount), 0) into v_approved, v_online_sales
    from public.purchases where status = 'APPROVED';
  select count(*), coalesce(sum(quantity), 0), coalesce(sum(total_amount), 0)
    into v_in_person_count, v_in_person_tickets, v_in_person_sales
    from public.manual_ticket_sales where voided_at is null;
  select count(*) into v_total from public.purchases;

  return jsonb_build_object(
    'capacity', 125,
    'sold', v_sold,
    'reserved', v_reserved,
    'available', 125 - v_sold - v_reserved,
    'pending', v_pending,
    'pending_expired', v_pending_expired,
    'approved', v_approved,
    'rejected', v_rejected,
    'total_submissions', v_total,
    'approved_sales', v_online_sales + v_in_person_sales,
    'online_sales', v_online_sales,
    'online_tickets', v_sold - v_in_person_tickets,
    'in_person_sales', v_in_person_sales,
    'in_person_tickets', v_in_person_tickets,
    'in_person_count', v_in_person_count
  );
end;
$$;
revoke all on function public.get_dashboard_stats() from public, anon;
grant execute on function public.get_dashboard_stats() to authenticated;

-- Buyer replies and the "contact" line in emails go to the organizer's Gmail.
-- Only fills it when blank, so a value set in Raffle settings is kept.
update public.raffle_settings
set organizer_contact_email = 'k3nesu@gmail.com'
where btrim(coalesce(organizer_contact_email, '')) = '';
