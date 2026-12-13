-- 0016_other_app_receipts.sql
-- A buyer may upload a receipt from a bank or wallet app other than GCash or
-- Maya (it can pay the QR Ph code too). The order still goes to staff, marked
-- with the app that was read on the receipt, so staff check the GCash history
-- by hand (amount + time) before approving.

alter table public.purchases add column if not exists receipt_app text;

-- Called by the buy form right after create_purchase, with the private status
-- token it returned. It only fills an empty mark on a new pending order.
create or replace function public.mark_receipt_app(p_token text, p_app text)
returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_app text := left(nullif(btrim(coalesce(p_app, '')), ''), 40);
begin
  if v_app is null or p_token is null or char_length(btrim(p_token)) < 32 then
    return;
  end if;
  update public.purchases
  set receipt_app = v_app
  where status_token_hash = encode(digest(btrim(p_token), 'sha256'), 'hex')
    and receipt_app is null
    and status = 'PENDING'
    and created_at > now() - interval '15 minutes';
end;
$$;

revoke all on function public.mark_receipt_app(text, text) from public;
grant execute on function public.mark_receipt_app(text, text) to anon, authenticated;
