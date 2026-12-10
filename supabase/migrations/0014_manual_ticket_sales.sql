-- 0014_manual_ticket_sales.sql
-- In-person sales. When someone buys tickets from staff in person, there is no
-- online purchase to approve, so staff type how many tickets were sold and the
-- system takes the next free numbers (lowest first, same as approvals).
--  * manual_ticket_sales keeps one row per in-person sale (who, how many, note).
--  * raffle_tickets can now belong to a manual sale instead of a purchase.
--  * add_manual_sale() is limited to Super Admin and Approval Admin, takes the
--    same capacity lock as online purchases, and never dips into tickets that
--    are reserved for pending purchases.
--  * void_manual_sale() (Super Admin) puts the numbers of a mistaken entry back.
-- Every action is written to the audit log.

create table if not exists public.manual_ticket_sales (
  id uuid primary key default gen_random_uuid(),
  quantity integer not null,
  buyer_name text,
  note text,
  created_by uuid references public.staff_profiles (id) on delete set null,
  created_by_email text,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references public.staff_profiles (id) on delete set null,
  void_reason text,
  constraint manual_ticket_sales_quantity check (quantity between 1 and 125),
  constraint manual_ticket_sales_buyer_name_length check (buyer_name is null or char_length(buyer_name) <= 120),
  constraint manual_ticket_sales_note_length check (note is null or char_length(note) <= 500),
  constraint manual_ticket_sales_void_pair check ((voided_at is null) = (void_reason is null))
);

create index if not exists manual_ticket_sales_created_idx on public.manual_ticket_sales (created_at desc);

alter table public.manual_ticket_sales enable row level security;

drop policy if exists manual_ticket_sales_select on public.manual_ticket_sales;
create policy manual_ticket_sales_select on public.manual_ticket_sales
for select to authenticated
using (public.is_active_staff());

revoke all on public.manual_ticket_sales from anon;
revoke insert, update, delete on public.manual_ticket_sales from authenticated;
grant select on public.manual_ticket_sales to authenticated;

-- A ticket belongs to exactly one thing: an online purchase or a manual sale.
alter table public.raffle_tickets alter column purchase_id drop not null;
alter table public.raffle_tickets
  add column if not exists manual_sale_id uuid references public.manual_ticket_sales (id) on delete restrict;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'raffle_tickets_one_owner') then
    alter table public.raffle_tickets
      add constraint raffle_tickets_one_owner check ((purchase_id is null) <> (manual_sale_id is null));
  end if;
end;
$$;

create index if not exists raffle_tickets_manual_sale_idx on public.raffle_tickets (manual_sale_id)
  where manual_sale_id is not null;

-- Inventory view: manual tickets show the label IN-PERSON instead of a reference.
drop view if exists public.v_ticket_inventory;
create view public.v_ticket_inventory
with (security_invoker = true) as
select
  g.ticket_number,
  case when t.id is null then 'AVAILABLE' else 'SOLD' end as state,
  t.purchase_id,
  case
    when t.manual_sale_id is not null then 'IN-PERSON'
    else p.purchase_reference
  end as purchase_reference,
  t.assigned_at,
  t.manual_sale_id
from generate_series(751, 875) as g (ticket_number)
left join public.raffle_tickets t on t.ticket_number = g.ticket_number
left join public.purchases p on p.id = t.purchase_id;

grant select on public.v_ticket_inventory to authenticated;

-- ---------------------------------------------------------------------------
-- Add an in-person sale
-- ---------------------------------------------------------------------------
create or replace function public.add_manual_sale(
  p_quantity integer,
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
  v_sold integer;
  v_reserved integer;
  v_available integer;
  v_numbers integer[];
  v_sale public.manual_ticket_sales;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN']::public.staff_role[]);

  if p_quantity is null or p_quantity < 1 or p_quantity > 125 then
    raise exception 'Enter a whole number of tickets from 1 to 125.' using errcode = '22023';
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

  select count(*) into v_sold from public.raffle_tickets;
  select coalesce(sum(quantity), 0) into v_reserved
  from public.purchases
  where status = 'PENDING' and reservation_expires_at > now();

  v_available := 125 - v_sold - v_reserved;
  if p_quantity > v_available then
    raise exception 'Only % ticket(s) can be sold in person right now (% are held for pending purchases).',
      greatest(v_available, 0), v_reserved
      using errcode = 'P0001';
  end if;

  select coalesce(array_agg(c.ticket_number order by c.ticket_number), '{}')
  into v_numbers
  from (
    select g.ticket_number
    from generate_series(751, 875) as g (ticket_number)
    where not exists (
      select 1 from public.raffle_tickets t where t.ticket_number = g.ticket_number
    )
    order by g.ticket_number
    limit p_quantity
  ) c;

  if coalesce(array_length(v_numbers, 1), 0) <> p_quantity then
    raise exception 'Not enough ticket numbers remain.' using errcode = 'P0001';
  end if;

  insert into public.manual_ticket_sales (quantity, buyer_name, note, created_by, created_by_email)
  values (p_quantity, v_name, v_note, v_actor.id, v_actor.email)
  returning * into v_sale;

  insert into public.raffle_tickets (ticket_number, manual_sale_id)
  select unnest(v_numbers), v_sale.id;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'MANUAL_SALE_ADDED', 'manual_sale', v_sale.id::text,
    jsonb_build_object(
      'quantity', p_quantity,
      'ticket_numbers', to_jsonb(v_numbers),
      'buyer_name', v_name,
      'note', v_note
    )
  );

  return jsonb_build_object(
    'sale_id', v_sale.id,
    'quantity', p_quantity,
    'ticket_numbers', to_jsonb(v_numbers),
    'remaining_available', v_available - p_quantity
  );
end;
$$;

revoke all on function public.add_manual_sale(integer, text, text) from public, anon;
grant execute on function public.add_manual_sale(integer, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Undo a mistaken in-person sale (Super Admin). The numbers become free again.
-- ---------------------------------------------------------------------------
create or replace function public.void_manual_sale(p_sale_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor public.staff_profiles;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_sale public.manual_ticket_sales;
  v_numbers integer[];
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);

  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
    raise exception 'Give a reason of 5 to 500 characters.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('raffle_capacity_751_875'));
  perform pg_advisory_xact_lock(hashtext('raffle_allocation_751_875'));

  select * into v_sale from public.manual_ticket_sales where id = p_sale_id for update;
  if not found then
    raise exception 'In-person sale not found.' using errcode = 'P0002';
  end if;
  if v_sale.voided_at is not null then
    raise exception 'This in-person sale was already undone.' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(ticket_number order by ticket_number), '{}')
  into v_numbers
  from public.raffle_tickets where manual_sale_id = v_sale.id;

  delete from public.raffle_tickets where manual_sale_id = v_sale.id;

  update public.manual_ticket_sales
  set voided_at = now(), voided_by = v_actor.id, void_reason = v_reason
  where id = v_sale.id;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'MANUAL_SALE_VOIDED', 'manual_sale', v_sale.id::text,
    jsonb_build_object('quantity', v_sale.quantity, 'ticket_numbers', to_jsonb(v_numbers), 'reason', v_reason)
  );

  return jsonb_build_object('sale_id', v_sale.id, 'released_numbers', to_jsonb(v_numbers));
end;
$$;

revoke all on function public.void_manual_sale(uuid, text) from public, anon;
grant execute on function public.void_manual_sale(uuid, text) to authenticated;
