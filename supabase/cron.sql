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
-- Har kuni 09:10 da muddati kelgan qarzlar, 10:05 da obuna eslatmasi
select cron.schedule('dashpos-debts', '10 4 * * *', $$ select private.tick('debts') $$);
select cron.schedule('dashpos-expiry', '5 5 * * *', $$ select private.tick('expiry') $$);
-- Kassa yubora olmagan fiskal cheklar. Navbat bo'sh bo'lsa server bezovta qilinmaydi.
select cron.schedule('dashpos-fiscal', '*/10 * * * *', $$ select private.tick('fiscal') where exists (select 1 from public.fiscal_receipts where status in ('kutmoqda','xato') and attempts < 8) $$);
-- Xodimlar qilgan o'zgarishlar egasining Telegramiga: ko'pi bilan bir daqiqada boradi, yangilik bo'lmasa so'rov ketmaydi
select cron.schedule('dashpos-audit', '* * * * *', $$ select private.tick('audit') where exists (select 1 from public.audit a join public.stores s on s.id = a.store_id where a.notify and s.tg_chat_id is not null and a.created_at > now() - interval '1 day') $$);
