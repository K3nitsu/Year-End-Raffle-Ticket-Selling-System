-- 0003b_admin_functions.sql
-- Privileged workflows (part 2): approval with atomic allocation, rejection,
-- reservation expiry, dashboard statistics, settings, staff lifecycle and audit.
-- Depends on 0003a_public_functions.sql (fn_audit, fn_require_role).

-- ---------------------------------------------------------------------------
-- Approval: atomic status change, allocation and email queue entry
-- ---------------------------------------------------------------------------
create or replace function public.approve_purchase(p_purchase_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_purchase public.purchases;
  v_numbers integer[];
  v_settings public.raffle_settings;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN']::public.staff_role[]);
  select * into v_settings from public.raffle_settings where id = 1;

  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if not found then
    raise exception 'Purchase not found.' using errcode = 'P0002';
  end if;

  if v_purchase.status <> 'PENDING' then
    raise exception 'This purchase is already % .', lower(v_purchase.status) using errcode = 'P0001';
  end if;

  if v_purchase.reservation_expires_at is null or v_purchase.reservation_expires_at <= now() then
    raise exception 'The reservation for this purchase has expired. It needs a new reservation before approval.'
      using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('raffle_allocation_751_875'));

  select coalesce(array_agg(c.ticket_number order by c.ticket_number), '{}')
  into v_numbers
  from (
    select g.ticket_number
    from generate_series(751, 875) as g (ticket_number)
    where not exists (
      select 1 from public.raffle_tickets t where t.ticket_number = g.ticket_number
    )
    order by g.ticket_number
    limit v_purchase.quantity
  ) c;

  if coalesce(array_length(v_numbers, 1), 0) <> v_purchase.quantity then
    raise exception 'Not enough ticket numbers remain to approve this purchase.' using errcode = 'P0001';
  end if;

  insert into public.raffle_tickets (ticket_number, purchase_id)
  select unnest(v_numbers), v_purchase.id;

  update public.purchases
  set status = 'APPROVED',
      reviewed_by = v_actor.id,
      reviewed_at = now(),
      reservation_expires_at = null
  where id = v_purchase.id;

  insert into public.email_outbox (purchase_id, notification_type, recipient_email)
  values (v_purchase.id, 'APPROVAL', v_purchase.buyer_email)
  on conflict (purchase_id, notification_type) do nothing;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'PURCHASE_APPROVED', 'purchase', v_purchase.id::text,
    jsonb_build_object(
      'reference', v_purchase.purchase_reference,
      'quantity', v_purchase.quantity,
      'ticket_numbers', to_jsonb(v_numbers),
      'amount', v_purchase.total_amount
    )
  );

  return jsonb_build_object(
    'purchase_id', v_purchase.id,
    'purchase_reference', v_purchase.purchase_reference,
    'status', 'APPROVED',
    'ticket_numbers', to_jsonb(v_numbers),
    'support_email', v_settings.organizer_contact_email
  );
end;
$$;

revoke all on function public.approve_purchase(uuid) from public, anon;
grant execute on function public.approve_purchase(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Rejection: releases the reservation, requires a reason
-- ---------------------------------------------------------------------------
create or replace function public.reject_purchase(p_purchase_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_purchase public.purchases;
  v_settings public.raffle_settings;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN']::public.staff_role[]);
  select * into v_settings from public.raffle_settings where id = 1;

  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
    raise exception 'Give a rejection reason of 5 to 500 characters.' using errcode = '22023';
  end if;

  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if not found then
    raise exception 'Purchase not found.' using errcode = 'P0002';
  end if;

  if v_purchase.status <> 'PENDING' then
    raise exception 'This purchase is already % .', lower(v_purchase.status) using errcode = 'P0001';
  end if;

  update public.purchases
  set status = 'REJECTED',
      rejection_reason = v_reason,
      reviewed_by = v_actor.id,
      reviewed_at = now(),
      reservation_expires_at = null
  where id = v_purchase.id;

  if v_settings.send_rejection_emails then
    insert into public.email_outbox (purchase_id, notification_type, recipient_email)
    values (v_purchase.id, 'REJECTION', v_purchase.buyer_email)
    on conflict (purchase_id, notification_type) do nothing;
  end if;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'PURCHASE_REJECTED', 'purchase', v_purchase.id::text,
    jsonb_build_object('reference', v_purchase.purchase_reference, 'reason', v_reason)
  );

  return jsonb_build_object(
    'purchase_id', v_purchase.id,
    'purchase_reference', v_purchase.purchase_reference,
    'status', 'REJECTED',
    'email_queued', v_settings.send_rejection_emails
  );
end;
$$;

revoke all on function public.reject_purchase(uuid, text) from public, anon;
grant execute on function public.reject_purchase(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Expire stale reservations. Called by a scheduled job or an Edge Function.
-- ---------------------------------------------------------------------------
create or replace function public.expire_reservations()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_count integer := 0;
begin
  -- Only the service role or a Super Admin may run this.
  if auth.role() <> 'service_role' then
    perform public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);
  end if;

  for v_row in
    update public.purchases
    set status = 'REJECTED',
        rejection_reason = 'Reservation expired before review. No ticket numbers were assigned.',
        reviewed_at = now(),
        reviewed_by = null,
        reservation_expires_at = null
    where status = 'PENDING' and reservation_expires_at <= now()
    returning id, purchase_reference
  loop
    v_count := v_count + 1;
    perform public.fn_audit(
      null, 'system', 'RESERVATION_EXPIRED', 'purchase', v_row.id::text,
      jsonb_build_object('reference', v_row.purchase_reference)
    );
  end loop;

  return v_count;
end;
$$;

revoke all on function public.expire_reservations() from public, anon;
grant execute on function public.expire_reservations() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Dashboard statistics (single query, no hardcoded UI counts)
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
  v_rejected integer;
  v_approved integer;
  v_sales numeric(12, 2);
  v_total integer;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN', 'VIEW_ONLY_ADMIN']::public.staff_role[]);

  select count(*) into v_sold from public.raffle_tickets;
  select coalesce(sum(quantity), 0) into v_reserved
    from public.purchases where status = 'PENDING' and reservation_expires_at > now();
  select count(*) into v_pending from public.purchases where status = 'PENDING';
  select count(*) into v_rejected from public.purchases where status = 'REJECTED';
  select count(*), coalesce(sum(total_amount), 0) into v_approved, v_sales
    from public.purchases where status = 'APPROVED';
  select count(*) into v_total from public.purchases;

  return jsonb_build_object(
    'capacity', 125,
    'sold', v_sold,
    'reserved', v_reserved,
    'available', 125 - v_sold - v_reserved,
    'pending', v_pending,
    'approved', v_approved,
    'rejected', v_rejected,
    'total_submissions', v_total,
    'approved_sales', v_sales
  );
end;
$$;

revoke all on function public.get_dashboard_stats() from public, anon;
grant execute on function public.get_dashboard_stats() to authenticated;
