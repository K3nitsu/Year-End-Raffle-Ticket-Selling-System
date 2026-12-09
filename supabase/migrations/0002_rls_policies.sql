-- 0002_rls_policies.sql
-- Row Level Security for every client-accessible table.
-- Default deny: a table with RLS and no policy allows nothing.

alter table public.staff_profiles enable row level security;
alter table public.purchases enable row level security;
alter table public.raffle_tickets enable row level security;
alter table public.raffle_settings enable row level security;
alter table public.email_outbox enable row level security;
alter table public.audit_logs enable row level security;

-- Helper: role of the caller, but only when the staff account is active.
create or replace function public.current_staff_role()
returns public.staff_role
language sql
stable
security definer
set search_path = public
as $$
  select sp.role
  from public.staff_profiles sp
  where sp.id = auth.uid() and sp.is_active;
$$;

revoke all on function public.current_staff_role() from public, anon;
grant execute on function public.current_staff_role() to authenticated;

create or replace function public.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.staff_profiles sp
    where sp.id = auth.uid() and sp.is_active
  );
$$;

revoke all on function public.is_active_staff() from public, anon;
grant execute on function public.is_active_staff() to authenticated;

-- staff_profiles: own row, or all rows for a Super Admin.
drop policy if exists staff_profiles_select on public.staff_profiles;
create policy staff_profiles_select on public.staff_profiles
for select to authenticated
using (id = auth.uid() or public.current_staff_role() = 'SUPER_ADMIN');

-- No insert/update/delete policies: writes run only through server functions.

-- purchases: every active staff member can read; nobody can write directly.
drop policy if exists purchases_select on public.purchases;
create policy purchases_select on public.purchases
for select to authenticated
using (public.is_active_staff());

-- raffle_tickets: read only, active staff.
drop policy if exists raffle_tickets_select on public.raffle_tickets;
create policy raffle_tickets_select on public.raffle_tickets
for select to authenticated
using (public.is_active_staff());

-- raffle_settings: public read (no secrets stored), writes through RPC only.
drop policy if exists raffle_settings_select on public.raffle_settings;
create policy raffle_settings_select on public.raffle_settings
for select to anon, authenticated
using (true);

-- email_outbox: Super Admin only.
drop policy if exists email_outbox_select on public.email_outbox;
create policy email_outbox_select on public.email_outbox
for select to authenticated
using (public.current_staff_role() = 'SUPER_ADMIN');

-- audit_logs: Super Admin only, and append-only for everyone.
drop policy if exists audit_logs_select on public.audit_logs;
create policy audit_logs_select on public.audit_logs
for select to authenticated
using (public.current_staff_role() = 'SUPER_ADMIN');

-- Views are read-only for the caller.
grant select on public.v_ticket_inventory to authenticated;
grant select on public.v_inventory_summary to authenticated;

-- Belt and braces: no direct write grants on protected tables.
revoke insert, update, delete on public.purchases from anon, authenticated;
revoke insert, update, delete on public.raffle_tickets from anon, authenticated;
revoke insert, update, delete on public.raffle_settings from anon, authenticated;
revoke insert, update, delete on public.email_outbox from anon, authenticated;
revoke insert, update, delete on public.audit_logs from anon, authenticated;
revoke insert, update, delete on public.staff_profiles from anon, authenticated;
