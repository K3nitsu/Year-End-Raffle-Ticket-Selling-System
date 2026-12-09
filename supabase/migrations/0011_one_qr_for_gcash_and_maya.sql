-- 0011_one_qr_for_gcash_and_maya.sql
-- One receiving account: the GCash QR is a QR Ph code, so Maya users can scan
-- and pay it too. The buyer still says which app they paid with, because the
-- receipt comes from that app (GCash "Ref No." or Maya "Reference ID").
-- Both choices are on whenever the GCash number is set. The maya_* settings
-- columns from 0010 are no longer used by the website.

create or replace function public.fn_payment_method_enabled(p_method text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select p_method in ('GCASH', 'MAYA')
       and (btrim(s.gcash_number) <> '' or btrim(s.maya_number) <> '')
    from public.raffle_settings s where s.id = 1
  ), false);
$$;

revoke all on function public.fn_payment_method_enabled(text) from public, anon, authenticated;
