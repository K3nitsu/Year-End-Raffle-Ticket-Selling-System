-- supabase/seed.sql
-- Safe defaults only. No fake purchases, no fake staff, no real payment details.
-- Set the real GCash number, price, terms and draw details in the Super Admin
-- settings page before you open sales.

insert into public.raffle_settings (id, raffle_title, raffle_description, sales_status, organizer_contact_email)
values (
  1,
  'MPC Year-End Convocation 2026',
  'Win grocery packages or cash prizes this year-end! Each raffle ticket is one chance to win, so more tickets mean more chances. Pay in seconds with GCash or Maya.',
  'DRAFT',
  'k3nesu@gmail.com'
)
on conflict (id) do nothing;

-- Bootstrap the first Super Admin (run once, replace the values):
--
--   1. Create the auth user in the Supabase dashboard (Authentication > Users >
--      Add user) with a strong password.
--   2. Copy the user id and run:
--
--        insert into public.staff_profiles (id, email, full_name, role, is_active)
--        values ('<AUTH-USER-UUID>', 'owner@example.com', 'Owner Name', 'SUPER_ADMIN', true);
--
-- There is no public Super Admin sign-up. Keep the only Super Admin account
-- under the organizer's control and store its recovery method offline.
