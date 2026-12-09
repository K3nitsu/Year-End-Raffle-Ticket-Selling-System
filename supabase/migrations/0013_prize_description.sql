-- 0013: friendlier raffle description on the buy page.
-- Only replaces the old default text, so a description the organizers already
-- wrote in Raffle settings is kept.
update public.raffle_settings
set raffle_description = 'Win grocery packages or cash prizes this year-end! Each raffle ticket is one chance to win, so more tickets mean more chances. Pay in seconds with GCash or Maya.'
where id = 1
  and (raffle_description is null
       or raffle_description = ''
       or raffle_description = 'Buy a ticket, pay through GCash, and wait for staff verification.');
