-- 0003c_settings_staff_functions.sql
-- Privileged workflows (part 3): raffle settings, staff lifecycle,
-- reservation renewal and client-side audit events.
-- Depends on 0003a_public_functions.sql (fn_audit, fn_require_role).

-- ---------------------------------------------------------------------------
-- Settings update (Super Admin only)
-- ---------------------------------------------------------------------------
create or replace function public.update_raffle_settings(p_patch jsonb)
returns public.raffle_settings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_current public.raffle_settings;
  v_sales public.sales_status;
  v_row public.raffle_settings;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);
  select * into v_current from public.raffle_settings where id = 1;

  if p_patch ? 'sales_status' then
    v_sales := (p_patch ->> 'sales_status')::public.sales_status;
  else
    v_sales := v_current.sales_status;
  end if;

  update public.raffle_settings set
    raffle_title = coalesce(nullif(btrim(p_patch ->> 'raffle_title'), ''), raffle_title),
    raffle_description = coalesce(p_patch ->> 'raffle_description', raffle_description),
    terms_text = coalesce(p_patch ->> 'terms_text', terms_text),
    prize_details = coalesce(p_patch ->> 'prize_details', prize_details),
    draw_at = case when p_patch ? 'draw_at' then nullif(p_patch ->> 'draw_at', '')::timestamptz else draw_at end,
    organizer_contact_email = coalesce(p_patch ->> 'organizer_contact_email', organizer_contact_email),
    gcash_number = coalesce(p_patch ->> 'gcash_number', gcash_number),
    gcash_account_name = coalesce(p_patch ->> 'gcash_account_name', gcash_account_name),
    payment_instructions = coalesce(p_patch ->> 'payment_instructions', payment_instructions),
    gcash_qr_path = case when p_patch ? 'gcash_qr_path' then p_patch ->> 'gcash_qr_path' else gcash_qr_path end,
    ticket_price = case when p_patch ? 'ticket_price' then (p_patch ->> 'ticket_price')::numeric else ticket_price end,
    reservation_hours = case when p_patch ? 'reservation_hours' then (p_patch ->> 'reservation_hours')::integer else reservation_hours end,
    send_rejection_emails = case when p_patch ? 'send_rejection_emails' then (p_patch ->> 'send_rejection_emails')::boolean else send_rejection_emails end,
    allow_viewer_proof_access = case when p_patch ? 'allow_viewer_proof_access' then (p_patch ->> 'allow_viewer_proof_access')::boolean else allow_viewer_proof_access end,
    sales_status = v_sales,
    updated_by = v_actor.id
  where id = 1
  returning * into v_row;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'SETTINGS_UPDATED', 'raffle_settings', '1',
    jsonb_build_object('changed_keys', (select jsonb_agg(key) from jsonb_object_keys(p_patch) as key),
                       'sales_status', v_row.sales_status)
  );

  return v_row;
exception
  when invalid_text_representation or numeric_value_out_of_range or check_violation then
    raise exception 'One of the setting values is not valid.' using errcode = '22023';
end;
$$;

revoke all on function public.update_raffle_settings(jsonb) from public, anon;
grant execute on function public.update_raffle_settings(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Staff activation (Super Admin only, protects the last active Super Admin)
-- ---------------------------------------------------------------------------
create or replace function public.set_staff_active(p_staff_id uuid, p_active boolean)
returns public.staff_profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_target public.staff_profiles;
  v_active_supers integer;
  v_row public.staff_profiles;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);

  if p_staff_id = v_actor.id and p_active = false then
    raise exception 'You cannot deactivate your own account.' using errcode = 'P0001';
  end if;

  select * into v_target from public.staff_profiles where id = p_staff_id for update;
  if not found then
    raise exception 'Staff account not found.' using errcode = 'P0002';
  end if;

  if v_target.role = 'SUPER_ADMIN' and p_active = false then
    select count(*) into v_active_supers
    from public.staff_profiles where role = 'SUPER_ADMIN' and is_active;
    if v_active_supers <= 1 then
      raise exception 'The last active Super Admin cannot be deactivated.' using errcode = 'P0001';
    end if;
  end if;

  update public.staff_profiles set is_active = p_active where id = p_staff_id returning * into v_row;

  perform public.fn_audit(
    v_actor.id, v_actor.email,
    case when p_active then 'STAFF_ACTIVATED' else 'STAFF_DEACTIVATED' end,
    'staff_profile', v_row.id::text,
    jsonb_build_object('email', v_row.email, 'role', v_row.role)
  );

  return v_row;
end;
$$;

revoke all on function public.set_staff_active(uuid, boolean) from public, anon;
grant execute on function public.set_staff_active(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Refresh a reservation whose expiry passed (Super Admin only, audited)
-- ---------------------------------------------------------------------------
create or replace function public.renew_reservation(p_purchase_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
  v_purchase public.purchases;
  v_settings public.raffle_settings;
  v_sold integer;
  v_reserved integer;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN']::public.staff_role[]);
  select * into v_settings from public.raffle_settings where id = 1;

  select * into v_purchase from public.purchases where id = p_purchase_id for update;
  if not found then
    raise exception 'Purchase not found.' using errcode = 'P0002';
  end if;
  if v_purchase.status <> 'PENDING' then
    raise exception 'Only pending purchases can be renewed.' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('raffle_capacity_751_875'));
  select count(*) into v_sold from public.raffle_tickets;
  select coalesce(sum(quantity), 0) into v_reserved
    from public.purchases
    where status = 'PENDING' and reservation_expires_at > now() and id <> p_purchase_id;

  if v_sold + v_reserved + v_purchase.quantity > 125 then
    raise exception 'Not enough capacity to renew this reservation.' using errcode = 'P0001';
  end if;

  update public.purchases
  set reservation_expires_at = now() + make_interval(hours => v_settings.reservation_hours)
  where id = p_purchase_id
  returning * into v_purchase;

  perform public.fn_audit(
    v_actor.id, v_actor.email, 'RESERVATION_RENEWED', 'purchase', v_purchase.id::text,
    jsonb_build_object('expires_at', v_purchase.reservation_expires_at)
  );

  return jsonb_build_object('purchase_id', v_purchase.id, 'reservation_expires_at', v_purchase.reservation_expires_at);
end;
$$;

revoke all on function public.renew_reservation(uuid) from public, anon;
grant execute on function public.renew_reservation(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Audit a client-side action such as a CSV export
-- ---------------------------------------------------------------------------
create or replace function public.record_audit_event(
  p_action text,
  p_target_type text,
  p_target_id text,
  p_metadata jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_profiles;
begin
  v_actor := public.fn_require_role(array['SUPER_ADMIN', 'APPROVAL_ADMIN', 'VIEW_ONLY_ADMIN']::public.staff_role[]);
  perform public.fn_audit(v_actor.id, v_actor.email, p_action, p_target_type, p_target_id, coalesce(p_metadata, '{}'::jsonb));
end;
$$;

revoke all on function public.record_audit_event(text, text, text, jsonb) from public, anon;
grant execute on function public.record_audit_event(text, text, text, jsonb) to authenticated;
