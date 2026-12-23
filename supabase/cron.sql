-- Rejali xabarlar. Sir faylda ham, jadvalda ham yozilmaydi: Supabase Vault'dagi 'cron_secret' dan o'qiladi.
-- Avval Vault'ga Render'dagi CRON_SECRET qiymatini 'cron_secret' nomi bilan qo'shing.
create extension if not exists pg_cron;
create extension if not exists pg_net;
create or replace function private.tick(p_job text) returns bigint language sql set search_path = '' as $$
  select net.http_post('https://dashpos-api.onrender.com/cron/' || p_job,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Secret', decrypted_secret), timeout_milliseconds := 60000)
  from vault.decrypted_secrets where name = 'cron_secret' $$;
revoke all on function private.tick(text) from public;
-- 5 daqiqa oldingi /health Render'ning bepul serverini uyg'otadi. 04-16 UTC = 09-21 Toshkent.
select cron.schedule('dashpos-wake', '55 3-15 * * *', $$ select net.http_get('https://dashpos-api.onrender.com/health', timeout_milliseconds := 60000) $$);
select cron.schedule('dashpos-low', '0 4-16 * * *', $$ select private.tick('low') $$);
select cron.schedule('dashpos-daily', '1 16 * * *', $$ select private.tick('daily') $$);
