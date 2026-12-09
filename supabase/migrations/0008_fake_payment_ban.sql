-- 0008_fake_payment_ban.sql
-- When staff find a fake, edited or reused payment, the email that sent it can
-- no longer join the raffle.
--  * reject_purchase_as_fake() rejects the purchase, bans the email, and
--    rejects every other pending purchase from that email.
--  * A trigger refuses any new purchase from a banned email, whichever
--    create_purchase version is called.
--  * unban_buyer() lets the Super Admin undo a mistake.
-- Approved tickets of a banned email are not cancelled automatically; staff
-- decide that case by case.

create table if not exists public.banned_buyers (
  email_normalized text primary key,
  reason text not null,
  purchase_id uuid references public.purchases (id) on delete set null,
  banned_by uuid references public.staff_profiles (id) on delete set null,
  banned_at timestamptz not null default now(),
  constraint banned_buyers_email_lowercase check (email_normalized = lower(email_normalized))
);

alter table public.banned_buyers enable row level security;

drop policy if exists banned_buyers_select on public.banned_buyers;
create policy banned_buyers_select on public.banned_buyers
for select to authenticated
using (public.is_active_staff());

revoke insert, update, delete on public.banned_buyers from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Block new purchases from banned emails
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
    raise exception 'This email can no longer join the raffle because a fake payment was found. Contact the organizers if you think this is a mistake.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.fn_block_banned_buyer() from public, anon, authenticated;

drop trigger if exists purchases_block_banned on public.purchases;
create trigger purchases_block_banned
before insert on public.purchases
for each row execute function public.fn_block_banned_buyer();

-- ---------------------------------------------------------------------------
-- Reject as fake and ban
-- ---------------------------------------------------------------------------
create or replace function public.reject_purchase_as_fake(p_purchase_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor public.staff_profiles;
  v_purchase public.purchases;
  v_settings public.raffle_settings;
  v_other public.purchases;
  v_others integer := 0;
  v_result jsonb;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN']::public.staff_role[]);
  select * into v_settings from public.raffle_settings where id = 1;

  -- Same checks and email as a normal rejection.
  v_result := public.reject_purchase(p_purchase_id, p_reason);

  select * into v_purchase from public.purchases where id = p_purchase_id;

  insert into public.banned_buyers (email_normalized, reason, purchase_id, banned_by)
  values (v_purchase.buyer_email_normalized, btrim(p_reason), v_purchase.id, v_actor.id)
  on conflict (email_normalized) do nothing;

  -- Other purchases from the same email that are still waiting.
  for v_other in
    select * from public.purchases
    where buyer_email_normalized = v_purchase.buyer_email_normalized
      and status = 'PENDING'
      and id <> v_purchase.id
    for update
  loop
    update public.purchases
    set status = 'REJECTED',
        rejection_reason = 'Another purchase from this email had a fake payment.',
        reviewed_by = v_actor.id,
        reviewed_at = now(),
        reservation_expires_at = null
    where id = v_other.id;

    if v_settings.send_rejection_emails then
      insert into public.email_outbox (purchase_id, notification_type, recipient_email)
      values (v_other.id, 'REJECTION', v_other.buyer_email)
      on conflict (purchase_id, notification_type) do nothing;
    end if;
    v_others := v_others + 1;
  end loop;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'BUYER_BANNED', 'purchase', v_purchase.id::text,
    jsonb_build_object(
      'reference', v_purchase.purchase_reference,
      'email', v_purchase.buyer_email_normalized,
      'reason', btrim(p_reason),
      'other_pending_rejected', v_others
    )
  );

  return v_result || jsonb_build_object('banned', true, 'other_pending_rejected', v_others);
end;
$$;

revoke all on function public.reject_purchase_as_fake(uuid, text) from public, anon;
grant execute on function public.reject_purchase_as_fake(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Undo a ban (Super Admin)
-- ---------------------------------------------------------------------------
create or replace function public.unban_buyer(p_email text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor public.staff_profiles;
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);

  delete from public.banned_buyers where email_normalized = v_email;
  if not found then
    return false;
  end if;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'BUYER_UNBANNED', 'buyer', v_email, '{}'::jsonb
  );
  return true;
end;
$$;

revoke all on function public.unban_buyer(text) from public, anon;
grant execute on function public.unban_buyer(text) to authenticated;
