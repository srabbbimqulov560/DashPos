-- Bir marta SQL Editor'da ishga tushiring. SERVICE va CRON_SECRET ni almashtiring.
-- 5 daqiqa oldingi /health Render'ning bepul serverini uyg'otadi.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('dashpos-wake', '55 * * * *', $$ select net.http_get('https://SERVICE.onrender.com/health', timeout_milliseconds := 60000) $$);
select cron.schedule('dashpos-low', '0 4-16 * * *', $$ select net.http_post('https://SERVICE.onrender.com/cron/low', headers := '{"Content-Type":"application/json","X-Cron-Secret":"CRON_SECRET"}'::jsonb, timeout_milliseconds := 60000) $$);
-- 16:00 UTC = 21:00 Toshkent
select cron.schedule('dashpos-daily', '1 16 * * *', $$ select net.http_post('https://SERVICE.onrender.com/cron/daily', headers := '{"Content-Type":"application/json","X-Cron-Secret":"CRON_SECRET"}'::jsonb, timeout_milliseconds := 60000) $$);
