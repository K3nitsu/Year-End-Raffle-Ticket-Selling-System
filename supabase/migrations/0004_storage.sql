-- 0004_storage.sql
-- Private bucket for payment proofs, public bucket for the GCash QR image.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('payment-proofs', 'payment-proofs', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('raffle-assets', 'raffle-assets', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Buyers may upload one proof into a dated folder. No read policy exists for
-- buyers, so the bucket stays private; staff read through signed URLs.
drop policy if exists payment_proofs_insert on storage.objects;
create policy payment_proofs_insert on storage.objects
for insert to anon, authenticated
with check (
  bucket_id = 'payment-proofs'
  and (storage.foldername(name))[1] ~ '^[0-9]{4}-[0-9]{2}$'
  and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
);

drop policy if exists payment_proofs_staff_select on storage.objects;
create policy payment_proofs_staff_select on storage.objects
for select to authenticated
using (bucket_id = 'payment-proofs' and public.is_active_staff());

-- Public QR asset: readable by anyone, writable by the Super Admin.
drop policy if exists raffle_assets_public_read on storage.objects;
create policy raffle_assets_public_read on storage.objects
for select to anon, authenticated
using (bucket_id = 'raffle-assets');

drop policy if exists raffle_assets_super_write on storage.objects;
create policy raffle_assets_super_write on storage.objects
for insert to authenticated
with check (bucket_id = 'raffle-assets' and public.current_staff_role() = 'SUPER_ADMIN');

drop policy if exists raffle_assets_super_update on storage.objects;
create policy raffle_assets_super_update on storage.objects
for update to authenticated
using (bucket_id = 'raffle-assets' and public.current_staff_role() = 'SUPER_ADMIN');
