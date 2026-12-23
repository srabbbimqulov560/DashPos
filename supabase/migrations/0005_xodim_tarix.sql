-- Xodim ruxsatlari, kim nima qilgani tarixi, kassadagi qaytarish, ixtiyoriy nasiya, Excel shabloni.

-- ───────────── RUXSATLAR ─────────────
-- Ruxsat odamga beriladi: boshqaruvda o'z logini, kassada o'z PIN-kodi bilan ishlaydi
alter table public.sellers add column perms text[] not null default '{}' check (perms <@ array['mahsulot','savdo','vozvrat','mijoz','xarajat','hisobot']);
alter table public.store_members add column seller_id uuid unique references public.sellers(id) on delete cascade;
alter table public.store_members drop constraint store_members_role_check, add constraint store_members_role_check
  check (role in ('owner','kassa','xodim') and (role = 'xodim') = (seller_id is not null));

-- Egasi hammasini, kassa qurilmasi faqat p_kassa amallarini, xodim faqat o'ziga berilgan ruxsatni bajaradi
create function private.can(p_perm text, p_kassa boolean default false) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v record; h uuid := private.req_store();
begin
  if h is null and (select count(*) from store_members where user_id = auth.uid()) > 1 then
    raise exception 'Do''konni tanlang va sahifani yangilang'; end if;
  select m.store_id, m.role, s.status, s.ends_on, coalesce(p_perm = any(l.perms) and not l.blocked and not l.deleted, false) as ok into v
  from store_members m join stores s on s.id = m.store_id left join sellers l on l.id = m.seller_id where m.user_id = auth.uid() and (h is null or m.store_id = h);
  if not found or not (v.role = 'owner' or (v.role = 'kassa' and p_kassa) or v.ok) then
    raise exception 'Bu amal uchun huquqingiz yo''q' using errcode = 'PT403'; end if;
  if v.status <> 'faol' or v.ends_on < private.today() then
    raise exception 'Do''kon bloklangan yoki obuna muddati tugagan' using errcode = 'PT402'; end if;
  return v.store_id;
end $$;
create or replace function private.store(p_owner boolean) returns uuid
language sql stable security definer set search_path = public as $$ select private.can(null, not p_owner) $$;
create function private.role() returns text language sql stable security definer set search_path = public as $$
  select role from store_members where user_id = auth.uid() and (private.req_store() is null or store_id = private.req_store()) limit 1 $$;

-- ───────────── KIM QILGANI ─────────────
-- Kassa qurilmasi bitta login bilan ishlaydi, shuning uchun kassir ismi amal ichida belgilanadi
create function private.as_seller(p_seller uuid) returns void language sql set search_path = public as $$
  select set_config('dashpos.actor', name, true) from sellers where id = p_seller and private.role() = 'kassa' $$;
create function private.actor() returns text language sql stable security definer set search_path = public as $$
  select coalesce(nullif(current_setting('dashpos.actor', true), ''),
    (select case m.role when 'owner' then 'Egasi' when 'xodim' then l.name else 'Kassa' end from store_members m left join sellers l on l.id = m.seller_id
      where m.user_id = auth.uid() and (private.req_store() is null or m.store_id = private.req_store()) limit 1), 'Tizim') $$;
alter table public.stock_moves alter column actor set default private.actor();
alter table public.sale_returns add column note text not null default '', add column actor text not null default '';
alter table public.sale_returns alter column actor set default private.actor();

create table public.audit (
  id bigint generated always as identity primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  actor text not null, role text not null, kind text not null, text text not null,
  notify boolean not null default false,                                  -- Telegramga hali yuborilmagan
  created_at timestamptz not null default now()
);
create index audit_store on public.audit(store_id, created_at desc);
create index audit_wait on public.audit(store_id) where notify;

create function private.n(x numeric) returns text language sql immutable as
$$ select rtrim(replace(to_char(x, 'FM999,999,999,990.999'), ',', ' '), '.') $$;
create function private.log(st uuid, p_kind text, p_text text, p_notify boolean default true, p_actor text default null) returns void
language plpgsql set search_path = public as $$
declare r text := private.role();
begin
  if r is null then return; end if;   -- super admin va rejali vazifalar
  insert into audit(store_id, actor, role, kind, text, notify)
  values (st, coalesce(p_actor, private.actor()), r, p_kind, left(p_text, 600), p_notify and r <> 'owner' and (private.cfg(st)->>'notify')::boolean);
end $$;

-- Ombor amallari bitta so'rovda yuzlab qator bo'lishi mumkin: bitta yozuvga yig'iladi
create function private.audit_moves() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select store_id, kind, count(*) as n, string_agg(line, '; ' order by id) filter (where i <= 5) as t from (
      select m.id, m.store_id, m.kind, row_number() over (partition by m.kind order by m.id) i, p.name || case m.kind
        when 'yangi' then ', narxi ' || private.n(p.price) || ', qoldiq ' || private.n(m.after) when 'ochirildi' then '' when 'nollash' then ''
        when 'tahrir' then ': ' || concat_ws(', ', nullif(m.note, ''), case when m.before <> m.after then 'qoldiq ' || private.n(m.before) || ' dan ' || private.n(m.after) || ' ga' end)
        else ' ' || private.n(m.before) || ' dan ' || private.n(m.after) || ' ga' end as line
      from moved m join products p on p.id = m.product_id where m.kind in ('yangi','tahrir','import','nollash','ochirildi','sanoq','kochirish')) x group by 1, 2 loop
    perform private.log(r.store_id, 'mahsulot', case r.kind when 'yangi' then 'Mahsulot qo''shildi' when 'tahrir' then 'Mahsulot o''zgardi' when 'import' then 'Exceldan qoldiq o''zgardi'
      when 'nollash' then 'Barcha qoldiq 0 qilindi' when 'ochirildi' then 'Mahsulot o''chirildi' when 'sanoq' then 'Sanoq qilindi' else 'Boshqa do''konga ko''chirildi' end
      || case when r.n > 1 then ' (' || r.n || ' ta)' else '' end || ': ' || r.t || case when r.n > 5 then ' va yana ' || r.n - 5 || ' ta' else '' end);
  end loop;
  return null;
end $$;
create trigger audit_moves after insert on public.stock_moves referencing new table as moved for each statement execute function private.audit_moves();

create function private.audit_row() returns trigger language plpgsql security definer set search_path = public as $$
declare w text; t text; s record;
begin
  case tg_table_name
  when 'sale_returns' then
    select string_agg(i.name || ' ' || private.n(r.qty) || ' ' || i.unit, ', ') into t from jsonb_to_recordset(new.items) as r(item_id bigint, qty numeric) join sale_items i on i.id = r.item_id;
    perform private.log(new.store_id, 'vozvrat', concat('Qaytarildi: ', private.n(new.amount), ' so''m, chek ', left(new.sale_id::text, 8), ': ', t, case when new.note <> '' then '. Sababi: ' || new.note end));
  when 'purchases' then
    if tg_op = 'UPDATE' and new.canceled = old.canceled then return null; end if;
    perform private.log(new.store_id, 'kirim', concat_ws(', ', case when new.canceled then 'Kirim bekor qilindi: ' else 'Tovar kirimi: ' end || private.n(new.total) || ' so''m', (select name from suppliers where id = new.supplier_id), nullif(new.note, '')));
  when 'supplier_payments' then
    perform private.log(new.store_id, 'kirim', concat('Ta''minotchiga to''landi: ', (select name from suppliers where id = new.supplier_id), ', ', private.n(new.amount), ' so''m'));
  when 'expenses' then
    if tg_op = 'DELETE' then perform private.log(old.store_id, 'xarajat', concat('Xarajat o''chirildi: ', (select name from expense_cats where id = old.cat_id), ', ', private.n(old.amount), ' so''m')); return null; end if;
    perform private.log(new.store_id, 'xarajat', concat_ws(', ', case tg_op when 'INSERT' then 'Xarajat yozildi: ' else 'Xarajat o''zgardi: ' end || (select name from expense_cats where id = new.cat_id),
      case when tg_op = 'UPDATE' and new.amount <> old.amount then private.n(old.amount) || ' dan ' || private.n(new.amount) || ' ga' else private.n(new.amount) || ' so''m' end, nullif(new.note, '')));
  when 'customers' then
    if private.role() = 'kassa' then return null; end if;   -- savdo paytida ochilgan mijoz chekning o'zida ko'rinadi
    perform private.log(new.store_id, 'mijoz', concat(case tg_op when 'INSERT' then 'Mijoz qo''shildi: ' else 'Mijoz ma''lumoti o''zgardi: ' end, new.name, ' ', new.phone));
  when 'debt_payments' then
    perform private.log(new.store_id, 'mijoz', concat('Mijozdan pul olindi: ', (select name from customers where id = new.customer_id), ', ', private.n(new.amount), ' so''m'), private.role() = 'xodim');
  when 'debts' then
    if tg_op = 'UPDATE' then w := concat('Qarz sanasi o''zgardi: ', to_char(old.due_on, 'DD.MM.YYYY'), ' dan ', to_char(new.due_on, 'DD.MM.YYYY'), ' ga, '); s := new;
    elsif tg_op = 'INSERT' then w := 'Eski qarz yozildi: '; s := new; else w := 'Qarz o''chirildi: '; s := old; end if;
    if tg_op <> 'UPDATE' and s.sale_id is not null then return null; end if;
    perform private.log(s.store_id, 'mijoz', concat(w, (select name from customers where id = s.customer_id), ', ', private.n(s.amount), ' so''m'));
  when 'sellers' then
    t := case when tg_op = 'INSERT' then 'Xodim qo''shildi: ' || new.name when new.deleted and not old.deleted then 'Xodim o''chirildi: ' || new.name else 'Xodim o''zgardi: ' || concat_ws(', ', new.name, case when new.name <> old.name then 'oldingi ismi ' || old.name end,
      case when new.pin_hash <> old.pin_hash then 'PIN yangilandi' end, case when new.blocked <> old.blocked then case when new.blocked then 'bloklandi' else 'blokdan chiqdi' end end,
      case when new.percentage <> old.percentage then 'ulushi ' || private.n(old.percentage) || '% dan ' || private.n(new.percentage) || '% ga' end, case when new.perms <> old.perms then 'ruxsatlari o''zgardi' end) end;
    perform private.log(new.store_id, 'xodim', t);
  when 'shifts' then
    w := private.n(abs(new.counted_cash - private.shift_cash(new.id)));
    perform private.log(new.store_id, 'smena', concat('Smena yopildi, kassada ', private.n(new.counted_cash), ' so''m', case sign(new.counted_cash - private.shift_cash(new.id)) when -1 then ', kamomad ' || w when 1 then ', ortiqcha ' || w end, case when new.note <> '' then ', ' || new.note end),
      w <> '0', (select name from sellers where id = new.seller_id));
  when 'deliveries' then
    perform private.log(new.store_id, 'yetkazish', concat('Buyurtma bekor qilindi: ', new.name, ', ', private.n((select total from sales where id = new.id)), ' so''m'));
  when 'stores' then
    perform private.log(new.id, 'sozlama', 'Sozlama o''zgardi: ' || (select string_agg(coalesce('{"discounts":"tayyor chegirmalar","discount_max":"eng katta chegirma, %","nasiya":"qarzga sotish","debt_days":"qarz muddati, kun","notify":"xodimlar xabari","delivery_fee":"yetkazish narxi","delivery_free":"bepul yetkazish summasi","delivery_own":"yetkazish haqi do''konga","fiscal":"fiskal rejim","tin":"STIR","legal_name":"yuridik nom","address":"manzil","vat_payer":"QQS to''lovchi","delivery_mxik":"yetkazish MXIK kodi"}'::jsonb->>e.key, e.key)
      || ': ' || case e.value::text when 'true' then 'yoqildi' when 'false' then 'o''chirildi' else translate(e.value::text, '[]"', '') end, '; ') from jsonb_each(new.settings) e where e.value is distinct from old.settings->e.key));
  else perform private.log(new.store_id, 'royxat', concat(case tg_table_name when 'suppliers' then 'Ta''minotchi: ' when 'couriers' then 'Kuryer: ' else 'Xarajat bo''limi: ' end, new.name, case when tg_op = 'INSERT' then ' qo''shildi' when new.deleted then ' o''chirildi' else ' o''zgardi' end));
  end case;
  return null;
end $$;
do $$ declare r record; begin
  for r in select * from (values ('sale_returns','insert'), ('purchases','insert or update of canceled'), ('supplier_payments','insert'), ('expenses','insert or update or delete'), ('debt_payments','insert'), ('debts','insert or delete or update of due_on'), ('sellers','insert or update'),
      ('suppliers','insert or update'), ('couriers','insert or update'), ('expense_cats','insert or update')) as x(t, ev) loop
    execute format('create trigger audit_row after %s on public.%I for each row execute function private.audit_row()', r.ev, r.t);
  end loop;
end $$;
create trigger audit_new after insert on public.customers for each row execute function private.audit_row();
create trigger audit_row after update on public.customers for each row when ((old.name, old.phone, old.address, old.debt_limit) is distinct from (new.name, new.phone, new.address, new.debt_limit)) execute function private.audit_row();
create trigger audit_row after update on public.shifts for each row when (old.closed_at is null and new.closed_at is not null) execute function private.audit_row();
create trigger audit_row after update on public.deliveries for each row when (old.status <> 'bekor' and new.status = 'bekor') execute function private.audit_row();
create trigger audit_row after update on public.stores for each row when (old.settings is distinct from new.settings) execute function private.audit_row();

-- ───────────── SOZLAMALAR ─────────────
-- nasiya: qarzga sotish, faqat kerak do'kon yoqadi. notify: xodim o'zgartirsa egasining Telegramiga xabar
create or replace function private.cfg(st uuid) returns jsonb language sql stable set search_path = public as $$
  select '{"discounts":[3,5,10],"discount_max":100,"nasiya":false,"debt_days":15,"notify":true,"delivery_fee":0,"delivery_free":0,"delivery_own":false,
    "fiscal":"ochiq","tin":"","legal_name":"","address":"","vat_payer":false,"delivery_mxik":""}'::jsonb || settings from stores where id = st $$;
update public.stores s set settings = settings || '{"nasiya":true}' where exists (select 1 from public.debts d where d.store_id = s.id and not d.cod);

-- ───────────── FUNKSIYALARNI RUXSATGA BOG'LASH ─────────────
-- Tanasi o'zgarmaydi, faqat huquq tekshiruvi almashadi. Ro'yxatda yo'q funksiya avvalgidek faqat egasiniki.
do $$ declare r record; d text; n text; begin
  for r in select * from (values
      ('list_products','private.store(true)','private.can(''mahsulot'')'), ('delete_product','private.store(true)','private.can(''mahsulot'')'), ('receive_stock','private.store(true)','private.can(''mahsulot'')'),
      ('save_purchase','private.store(true)','private.can(''mahsulot'')'), ('cancel_purchase','private.store(true)','private.can(''mahsulot'')'), ('stocktake','private.store(true)','private.can(''mahsulot'')'), ('save_tax_codes','private.store(true)','private.can(''mahsulot'')'),
      ('list_suppliers','private.store(true)','private.can(''mahsulot'')'), ('save_supplier','private.store(true)','private.can(''mahsulot'')'), ('pay_supplier','private.store(true)','private.can(''mahsulot'')'), ('list_moves','private.store(true)','private.can(''mahsulot'')'),
      ('list_sales','private.store(true)','private.can(''savdo'')'), ('get_sale','private.store(true)','private.can(''savdo'')'), ('list_deliveries','private.store(true)','private.can(''savdo'')'), ('save_courier','private.store(true)','private.can(''savdo'')'), ('delivery_set','private.store(false)','private.can(''savdo'', true)'),
      ('return_items','private.store(true)','private.can(''vozvrat'')'),
      ('list_customers','private.store(true)','private.can(''mijoz'')'), ('customer_history','private.store(true)','private.can(''mijoz'')'), ('save_customer','private.store(true)','private.can(''mijoz'')'), ('add_debt','private.store(true)','private.can(''mijoz'')'),
      ('set_debt_due','private.store(true)','private.can(''mijoz'')'), ('delete_debt','private.store(true)','private.can(''mijoz'')'), ('pay_debt','private.store(false)','private.can(''mijoz'', true)'),
      ('list_expenses','private.store(true)','private.can(''xarajat'')'), ('save_expense_cat','private.store(true)','private.can(''xarajat'')'), ('delete_expense_cat','private.store(true)','private.can(''xarajat'')'), ('add_expense','private.store(true)','private.can(''xarajat'')'),
      ('edit_expense','private.store(true)','private.can(''xarajat'')'), ('delete_expense','private.store(true)','private.can(''xarajat'')'),
      ('report','private.store(true)','private.can(''hisobot'')'), ('list_shifts','private.store(true)','private.can(''hisobot'')'),
      -- kassa amallarida kassir ismi tarixga tushsin; foydani faqat hisobot ruxsati borlar ko'radi
      ('delivery_set','then raise exception ''Sotuvchi topilmadi''; end if;','then raise exception ''Sotuvchi topilmadi''; end if; perform private.as_seller(sel);'),
      ('pay_debt','then raise exception ''Sotuvchi topilmadi''; end if;','then raise exception ''Sotuvchi topilmadi''; end if; perform private.as_seller(p_seller);'),
      ('do_return','method, profit, items)','method, profit, items, note)'), ('do_return','''cash''), prof, its)','''cash''), prof, its, left(coalesce(p->>''note'',''''), 200))'),
      ('create_sale','Nasiya uchun mijoz kerak','Qarzga sotish uchun mijoz kerak'),
      ('get_sale','to_jsonb(s) ||','to_jsonb(s) - private.hidden() ||'),
      ('get_sale','''shifts'', private.open_shifts(st),','''shifts'', private.open_shifts(st), ''returns'', (select coalesce(jsonb_agg(jsonb_build_object(''amount'', x.amount, ''actor'', x.actor, ''note'', x.note, ''created_at'', x.created_at) order by x.created_at), ''[]''::jsonb) from sale_returns x where x.sale_id = s.id),'),
      ('save_settings','''debt_days'',''delivery_fee''','''nasiya'',''debt_days'',''notify'',''delivery_fee'''),
      ('save_settings','''Nasiya muddati 1 dan 365 kungacha'';','''Qarz muddati 1 dan 365 kungacha''; end if; if jsonb_typeof(n->''nasiya'') <> ''boolean'' or jsonb_typeof(n->''notify'') <> ''boolean'' then raise exception ''Sozlama qiymati yaroqsiz'';')) as x(fn, a, b) loop
    select pg_get_functiondef(p.oid) into strict d from pg_proc p where p.pronamespace = (case r.fn when 'do_return' then 'private' else 'public' end)::regnamespace and p.proname = r.fn;
    n := replace(d, r.a, r.b);
    if n = d then raise exception '%: % topilmadi', r.fn, r.a; end if;
    execute n;
  end loop;
end $$;
create function private.hidden() returns text[] language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from store_members m join sellers l on l.id = m.seller_id where m.user_id = auth.uid() and not 'hisobot' = any(l.perms)) then array['profit','delivery_cost'] else '{}' end $$;

create or replace function public.my_profile() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('role', m.role, 'name', l.name, 'perms', case when l.blocked or l.deleted then '{}' else l.perms end, 'store_id', s.id, 'store', s.name, 'phone', s.phone, 'plan', s.plan, 'tier', s.tier,
      'ends_on', s.ends_on, 'days_left', s.ends_on - private.today(), 'status', s.status, 'telegram', s.tg_chat_id is not null, 'kassa_email', s.kassa_email,
      'active', s.status = 'faol' and (s.ends_on is null or s.ends_on >= private.today()), 'settings', private.cfg(s.id) - case when m.role = 'xodim' then array['tin','legal_name','address'] else '{}' end,
      'stores', (select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name) from store_members y join stores x on x.id = y.store_id where y.user_id = auth.uid()))
    from store_members m join stores s on s.id = m.store_id left join sellers l on l.id = m.seller_id where m.user_id = auth.uid()
    order by (m.store_id = private.req_store()) desc nulls last, s.name, s.id limit 1), '{}'::jsonb)
  || jsonb_build_object('super', exists (select 1 from super_admins where user_id = auth.uid()))
$$;

-- ───────────── XODIMLAR ─────────────
create or replace function public.list_sellers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.can('savdo');
begin
  if private.role() <> 'owner' then return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from sellers where store_id = st and not deleted); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'percentage', l.percentage, 'blocked', l.blocked, 'perms', l.perms, 'login', exists (select 1 from store_members where seller_id = l.id),
      'today', (select coalesce(sum(total),0) from sales s where s.seller_id = l.id and s.created_at >= private.ts(private.today()))
             - (select coalesce(sum(amount),0) from sale_returns r where r.seller_id = l.id and r.created_at >= private.ts(private.today()))) order by l.name), '[]')
    from sellers l where l.store_id = st and not l.deleted);
end $$;
create or replace function public.save_seller(p jsonb) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare st uuid := private.store(true); sid uuid := (p->>'id')::uuid; pin text := coalesce(p->>'pin',''); pr text[];
begin
  if p ? 'perms' then select coalesce(array_agg(distinct x order by x), '{}') into pr from jsonb_array_elements_text(p->'perms') x; end if;
  if pin <> '' or sid is null then
    if pin !~ '^\d{4}$' then raise exception 'PIN-kod 4 ta raqam bo''lishi kerak'; end if;
    perform 1 from stores where id = st for update;
    if exists (select 1 from sellers where store_id = st and not deleted and id is distinct from sid and pin_hash = crypt(pin, pin_hash)) then
      raise exception 'Bu PIN-kod band, boshqasini tanlang'; end if;
  end if;
  if sid is null then
    if (select count(*) from sellers where store_id = st and not deleted) >= private.tier_limit(st, 'sellers') then raise exception 'Tarifdagi sotuvchilar soni tugadi. Kengroq tarifga o''ting.'; end if;
    insert into sellers(store_id, name, pin_hash, percentage, perms) values (st, trim(p->>'name'), crypt(pin, gen_salt('bf', 6)), coalesce((p->>'percentage')::numeric,0), coalesce(pr, '{}')) returning id into sid;
  else
    update sellers set name = trim(p->>'name'), percentage = coalesce((p->>'percentage')::numeric,0), blocked = coalesce((p->>'blocked')::boolean, blocked), perms = coalesce(pr, perms),
      pin_hash = case when pin <> '' then crypt(pin, gen_salt('bf', 6)) else pin_hash end where id = sid and store_id = st and not deleted;
    if not found then raise exception 'Sotuvchi topilmadi'; end if;
  end if;
  return sid;
end $$;
-- Backend egasi nomidan so'raydi, keyin hisob ochadi yoki parolini yangilaydi
create function public.staff_user(p_seller uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true); r jsonb;
begin
  select jsonb_build_object('name', l.name, 'user_id', m.user_id) into r from sellers l left join store_members m on m.seller_id = l.id where l.id = p_seller and l.store_id = st and not l.deleted;
  if r is null then raise exception 'Xodim topilmadi'; end if;
  return r;
end $$;
create function public.bot_staff_add(p_user uuid, p_seller uuid) returns void
language sql security definer set search_path = public as $$
  insert into store_members(user_id, store_id, role, seller_id) select p_user, store_id, 'xodim', id from sellers where id = p_seller and not deleted $$;

create function public.list_audit(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true); pg int := greatest(coalesce((p->>'page')::int,1),1);
begin
  return (with d as (select * from audit where store_id = st and created_at >= private.ts((p->>'from')::date) and created_at < private.ts((p->>'to')::date + 1)),
    f as (select id, actor, kind, text, created_at from d where (coalesce(p->>'actor','') = '' or actor = p->>'actor') and (coalesce(p->>'kind','') = '' or kind = p->>'kind'))
    select jsonb_build_object('count', (select count(*) from f), 'actors', (select coalesce(jsonb_agg(distinct actor), '[]') from d),
      'rows', (select coalesce(jsonb_agg(x), '[]') from (select * from f order by id desc limit 30 offset (pg-1)*30) x)));
end $$;
-- Har yozuv bir marta yuboriladi. Bir kundan eski yozuv (masalan Telegram keyin ulansa) yuborilmaydi.
create function public.bot_audit() returns jsonb
language sql security definer set search_path = public as $$
  with u as (update audit a set notify = false from stores s where a.notify and s.id = a.store_id and s.tg_chat_id is not null and a.created_at > now() - interval '1 day'
    returning a.id, a.actor, a.text, to_char(a.created_at at time zone 'Asia/Tashkent', 'HH24:MI') as at, s.tg_chat_id as chat, s.name as store)
  select coalesce(jsonb_agg(x), '[]') from (select chat, store, jsonb_agg(jsonb_build_object('at', at, 'actor', actor, 'text', text) order by id) as items from u group by 1, 2) x $$;

-- ───────────── KASSADA QAYTARISH ─────────────
-- Xato urinishlar hisobi kirish bilan umumiy: PIN'ni bu yerda ham saralab topib bo'lmaydi
create function private.by_pin(st uuid, p_pin text, out err text, out sel sellers)
language plpgsql set search_path = public, extensions as $$
declare lock_t timestamptz;
begin
  select pin_locked_until into lock_t from stores where id = st for update;
  if lock_t > now() then err := 'Juda ko''p xato urinish. 1 daqiqadan keyin qayta kiring.'; return; end if;
  select * into sel from sellers where store_id = st and not deleted and pin_hash = crypt(p_pin, pin_hash);
  if not found then
    -- raise emas, return: aks holda hisoblagich orqaga qaytadi
    update stores set pin_locked_until = case when pin_fails >= 9 then now() + interval '1 minute' end,
      pin_fails = case when pin_fails >= 9 then 0 else pin_fails + 1 end where id = st;
    err := 'PIN-kod xato'; return;
  end if;
  update stores set pin_fails = 0 where id = st and pin_fails > 0;
  if sel.blocked then err := 'Siz admin tomonidan vaqtincha bloklangansiz'; end if;
end $$;
create or replace function public.seller_login(p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(false); x record; v sellers;
begin
  select * into x from private.by_pin(st, p_pin); v := x.sel;
  if x.err is not null then return jsonb_build_object('error', x.err); end if;
  return jsonb_build_object('id', v.id, 'name', v.name, 'percentage', v.percentage,
    'shift', (select jsonb_build_object('id', id, 'opened_at', opened_at) from shifts where seller_id = v.id and closed_at is null));
end $$;
create function public.kassa_return(p jsonb, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(false); x record; e text; v sellers;
begin
  select * into x from private.by_pin(st, p_pin); v := x.sel; e := x.err;
  if e is null and not 'vozvrat' = any(v.perms) then e := v.name || ': qaytarish ruxsati yo''q. Ruxsati bor xodim PIN-kodini tersin yoki egasi Xodimlar bo''limida ruxsat bersin.'; end if;
  if e is not null then return jsonb_build_object('error', e); end if;
  perform private.as_seller(v.id);
  return private.do_return(st, p, false) || jsonb_build_object('by', v.name);
end $$;
-- Kassadagi cheklar: oxirgi 90 kun. Tan narx va foyda berilmaydi.
create function public.kassa_sales(p_q text default '') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(false); q text := lower(trim(coalesce(p_q, '')));
begin
  return (select coalesce(jsonb_agg(x), '[]') from (
    select s.id, s.created_at, s.subtotal, s.delivery, s.discount, s.discount_pct, s.total, s.returned, s.cash, s.card, s.visa, s.debt, s.cod, l.name as seller, c.name as customer,
      (select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'unit', i.unit, 'qty', i.qty, 'price', i.price, 'returned_qty', i.returned_qty) order by i.id) from sale_items i where i.sale_id = s.id) as items
    from sales s join sellers l on l.id = s.seller_id left join customers c on c.id = s.customer_id
    where s.store_id = st and s.created_at > now() - interval '90 days' and (q = '' or s.id::text like q || '%' or lower(c.name) like '%' || q || '%' or c.phone like '%' || q || '%'
      or exists (select 1 from sale_items i where i.sale_id = s.id and (i.code = q or lower(i.name) like '%' || q || '%')))
    order by s.created_at desc limit 30) x);
end $$;

-- Internetsiz ochilgan smena keyin yuboriladi: ochilgan vaqti qurilmadan olinadi
drop function public.open_shift(uuid, uuid, numeric);
create function public.open_shift(p_id uuid, p_seller uuid, p_cash numeric, p_at timestamptz default now()) returns uuid
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(false);
begin
  if not exists (select 1 from sellers where id = p_seller and store_id = st and not blocked and not deleted) then raise exception 'Sotuvchi topilmadi'; end if;
  insert into shifts(id, store_id, seller_id, opening_cash, opened_at) values (p_id, st, p_seller, p_cash, greatest(least(p_at, now()), now() - interval '7 days')) on conflict do nothing;
  return (select id from shifts where seller_id = p_seller and closed_at is null);
end $$;

-- ───────────── MAHSULOT ─────────────
-- Nima o'zgargani izohda to'liq yoziladi
create or replace function public.save_product(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare st uuid := private.can('mahsulot'); v products; w products; pid uuid := (p->>'id')::uuid; ns numeric := (p->>'stock')::numeric; ch text;
begin
  if exists (select 1 from products where store_id = st and code = trim(p->>'code') and not deleted and id is distinct from pid) then
    raise exception 'Bu kod boshqa mahsulotda bor'; end if;
  if pid is null then
    insert into products(store_id, code, name, cost, price, stock, unit, warning)
    values (st, trim(p->>'code'), trim(p->>'name'), coalesce((p->>'cost')::numeric,0), (p->>'price')::numeric, ns, p->>'unit', coalesce((p->>'warning')::numeric,5))
    returning * into v;
    insert into stock_moves(store_id, product_id, kind, before, after) values (st, v.id, 'yangi', 0, v.stock);
    return v.id;
  end if;
  select * into v from products where id = pid and store_id = st and not deleted for update;
  if not found then raise exception 'Mahsulot topilmadi'; end if;
  -- Forma ochiq turganda kassa sotgan bo'lsa, u savdo yo'qolmasin: farq qo'shiladi
  ns := v.stock + ns - (p->>'old_stock')::numeric;
  update products set code = trim(p->>'code'), name = trim(p->>'name'), cost = coalesce((p->>'cost')::numeric,0), price = (p->>'price')::numeric,
    stock = ns, unit = p->>'unit', warning = coalesce((p->>'warning')::numeric,5), low_notified = low_notified and ns <= warning, updated_at = now() where id = pid returning * into w;
  ch := concat_ws(', ', case when v.name <> w.name then 'oldingi nomi ' || v.name end, case when v.price <> w.price then 'narxi ' || private.n(v.price) || ' dan ' || private.n(w.price) || ' ga' end,
    case when v.cost <> w.cost then 'tan narxi ' || private.n(v.cost) || ' dan ' || private.n(w.cost) || ' ga' end, case when v.code <> w.code then 'kodi ' || v.code || ' dan ' || w.code || ' ga' end,
    case when v.unit <> w.unit then 'birligi ' || w.unit end, case when v.warning <> w.warning then 'ogohlantirish chegarasi ' || private.n(w.warning) end);
  if ch <> '' or ns <> v.stock then insert into stock_moves(store_id, product_id, kind, before, after, note) values (st, pid, 'tahrir', v.stock, ns, ch); end if;
  return pid;
end $$;
-- Excel: faylda bo'lmagan ustun yoki bo'sh katak eski qiymatni o'zgartirmaydi
create or replace function public.import_products(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st uuid := private.can('mahsulot'); a int; u int;
begin
  if jsonb_array_length(p) > 20000 then raise exception 'Bir martada 20 000 tagacha mahsulot'; end if;
  if exists (select 1 from jsonb_to_recordset(p) as r(code text) group by code having count(*) > 1) then raise exception 'Faylda takror kodlar bor'; end if;
  perform 1 from products where store_id = st and not deleted order by id for update;
  insert into stock_moves(store_id, product_id, kind, before, after, note)
  select st, pr.id, case when coalesce(r.stock, pr.stock) = pr.stock then 'tahrir' else 'import' end, pr.stock, coalesce(r.stock, pr.stock), concat_ws(', ', case when r.price <> pr.price then 'narxi ' || private.n(pr.price) || ' dan ' || private.n(r.price) || ' ga' end,
    case when coalesce(r.cost, pr.cost) <> pr.cost then 'tan narxi ' || private.n(pr.cost) || ' dan ' || private.n(r.cost) || ' ga' end, case when r.name <> pr.name then 'oldingi nomi ' || pr.name end)
  from jsonb_to_recordset(p) as r(code text, name text, cost numeric, price numeric, stock numeric) join products pr on pr.store_id = st and pr.code = r.code and not pr.deleted
  where (coalesce(r.stock, pr.stock), r.price, coalesce(r.cost, pr.cost), r.name) is distinct from (pr.stock, pr.price, pr.cost, pr.name);
  update products pr set name = r.name, cost = coalesce(r.cost, pr.cost), price = r.price, stock = coalesce(r.stock, pr.stock), unit = coalesce(r.unit, pr.unit), warning = coalesce(r.warning, pr.warning), updated_at = now()
  from jsonb_to_recordset(p) as r(code text, name text, cost numeric, price numeric, stock numeric, unit text, warning numeric)
  where pr.store_id = st and pr.code = r.code and not pr.deleted;
  get diagnostics u = row_count;
  with ins as (
    insert into products(store_id, code, name, cost, price, stock, unit, warning)
    select st, r.code, r.name, coalesce(r.cost, 0), r.price, coalesce(r.stock, 0), coalesce(r.unit, 'dona'), coalesce(r.warning, 5)
    from jsonb_to_recordset(p) as r(code text, name text, cost numeric, price numeric, stock numeric, unit text, warning numeric)
    where not exists (select 1 from products x where x.store_id = st and x.code = r.code and not x.deleted) returning id)
  select count(*) into a from ins;
  insert into stock_moves(store_id, product_id, kind, before, after, note) select st, pr.id, 'yangi', 0, pr.stock, 'Excel' from products pr
    where pr.store_id = st and not pr.deleted and pr.code in (select r.code from jsonb_to_recordset(p) as r(code text)) and not exists (select 1 from stock_moves m where m.product_id = pr.id);
  return jsonb_build_object('added', a, 'updated', u);
end $$;

-- ───────────── HUQUQLAR ─────────────
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('revoke all on public.%I from anon, authenticated', t.tablename);
  end loop;
  for t in select p.oid::regprocedure as f, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prosecdef loop
    execute format('revoke all on function %s from public, anon, authenticated', t.f);
    execute format('grant execute on function %s to %I', t.f, case when t.proname like 'bot\_%' then 'service_role' else 'authenticated' end);
  end loop;
end $$;
