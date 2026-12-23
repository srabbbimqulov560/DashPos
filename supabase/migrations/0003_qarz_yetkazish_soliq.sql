-- Qarz daftari, chegirma qoidalari, yetkazish, ta'minotchilar, bir nechta do'kon va fiskal chek navbati.

-- ───────────── JADVALLAR ─────────────
alter table public.stores add column settings jsonb not null default '{}', add column last_debts date, add column last_expiry date,
  add column tier text not null default 'pro' check (tier in ('start','advanced','pro'));

-- Bitta egada bir nechta do'kon bo'lishi mumkin
alter table public.store_members drop constraint store_members_pkey, add primary key (user_id, store_id);

alter table public.customers add column address text not null default '', add column debt_limit numeric(14,2) check (debt_limit >= 0);   -- null: cheklanmagan, 0: nasiya berilmaydi

alter table public.sales add column discount_pct numeric(5,2), add column over_limit boolean not null default false,
  add column cod boolean not null default false,                          -- pul yetkazilganda olinadi
  add column delivery_cost numeric(14,2) not null default 0;              -- yetkazish haqining kuryerga ketadigan qismi
update public.sales set delivery_cost = delivery;
alter table public.sale_returns add column items jsonb;

-- Har bir qarz alohida qator, o'z muddati bilan. customers.debt va due_on shu qatorlardan hisoblanadi.
create table public.debts (
  id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  sale_id uuid unique references public.sales(id) on delete cascade,      -- null: eski daftardan ko'chirilgan qarz
  amount numeric(14,2) not null check (amount > 0),
  left_amount numeric(14,2) not null check (left_amount >= 0 and left_amount <= amount),
  due_on date not null,
  cod boolean not null default false,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index debts_open on public.debts(customer_id) where left_amount > 0;
create index debts_store on public.debts(store_id, due_on) where left_amount > 0;
-- Mavjud qarzlar: to'lovlar eng eskisini yopgan deb olinadi, qoldiq yangi cheklarda qoladi
insert into public.debts(id, store_id, customer_id, sale_id, amount, left_amount, due_on, created_at)
select id, store_id, customer_id, id, debt, greatest(0, least(debt, cdebt - newer)), coalesce(due_on, (created_at at time zone 'Asia/Tashkent')::date + 15), created_at
from (select s.*, c.debt cdebt, c.due_on, coalesce(sum(s.debt) over (partition by s.customer_id order by s.created_at desc, s.id rows between unbounded preceding and 1 preceding), 0) newer
  from public.sales s join public.customers c on c.id = s.customer_id where s.debt > 0) x;

create table public.couriers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  phone text not null default '',
  deleted boolean not null default false
);
create index couriers_store on public.couriers(store_id);
create table public.deliveries (
  id uuid primary key references public.sales(id) on delete cascade,      -- chek raqami bilan bir xil
  store_id uuid not null references public.stores(id) on delete cascade,
  courier_id uuid references public.couriers(id),
  name text not null default '', phone text not null default '', address text not null default '', note text not null default '',
  deliver_on date not null, deliver_time text not null default '',
  status text not null default 'yangi' check (status in ('yangi','yolda','yetkazildi','bekor')),
  created_at timestamptz not null default now(), sent_at timestamptz, done_at timestamptz
);
create index deliveries_store on public.deliveries(store_id, created_at);
create index deliveries_active on public.deliveries(store_id) where status in ('yangi','yolda');
create index deliveries_courier on public.deliveries(courier_id);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  phone text not null default '',
  opening numeric(14,2) not null default 0,                               -- dasturgacha bo'lgan qarz
  deleted boolean not null default false,
  created_at timestamptz not null default now()
);
create index suppliers_store on public.suppliers(store_id);
create table public.purchases (
  id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  supplier_id uuid references public.suppliers(id),
  from_store uuid,                                                        -- boshqa do'kondan ko'chirilgan
  total numeric(14,2) not null,
  due_on date,
  note text not null default '',
  canceled boolean not null default false,
  created_at timestamptz not null default now()
);
create index purchases_store on public.purchases(store_id, created_at desc);
create index purchases_supplier on public.purchases(supplier_id);
create table public.purchase_items (
  id bigint generated always as identity primary key,
  purchase_id uuid not null references public.purchases(id) on delete cascade,
  store_id uuid not null,
  product_id uuid not null references public.products(id) on delete cascade,
  qty numeric(14,3) not null check (qty > 0), cost numeric(14,2) not null check (cost >= 0),
  cost_before numeric(14,2) not null, cost_after numeric(14,2) not null
);
create index purchase_items_purchase on public.purchase_items(purchase_id);
create index purchase_items_product on public.purchase_items(product_id);
create table public.supplier_payments (
  id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  supplier_id uuid not null references public.suppliers(id),
  purchase_id uuid references public.purchases(id) on delete cascade,
  shift_id uuid references public.shifts(id) on delete set null,
  amount numeric(14,2) not null check (amount > 0),
  method text not null check (method in ('cash','card','visa')),
  created_at timestamptz not null default now()
);
create index supplier_payments_supplier on public.supplier_payments(supplier_id);
create index supplier_payments_shift on public.supplier_payments(shift_id);
create index supplier_payments_purchase on public.supplier_payments(purchase_id);

-- Soliq: MXIK (IKPU) kodi, qadoq kodi va QQS mahsulotda, navbat alohida jadvalda
alter table public.products add column mxik text not null default '' check (mxik ~ '^(\d{17})?$'), add column pack_code text not null default '' check (length(pack_code) <= 20),
  add column vat numeric(5,2) check (vat between 0 and 100);              -- null: do'kon sozlamasidagi stavka
create table public.fiscal_receipts (
  id uuid primary key,                                                    -- chek yoki qaytarish raqami: operatorga ham takrorlanmas kalit bo'lib boradi
  store_id uuid not null references public.stores(id) on delete cascade,
  sale_id uuid not null references public.sales(id) on delete cascade,
  kind text not null check (kind in ('savdo','qaytarish')),
  mode text not null check (mode in ('sinov','haqiqiy')),
  status text not null default 'kutmoqda' check (status in ('kutmoqda','yuborilmoqda','tayyor','xato')),
  attempts int not null default 0, error text not null default '', result jsonb,
  created_at timestamptz not null default now(), claimed_at timestamptz
);
create index fiscal_store on public.fiscal_receipts(store_id, created_at desc);
create index fiscal_sale on public.fiscal_receipts(sale_id);
create index fiscal_wait on public.fiscal_receipts(created_at) where status in ('kutmoqda','xato');

alter table public.stock_moves drop constraint stock_moves_kind_check, add constraint stock_moves_kind_check
  check (kind in ('yangi','sotildi','vozvrat','kirim','tahrir','import','nollash','ochirildi','sanoq','bekor','kochirish'));

-- ───────────── YORDAMCHILAR ─────────────
-- Sayt qaysi do'konni ochganini sarlavhada aytadi: ikki oynada ikki do'kon ochiq bo'lsa ham adashmaydi
create function private.req_store() returns uuid language sql stable as
$$ select nullif(nullif(current_setting('request.headers', true), '')::jsonb->>'x-store', '')::uuid $$;

create or replace function private.store(p_owner boolean) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v record; h uuid := private.req_store();
begin
  if h is null and (select count(*) from store_members where user_id = auth.uid()) > 1 then
    raise exception 'Do''konni tanlang va sahifani yangilang'; end if;
  select m.store_id, m.role, s.status, s.ends_on into v
  from store_members m join stores s on s.id = m.store_id where m.user_id = auth.uid() and (h is null or m.store_id = h);
  if not found or (p_owner and v.role <> 'owner') then
    raise exception 'Bu amal uchun huquqingiz yo''q' using errcode = 'PT403';
  end if;
  if v.status <> 'faol' or v.ends_on < private.today() then
    raise exception 'Do''kon bloklangan yoki obuna muddati tugagan' using errcode = 'PT402';
  end if;
  return v.store_id;
end $$;

create function private.cfg(st uuid) returns jsonb language sql stable set search_path = public as $$
  select '{"discounts":[3,5,10],"discount_max":100,"debt_days":15,"delivery_fee":0,"delivery_free":0,"delivery_own":false,
    "fiscal":"ochiq","tin":"","legal_name":"","address":"","vat_payer":false,"delivery_mxik":""}'::jsonb || settings from stores where id = st $$;

create function private.tier_limit(st uuid, k text) returns int language sql stable set search_path = public as $$
  select case tier when 'start' then case k when 'sellers' then 10 when 'customers' then 5000 when 'stores' then 4 end
    when 'advanced' then case k when 'sellers' then 20 when 'customers' then 25000 when 'stores' then 6 end end from stores where id = st $$;

create function private.phone9(p text) returns text language sql immutable as
$$ select case when length(regexp_replace(p, '\D', '', 'g')) >= 9 then right(regexp_replace(p, '\D', '', 'g'), 9) end $$;

-- Qarzni kamaytiradi: avval ko'rsatilgan chek, keyin muddati yaqini. Mijoz qatori oldindan qulflangan bo'lishi shart.
create function private.debt_down(p_customer uuid, p_amount numeric, p_first uuid default null) returns void
language plpgsql set search_path = public as $$
declare d record; n numeric := p_amount; x numeric;
begin
  for d in select id, left_amount from debts where customer_id = p_customer and left_amount > 0
    order by (id = p_first) desc nulls last, cod, due_on, created_at, id for update loop
    exit when n <= 0;
    x := least(n, d.left_amount); n := n - x;
    update debts set left_amount = left_amount - x where id = d.id;
  end loop;
  if n > 0 then raise exception 'To''lov qarzdan oshib ketdi'; end if;
end $$;
-- customers.debt yig'indisini qatorlardan qayta hisoblaydi. Muddat: yetkazilayotgan (kuryer oladigan) pul hisobga kirmaydi.
create function private.debt_sync(p_customer uuid) returns void language sql set search_path = public as $$
  update customers c set updated_at = now(), debt = coalesce(x.s, 0), due_on = x.d
  from (select sum(left_amount) s, min(due_on) filter (where not cod) d from debts where customer_id = p_customer and left_amount > 0) x where c.id = p_customer $$;

create or replace function private.shift_cash(p_shift uuid) returns numeric
language sql stable set search_path = public as $$
  select h.opening_cash
    + (select coalesce(sum(cash),0) from sales where shift_id = h.id)
    + (select coalesce(sum(amount),0) from debt_payments where shift_id = h.id and method = 'cash')
    - (select coalesce(sum(amount - debt_part),0) from sale_returns where shift_id = h.id and method = 'cash')
    - (select coalesce(sum(amount),0) from expenses where shift_id = h.id)
    - (select coalesce(sum(amount),0) from supplier_payments where shift_id = h.id and method = 'cash')
  from shifts h where h.id = p_shift
$$;
create function private.open_shifts(st uuid) returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'seller', l.name) order by h.opened_at desc), '[]')
  from shifts h join sellers l on l.id = h.seller_id where h.store_id = st and h.closed_at is null $$;
-- Ochiq smenani qulflaydi: hisob shu paytda yopilayotgan smenaga tushib qolmasin
create function private.lock_shift(st uuid, p_shift uuid) returns void language plpgsql set search_path = public as $$
begin
  if p_shift is null then return; end if;
  perform 1 from shifts where id = p_shift and store_id = st and closed_at is null for update;
  if not found then raise exception 'Bu smena yopilgan. Sahifani yangilang.'; end if;
end $$;

-- ───────────── PROFIL, SOZLAMALAR ─────────────
create or replace function public.my_profile() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('role', m.role, 'store_id', s.id, 'store', s.name, 'phone', s.phone, 'plan', s.plan, 'tier', s.tier,
      'ends_on', s.ends_on, 'days_left', s.ends_on - private.today(), 'status', s.status, 'telegram', s.tg_chat_id is not null, 'kassa_email', s.kassa_email,
      'active', s.status = 'faol' and (s.ends_on is null or s.ends_on >= private.today()), 'settings', private.cfg(s.id),
      'stores', (select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name) from store_members y join stores x on x.id = y.store_id where y.user_id = auth.uid()))
    from store_members m join stores s on s.id = m.store_id where m.user_id = auth.uid()
    order by (m.store_id = private.req_store()) desc nulls last, s.name, s.id limit 1), '{}'::jsonb)
  || jsonb_build_object('super', exists (select 1 from super_admins where user_id = auth.uid()))
$$;

create function public.save_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); n jsonb; bad text;
begin
  select string_agg(k, ', ') into bad from jsonb_object_keys(p) k where k not in
    ('discounts','discount_max','debt_days','delivery_fee','delivery_free','delivery_own','fiscal','tin','legal_name','address','vat_payer','delivery_mxik');
  if bad is not null then raise exception 'Noma''lum sozlama: %', bad; end if;
  n := private.cfg(st) || p;
  if jsonb_typeof(n->'discounts') <> 'array' or jsonb_array_length(n->'discounts') > 6
    or exists (select 1 from jsonb_array_elements(n->'discounts') x where jsonb_typeof(x) <> 'number' or x::numeric <= 0 or x::numeric > 100) then
    raise exception 'Tayyor chegirmalar 1 dan 100 gacha, ko''pi bilan 6 ta'; end if;
  if (n->>'discount_max')::numeric not between 0 and 100 then raise exception 'Eng katta chegirma 0 dan 100 foizgacha'; end if;
  if (n->>'debt_days')::int not between 1 and 365 then raise exception 'Nasiya muddati 1 dan 365 kungacha'; end if;
  if (n->>'delivery_fee')::numeric < 0 or (n->>'delivery_free')::numeric < 0 then raise exception 'Yetkazish narxi manfiy bo''lmasin'; end if;
  if n->>'fiscal' not in ('ochiq','sinov','haqiqiy') then raise exception 'Fiskal rejim noto''g''ri'; end if;
  if n->>'tin' !~ '^(\d{9}|\d{14})?$' then raise exception 'STIR 9 ta, JSHSHIR 14 ta raqam'; end if;
  if n->>'delivery_mxik' !~ '^(\d{17})?$' then raise exception 'MXIK kodi 17 ta raqam'; end if;
  if n->>'fiscal' = 'haqiqiy' and (n->>'tin' = '' or n->>'legal_name' = '' or n->>'address' = '') then raise exception 'Avval STIR, yuridik nom va manzilni to''ldiring'; end if;
  update stores set settings = settings || p where id = st;
  return n;
end $$;

-- ───────────── KASSA ─────────────
create or replace function public.kassa_data(p_since timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(false); since timestamptz := coalesce(p_since - interval '1 minute', '-infinity');
begin
  return jsonb_build_object('now', now(), 'today', private.today(),
    'settings', private.cfg(st) - 'tin' - 'legal_name', 'days_left', (select ends_on - private.today() from stores where id = st),
    'customers_full', (select count(*) from customers where store_id = st) >= coalesce(private.tier_limit(st, 'customers'), 2147483647),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'price', price,
        'stock', stock, 'unit', unit, 'warning', warning, 'deleted', deleted)), '[]')
      from products where store_id = st and updated_at > since and (p_since is not null or not deleted)),
    'customers', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'address', c.address, 'debt', c.debt, 'due_on', c.due_on, 'limit', c.debt_limit,
        'debts', case when c.debt > 0 then (select jsonb_agg(jsonb_build_object('id', d.id, 'at', d.created_at, 'amount', d.amount, 'left', d.left_amount, 'due_on', d.due_on, 'cod', d.cod, 'note', d.note) order by d.cod, d.due_on, d.created_at)
          from debts d where d.customer_id = c.id and d.left_amount > 0) else '[]'::jsonb end)), '[]')
      from customers c where c.store_id = st and c.updated_at > since),
    'couriers', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'phone', phone) order by name), '[]') from couriers where store_id = st and not deleted),
    'deliveries', (select coalesce(jsonb_agg(private.delivery_row(d.id) order by d.deliver_on, d.deliver_time, d.created_at), '[]') from deliveries d
      where d.store_id = st and (d.status in ('yangi','yolda') or d.done_at >= private.ts(private.today()))),
    'top', (select coalesce(jsonb_agg(product_id), '[]') from (
      select i.product_id from sales s join sale_items i on i.sale_id = s.id
      where s.store_id = st and s.created_at > now() - interval '30 days'
      group by 1 order by count(*) desc limit 24) x));
end $$;
-- due: kuryer mijozdan oladigan pul
create function private.delivery_row(p_id uuid) returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(d) - 'store_id' || jsonb_build_object('courier', c.name, 'total', s.total - s.returned, 'fee', s.delivery, 'paid', s.cash + s.card + s.visa, 'cod', s.cod,
    'due', coalesce((select left_amount from debts where id = d.id and cod), 0), 'seller', l.name,
    'items', (select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty - i.returned_qty, 'unit', i.unit) order by i.id) from sale_items i where i.sale_id = d.id and i.qty > i.returned_qty))
  from deliveries d join sales s on s.id = d.id join sellers l on l.id = s.seller_id left join couriers c on c.id = d.courier_id where d.id = p_id $$;

create or replace function public.create_sale(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st uuid := private.store(false); cf jsonb := private.cfg(st); sid uuid := (p->>'id')::uuid; sel sellers; c customers; k jsonb := p->'customer'; dl jsonb := p->'delivery_info';
  sub numeric; dlv numeric := round(coalesce((p->>'delivery')::numeric, 0)); dsc numeric := round(coalesce((p->>'discount')::numeric, 0));
  tot numeric; prof numeric; chg boolean; n int; uniq int; cust uuid; owed numeric := coalesce((p->'pay'->>'debt')::numeric, 0); courier_cost numeric;
  at timestamptz := least(coalesce((p->>'created_at')::timestamptz, now()), now()); d0 date := (least(coalesce((p->>'created_at')::timestamptz, now()), now()) at time zone 'Asia/Tashkent')::date;
  due date; is_cod boolean := coalesce((p->>'cod')::boolean, false); shf uuid; over boolean;
begin
  if sid is null then raise exception 'Chek raqami yo''q'; end if;
  -- Bir xil chek parallel yoki qayta kelsa, ikkinchisi shu yerda kutadi va mavjudini oladi
  perform pg_advisory_xact_lock(hashtextextended(sid::text, 0));
  if exists (select 1 from sales where id = sid) then
    if not exists (select 1 from sales where id = sid and store_id = st) then raise exception 'Chek raqami band'; end if;
    return (select jsonb_build_object('id', sid, 'duplicate', true, 'customer_id', customer_id) from sales where id = sid);
  end if;
  select * into sel from sellers where id = (p->>'seller_id')::uuid and store_id = st;
  if not found then raise exception 'Sotuvchi topilmadi'; end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Savat bo''sh'; end if;
  if jsonb_typeof(dl) is distinct from 'object' then dl := null; end if;
  is_cod := is_cod and dl is not null;

  -- id tartibida qulflash: ikki kassa bir vaqtda sotsa deadlock bo'lmaydi
  perform 1 from products where store_id = st and id in (select (x->>'product_id')::uuid from jsonb_array_elements(p->'items') x) order by id for update;
  select count(*), sum(round(i.price * i.qty)), sum(case when pr.cost > 0 then round((i.price - pr.cost) * i.qty) else 0 end),
    bool_or(i.price <> pr.price), count(distinct i.product_id) into n, sub, prof, chg, uniq
  from jsonb_to_recordset(p->'items') as i(product_id uuid, qty numeric, price numeric)
  join products pr on pr.id = i.product_id and pr.store_id = st where i.qty > 0 and i.price >= 0;
  if n <> jsonb_array_length(p->'items') or uniq <> n then raise exception 'Savatdagi mahsulot noto''g''ri'; end if;
  if dsc > sub then raise exception 'Chegirma summadan katta'; end if;
  courier_cost := case when (cf->>'delivery_own')::boolean then 0 else dlv end;
  tot := sub + dlv - dsc; prof := prof - dsc + dlv - courier_cost;

  if jsonb_typeof(k) = 'object' then cust := (k->>'id')::uuid; end if;
  if cust is not null then
    select * into c from customers where id = cust and store_id = st for update;
    if not found and private.phone9(k->>'phone') is not null then   -- boshqa kassada shu telefon bilan ochilgan mijoz: ikkilanmasin
      select * into c from customers where store_id = st and private.phone9(phone) = private.phone9(k->>'phone') order by created_at limit 1 for update;
    end if;
    if c.id is null then
      -- oflaynda yaratilgan yangi mijoz: id kassadan keladi
      insert into customers(id, store_id, name, phone, address) values (cust, st, trim(k->>'name'), coalesce(k->>'phone',''), left(coalesce(k->>'address',''), 300)) returning * into c;
    else
      cust := c.id;
      update customers set phone = case when phone = '' then coalesce(k->>'phone','') else phone end,
        address = case when coalesce(k->>'address','') <> '' then left(k->>'address', 300) else address end, updated_at = now() where id = cust;
    end if;
  end if;
  if owed > 0 then
    if cust is null then raise exception 'Nasiya uchun mijoz kerak'; end if;
    -- 'days': eski versiyadagi kassadan kelgan navbat
    due := case when is_cod then coalesce((dl->>'deliver_on')::date, d0) else coalesce((k->>'due_on')::date, d0 + coalesce((k->>'days')::int, (cf->>'debt_days')::int)) end;
    if due < d0 or due > d0 + 366 then raise exception 'Qaytarish sanasi savdo kunidan 1 yilgacha bo''lishi kerak'; end if;
  end if;
  -- Tovar mijozga berilgan: qoidadan oshgan chek rad etilmaydi (oflayn savdo yo'qolardi), egasiga belgilab ko'rsatiladi
  over := dsc > round(sub * (cf->>'discount_max')::numeric / 100) + 1 or (owed > 0 and not is_cod and c.debt_limit is not null and c.debt + owed > c.debt_limit);
  select id into shf from shifts where id = (p->>'shift_id')::uuid and store_id = st;

  if coalesce((p->'pay'->>'cash')::numeric,0) + coalesce((p->'pay'->>'card')::numeric,0) + coalesce((p->'pay'->>'visa')::numeric,0) + owed <> tot then
    raise exception 'To''lov summasi chek summasiga teng emas'; end if;
  insert into sales(id, store_id, seller_id, customer_id, shift_id, subtotal, delivery, delivery_cost, discount, discount_pct, total, profit, cash, card, visa, debt, cod, price_changed, over_limit, created_at)
  values (sid, st, sel.id, cust, shf, sub, dlv, courier_cost, dsc, (p->>'discount_pct')::numeric, tot, prof, coalesce((p->'pay'->>'cash')::numeric,0),
    coalesce((p->'pay'->>'card')::numeric,0), coalesce((p->'pay'->>'visa')::numeric,0), owed, is_cod and owed > 0, chg, over, at);
  insert into sale_items(sale_id, store_id, product_id, code, name, unit, qty, price, cost)
  select sid, st, pr.id, pr.code, pr.name, pr.unit, i.qty, i.price, pr.cost
  from jsonb_to_recordset(p->'items') as i(product_id uuid, qty numeric, price numeric) join products pr on pr.id = i.product_id;
  insert into stock_moves(store_id, product_id, kind, before, after, actor, note)
  select st, pr.id, 'sotildi', pr.stock, pr.stock - i.qty, sel.name, case when is_cod then 'Yetkazish' when owed > 0 then 'Nasiya' else '' end
  from jsonb_to_recordset(p->'items') as i(product_id uuid, qty numeric) join products pr on pr.id = i.product_id;
  update products pr set stock = pr.stock - i.qty, updated_at = now()
  from jsonb_to_recordset(p->'items') as i(product_id uuid, qty numeric) where pr.id = i.product_id;
  if owed > 0 then
    insert into debts(id, store_id, customer_id, sale_id, amount, left_amount, due_on, cod, created_at) values (sid, st, cust, sid, owed, owed, due, is_cod, at);
    perform private.debt_sync(cust);
  end if;
  if dl is not null then
    insert into deliveries(id, store_id, courier_id, name, phone, address, note, deliver_on, deliver_time, created_at)
    values (sid, st, (select id from couriers where id = (dl->>'courier_id')::uuid and store_id = st), left(coalesce(k->>'name',''),120), left(coalesce(k->>'phone',''),30),
      left(coalesce(dl->>'address',''),300), left(coalesce(dl->>'note',''),300), coalesce((dl->>'deliver_on')::date, d0), left(coalesce(dl->>'deliver_time',''),20), at);
  end if;
  if cf->>'fiscal' <> 'ochiq' and tot > 0 then insert into fiscal_receipts(id, store_id, sale_id, kind, mode) values (sid, st, sid, 'savdo', cf->>'fiscal'); end if;
  return jsonb_build_object('id', sid, 'total', tot, 'customer_id', cust);
end $$;

create or replace function public.pay_debt(p_id uuid, p_customer uuid, p_amount numeric, p_method text, p_seller uuid default null) returns numeric
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(false); c customers;
begin
  select * into c from customers where id = p_customer and store_id = st for update;
  if not found then raise exception 'Mijoz topilmadi'; end if;
  if exists (select 1 from debt_payments where id = p_id and store_id = st) then return c.debt; end if;
  if p_amount is null or p_amount <= 0 or p_amount > c.debt then raise exception 'To''lov 0 dan katta va qarzdan oshmasligi kerak'; end if;
  if p_seller is not null and not exists (select 1 from sellers where id = p_seller and store_id = st) then raise exception 'Sotuvchi topilmadi'; end if;
  insert into debt_payments(id, store_id, customer_id, seller_id, shift_id, amount, method)
  values (p_id, st, c.id, p_seller, (select id from shifts where seller_id = p_seller and closed_at is null), p_amount, p_method);
  perform private.debt_down(c.id, p_amount); perform private.debt_sync(c.id);
  return c.debt - p_amount;
end $$;

-- ───────────── QAYTARISH ─────────────
-- p_full: chekda qolgan hamma narsa. Yetib bormagan buyurtma to'liq qaytsa, yetkazish haqi ham qaytadi.
create function private.do_return(st uuid, p jsonb, p_full boolean) returns jsonb
language plpgsql set search_path = public as $$
declare rid uuid := (p->>'id')::uuid; s sales; its jsonb := p->'items'; k numeric; amt numeric; prof numeric; dp numeric := 0; n int; left_qty numeric; cdebt numeric; done numeric; act boolean; sh uuid := (p->>'shift_id')::uuid;
begin
  select * into s from sales where id = (p->>'sale_id')::uuid and store_id = st for update;
  if not found then raise exception 'Chek topilmadi'; end if;
  if exists (select 1 from sale_returns where id = rid) then
    return (select jsonb_build_object('amount', amount, 'debt_part', debt_part, 'paid', amount - debt_part, 'duplicate', true) from sale_returns where id = rid and sale_id = s.id);
  end if;
  if p_full then select jsonb_agg(jsonb_build_object('item_id', id, 'qty', qty - returned_qty)) into its from sale_items where sale_id = s.id and qty > returned_qty; end if;
  perform 1 from products where id in (select product_id from sale_items where sale_id = s.id) order by id for update;
  select count(distinct i.id), sum(round(r.qty * i.price)), sum(case when i.cost > 0 then round(r.qty * (i.price - i.cost)) else 0 end) into n, amt, prof
  from jsonb_to_recordset(its) as r(item_id bigint, qty numeric) join sale_items i on i.id = r.item_id and i.sale_id = s.id
  where r.qty > 0 and r.qty <= i.qty - i.returned_qty;
  if n = 0 or n is distinct from jsonb_array_length(its) then raise exception 'Qaytarish soni noto''g''ri'; end if;
  k := case when s.subtotal > 0 then (s.subtotal - s.discount) / s.subtotal else 1 end;   -- chegirma ulushi qaytarilmaydi
  prof := prof - (amt - round(amt * k)); amt := round(amt * k);

  insert into stock_moves(store_id, product_id, kind, before, after, note)
  select st, pr.id, 'vozvrat', pr.stock, pr.stock + r.qty, 'Chek ' || left(s.id::text, 8)
  from jsonb_to_recordset(its) as r(item_id bigint, qty numeric) join sale_items i on i.id = r.item_id join products pr on pr.id = i.product_id;
  update products pr set stock = pr.stock + r.qty, updated_at = now()
  from jsonb_to_recordset(its) as r(item_id bigint, qty numeric) join sale_items i on i.id = r.item_id where pr.id = i.product_id;
  update sale_items i set returned_qty = i.returned_qty + r.qty from jsonb_to_recordset(its) as r(item_id bigint, qty numeric) where i.id = r.item_id;
  select sum(qty - returned_qty) into left_qty from sale_items where sale_id = s.id;
  select coalesce(sum(profit),0) into done from sale_returns where sale_id = s.id;
  act := exists (select 1 from deliveries where id = s.id and status in ('yangi','yolda'));
  if left_qty = 0 and act then
    prof := s.profit - done; amt := s.total - s.returned;
    update deliveries set status = 'bekor', done_at = now() where id = s.id;
  elsif left_qty = 0 then   -- oxirgi qaytarish: yaxlitlash qoldig'ini yopadi, yetkazish haqi do'konda qoladi
    prof := s.profit - (s.delivery - s.delivery_cost) - done; amt := s.total - s.delivery - s.returned;
  else amt := least(amt, s.total - s.delivery - s.returned); end if;
  if s.debt > 0 then   -- avval qarz kamayadi, ortig'i qo'lga qaytariladi
    select debt into cdebt from customers where id = s.customer_id for update;
    dp := least(amt, cdebt, s.debt - (select coalesce(sum(debt_part),0) from sale_returns where sale_id = s.id));
    perform private.debt_down(s.customer_id, dp, s.id); perform private.debt_sync(s.customer_id);
  end if;
  if sh is not null then perform private.lock_shift(st, sh);
  else select id into sh from shifts where store_id = st and closed_at is null order by seller_id = s.seller_id desc, opened_at desc limit 1; end if;
  insert into sale_returns(id, store_id, sale_id, seller_id, shift_id, amount, debt_part, method, profit, items)
  values (rid, st, s.id, s.seller_id, sh, amt, dp, coalesce(p->>'method','cash'), prof, its);
  update sales set returned = returned + amt where id = s.id;
  if amt > 0 then insert into fiscal_receipts(id, store_id, sale_id, kind, mode) select rid, st, s.id, 'qaytarish', mode from fiscal_receipts where id = s.id; end if;
  return jsonb_build_object('amount', amt, 'debt_part', dp, 'paid', amt - dp);
end $$;
create or replace function public.return_items(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin return private.do_return(private.store(true), p, false); end $$;

create or replace function public.get_sale(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return (select to_jsonb(s) || jsonb_build_object('seller', l.name, 'customer', c.name, 'phone', c.phone, 'due_on', (select due_on from debts where id = s.id and left_amount > 0),
      'delivery_info', private.delivery_row(s.id), 'shifts', private.open_shifts(st),
      'fiscal', (select result || jsonb_build_object('mode', mode) from fiscal_receipts where id = s.id and status = 'tayyor'),
      'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'code', i.code, 'name', i.name, 'unit', i.unit, 'qty', i.qty,
        'price', i.price, 'returned_qty', i.returned_qty) order by i.id) from sale_items i where i.sale_id = s.id))
    from sales s join sellers l on l.id = s.seller_id left join customers c on c.id = s.customer_id where s.id = p_id and s.store_id = st);
end $$;
create or replace function public.list_sales(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true); pg int := greatest(coalesce((p->>'page')::int,1),1); m text := coalesce(p->>'method','');
begin
  return (with f as (select s.id, s.total, s.returned, s.cash, s.card, s.visa, s.debt, s.cod, s.discount, s.price_changed, s.over_limit, s.created_at, l.name as seller, c.name as customer
      from sales s join sellers l on l.id = s.seller_id left join customers c on c.id = s.customer_id
      where s.store_id = st and s.created_at >= private.ts((p->>'from')::date) and s.created_at < private.ts((p->>'to')::date + 1)
        and (coalesce(p->>'seller','') = '' or s.seller_id = (p->>'seller')::uuid)
        and (m = '' or (m = 'cash' and s.cash > 0) or (m = 'card' and s.card > 0) or (m = 'visa' and s.visa > 0) or (m = 'debt' and s.debt > 0) or (m = 'flag' and (s.over_limit or s.price_changed)) or (m = 'discount' and s.discount > 0)))
    select jsonb_build_object('count', (select count(*) from f), 'sum', (select coalesce(sum(total - returned),0) from f),
      'rows', (select coalesce(jsonb_agg(x), '[]') from (select * from f order by created_at desc, id limit 30 offset (pg-1)*30) x)));
end $$;

-- ───────────── YETKAZISH ─────────────
create function public.delivery_set(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(false); s sales; d deliveries; w text := p->>'status'; sel uuid := (p->>'seller_id')::uuid; cr uuid := (p->>'courier_id')::uuid; x numeric;
begin
  select * into s from sales where id = (p->>'id')::uuid and store_id = st for update;
  select * into d from deliveries where id = s.id for update;
  if not found then raise exception 'Buyurtma topilmadi'; end if;
  if d.status = w and w <> 'yolda' then return private.delivery_row(d.id); end if;   -- takroriy bosish
  if d.status in ('yetkazildi','bekor') then raise exception 'Bu buyurtma allaqachon yopilgan'; end if;
  if cr is not null and not exists (select 1 from couriers where id = cr and store_id = st and not deleted) then raise exception 'Kuryer topilmadi'; end if;
  if sel is not null and not exists (select 1 from sellers where id = sel and store_id = st) then raise exception 'Sotuvchi topilmadi'; end if;
  if w = 'yolda' then
    update deliveries set status = w, courier_id = coalesce(cr, courier_id), sent_at = coalesce(sent_at, now()) where id = d.id;
  elsif w = 'yetkazildi' then
    if s.cod then
      perform 1 from customers where id = s.customer_id for update;
      select left_amount into x from debts where id = s.id;
      if x > 0 and p->>'method' is not null then   -- kuryer pulni kassaga topshirdi
        insert into debt_payments(id, store_id, customer_id, seller_id, shift_id, amount, method)
        values ((p->>'pay_id')::uuid, st, s.customer_id, sel, (select id from shifts where seller_id = sel and closed_at is null), x, p->>'method');
        perform private.debt_down(s.customer_id, x, s.id);
      end if;
      update debts set cod = false where id = s.id;   -- pul olinmagan bo'lsa oddiy nasiyaga aylanadi
      perform private.debt_sync(s.customer_id);
    end if;
    update deliveries set status = w, courier_id = coalesce(cr, courier_id), done_at = now() where id = d.id;
  elsif w = 'bekor' then
    if s.cash + s.card + s.visa > s.returned and not exists (select 1 from store_members where user_id = auth.uid() and store_id = st and role = 'owner') then
      raise exception 'Pul oldindan to''langan. Bekor qilishni do''kon egasi boshqaruv panelida qiladi.'; end if;
    if exists (select 1 from sale_items where sale_id = s.id and qty > returned_qty) then
      perform private.do_return(st, jsonb_build_object('id', p->>'pay_id', 'sale_id', s.id, 'method', coalesce(p->>'method','cash')), true);
    else update deliveries set status = w, done_at = now() where id = d.id; end if;
  else raise exception 'Holat noto''g''ri'; end if;
  return private.delivery_row(d.id);
end $$;
create function public.list_deliveries(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return jsonb_build_object(
    'rows', (select coalesce(jsonb_agg(private.delivery_row(d.id) order by d.created_at desc), '[]') from deliveries d
      where d.store_id = st and (d.status in ('yangi','yolda') or (d.created_at >= private.ts(p_from) and d.created_at < private.ts(p_to + 1)))),
    'couriers', (select coalesce(jsonb_agg(x order by x.name), '[]') from (select c.id, c.name, c.phone, count(d.id) filter (where d.status = 'yetkazildi') as done, count(d.id) filter (where d.status = 'yolda') as active,
        coalesce(sum(s.delivery) filter (where d.status = 'yetkazildi'), 0) as fees
      from couriers c left join (deliveries d join sales s on s.id = d.id) on d.courier_id = c.id and d.created_at >= private.ts(p_from) and d.created_at < private.ts(p_to + 1)
      where c.store_id = st and not c.deleted group by c.id) x));
end $$;
create function public.save_courier(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  if p->>'id' is null then insert into couriers(store_id, name, phone) values (st, trim(p->>'name'), coalesce(p->>'phone',''));
  else update couriers set name = trim(p->>'name'), phone = coalesce(p->>'phone',''), deleted = coalesce((p->>'deleted')::boolean, false) where id = (p->>'id')::uuid and store_id = st; end if;
end $$;

-- ───────────── MIJOZLAR VA QARZLAR (egasi) ─────────────
create or replace function public.list_customers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return (select coalesce(jsonb_agg(x order by x.debt desc, x.sum desc), '[]') from (
    select c.id, c.name, c.phone, c.address, (select coalesce(sum(left_amount),0) from debts d where d.customer_id = c.id and d.left_amount > 0 and not d.cod) as debt, c.debt_limit, c.due_on, c.due_on < private.today() as late, count(s.id) as receipts,
      coalesce(sum(s.total - s.returned),0) as sum, max(s.created_at) as last_at,
      (select coalesce(sum(left_amount),0) from debts d where d.customer_id = c.id and d.left_amount > 0 and not d.cod and d.due_on < private.today()) as late_sum
    from customers c left join sales s on s.customer_id = c.id where c.store_id = st group by c.id) x);
end $$;
create or replace function public.customer_history(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return jsonb_build_object(
    'debts', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', created_at, 'amount', amount, 'left', left_amount, 'due_on', due_on, 'cod', cod, 'note', note, 'manual', sale_id is null) order by cod, due_on, created_at), '[]')
      from debts where customer_id = p_id and store_id = st and left_amount > 0),
    'rows', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]') from (
      (select 'savdo' as kind, id, total - returned as amount, debt, created_at from sales where customer_id = p_id and store_id = st order by created_at desc limit 50)
      union all (select 'eski', id, amount, amount, created_at from debts where customer_id = p_id and store_id = st and sale_id is null order by created_at desc limit 50)
      union all (select 'tolov', id, amount, 0, created_at from debt_payments where customer_id = p_id and store_id = st order by created_at desc limit 50)) x));
end $$;
drop function public.save_customer(jsonb);
create function public.save_customer(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); cid uuid := (p->>'id')::uuid; dup text;
begin
  select name into dup from customers where store_id = st and private.phone9(phone) = private.phone9(p->>'phone') and id is distinct from cid limit 1;
  if dup is not null then raise exception 'Bu telefon "%" nomli mijozda bor', dup; end if;
  if cid is null then
    if (select count(*) from customers where store_id = st) >= private.tier_limit(st, 'customers') then raise exception 'Tarifdagi mijozlar soni tugadi. Kengroq tarifga o''ting.'; end if;
    insert into customers(store_id, name, phone, address, debt_limit) values (st, trim(p->>'name'), coalesce(p->>'phone',''), coalesce(p->>'address',''), (p->>'debt_limit')::numeric) returning id into cid;
  else
    update customers set name = trim(p->>'name'), phone = coalesce(p->>'phone',''), address = coalesce(p->>'address',''), debt_limit = (p->>'debt_limit')::numeric, updated_at = now() where id = cid and store_id = st;
    if not found then raise exception 'Mijoz topilmadi'; end if;
  end if;
  return cid;
end $$;
-- Daftardagi eski qarz: savdo va foydaga kirmaydi, faqat undirilganda pul bo'lib ko'rinadi
create function public.add_debt(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); cid uuid := (p->>'customer_id')::uuid;
begin
  perform 1 from customers where id = cid and store_id = st for update;
  if not found then raise exception 'Mijoz topilmadi'; end if;
  insert into debts(id, store_id, customer_id, amount, left_amount, due_on, note) values ((p->>'id')::uuid, st, cid, (p->>'amount')::numeric, (p->>'amount')::numeric, (p->>'due_on')::date, left(coalesce(p->>'note',''),200)) on conflict (id) do nothing;
  perform private.debt_sync(cid);
end $$;
create function public.set_debt_due(p_debt uuid, p_due date) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); cid uuid;
begin
  if p_due is null or p_due not between private.today() - 3650 and private.today() + 3650 then raise exception 'Sana noto''g''ri'; end if;
  select customer_id into cid from debts where id = p_debt and store_id = st;
  if not found then raise exception 'Qarz topilmadi'; end if;
  perform 1 from customers where id = cid for update;
  update debts set due_on = p_due where id = p_debt; perform private.debt_sync(cid);
end $$;
-- Faqat qo'lda yozilgan va hali to'lanmagan qarz o'chadi
create function public.delete_debt(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); cid uuid;
begin
  select customer_id into cid from debts where id = p_id and store_id = st and sale_id is null;
  if not found then raise exception 'Bu qarz savdodan paydo bo''lgan: Savdolar bo''limida qaytaring'; end if;
  perform 1 from customers where id = cid for update;
  delete from debts where id = p_id and left_amount = amount;
  if not found then raise exception 'Bu qarzning bir qismi to''langan, o''chirib bo''lmaydi'; end if;
  perform private.debt_sync(cid);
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
