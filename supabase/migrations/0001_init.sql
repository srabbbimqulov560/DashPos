-- DashPos: to'liq sxema.
-- Qoida: jadvallarga brauzerdan to'g'ridan-to'g'ri kirish YO'Q (RLS yoqilgan, siyosat va grant yo'q).
-- Hamma narsa quyidagi funksiyalar orqali o'tadi, ular do'konni auth.uid() dan aniqlaydi.
-- Xato kodlari: PT402 = bloklangan/obuna tugagan, PT403 = huquq yo'q, P0001 = noto'g'ri ma'lumot.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public;

-- ───────────── JADVALLAR ─────────────
create table public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  phone text not null default '',
  owner_email text not null,
  kassa_email text not null,
  plan text not null default 'oylik' check (plan in ('oylik','yillik','vip')),
  status text not null default 'faol' check (status in ('faol','bloklangan')),
  ends_on date,
  tg_chat_id bigint,
  tg_code text unique,
  last_daily date,
  pin_fails int not null default 0,
  pin_locked_until timestamptz,
  created_at timestamptz not null default now(),
  check (plan = 'vip' or ends_on is not null)
);
create table public.store_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  role text not null check (role in ('owner','kassa'))
);
create table public.super_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  code text not null check (length(code) between 1 and 64),
  name text not null check (length(name) between 1 and 200),
  cost numeric(14,2) not null default 0 check (cost >= 0),
  price numeric(14,2) not null check (price >= 0),
  stock numeric(14,3) not null default 0,
  unit text not null default 'dona' check (unit in ('dona','kilo','metr','qadoq')),
  warning numeric(14,3) not null default 5 check (warning >= 0),
  low_notified boolean not null default false,
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index products_code on public.products(store_id, code) where not deleted;
create index products_sync on public.products(store_id, updated_at);

create table public.sellers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  pin_hash text not null,
  percentage numeric(5,2) not null default 0 check (percentage between 0 and 100),
  blocked boolean not null default false,
  deleted boolean not null default false,
  created_at timestamptz not null default now()
);
create index sellers_store on public.sellers(store_id);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  phone text not null default '',
  debt numeric(14,2) not null default 0 check (debt >= 0),
  due_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index customers_store on public.customers(store_id, updated_at);

create table public.shifts (
  id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  seller_id uuid not null references public.sellers(id),
  opened_at timestamptz not null default now(),
  opening_cash numeric(14,2) not null default 0 check (opening_cash >= 0),
  closed_at timestamptz,
  counted_cash numeric(14,2) check (counted_cash >= 0),
  note text not null default ''
);
create unique index shifts_one_open on public.shifts(seller_id) where closed_at is null;
create index shifts_store on public.shifts(store_id, opened_at desc);

create table public.sales (
  id uuid primary key,                      -- kassa yaratadi: qayta yuborilsa ikkilanmaydi
  store_id uuid not null references public.stores(id) on delete cascade,
  seller_id uuid not null references public.sellers(id),
  customer_id uuid references public.customers(id) on delete set null,
  shift_id uuid references public.shifts(id),
  subtotal numeric(14,2) not null,
  delivery numeric(14,2) not null default 0 check (delivery >= 0),
  discount numeric(14,2) not null default 0 check (discount >= 0),
  total numeric(14,2) not null check (total >= 0),
  profit numeric(14,2) not null,
  cash numeric(14,2) not null default 0 check (cash >= 0),
  card numeric(14,2) not null default 0 check (card >= 0),
  visa numeric(14,2) not null default 0 check (visa >= 0),
  debt numeric(14,2) not null default 0 check (debt >= 0),
  returned numeric(14,2) not null default 0,
  price_changed boolean not null default false,
  created_at timestamptz not null,
  received_at timestamptz not null default now(),
  check (cash + card + visa + debt = total),
  check (debt = 0 or customer_id is not null)
);
create index sales_store on public.sales(store_id, created_at desc);
create index sales_shift on public.sales(shift_id);
create index sales_customer on public.sales(customer_id);

create table public.sale_items (
  id bigint generated always as identity primary key,
  sale_id uuid not null references public.sales(id) on delete cascade,
  store_id uuid not null,
  product_id uuid not null references public.products(id) on delete cascade,
  code text not null, name text not null, unit text not null,
  qty numeric(14,3) not null check (qty > 0),
  price numeric(14,2) not null check (price >= 0),
  cost numeric(14,2) not null default 0,
  returned_qty numeric(14,3) not null default 0,
  check (returned_qty between 0 and qty)
);
create index sale_items_sale on public.sale_items(sale_id);
create index sale_items_product on public.sale_items(product_id);

create table public.sale_returns (
  id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  sale_id uuid not null references public.sales(id) on delete cascade,
  seller_id uuid not null references public.sellers(id),
  shift_id uuid references public.shifts(id),
  amount numeric(14,2) not null,
  debt_part numeric(14,2) not null default 0,
  method text not null check (method in ('cash','card','visa')),
  profit numeric(14,2) not null,
  created_at timestamptz not null default now()
);
create index sale_returns_store on public.sale_returns(store_id, created_at);
create index sale_returns_sale on public.sale_returns(sale_id);

create table public.debt_payments (
  id uuid primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  seller_id uuid references public.sellers(id),
  shift_id uuid references public.shifts(id),
  amount numeric(14,2) not null check (amount > 0),
  method text not null check (method in ('cash','card','visa')),
  created_at timestamptz not null default now()
);
create index debt_payments_store on public.debt_payments(store_id, created_at);
create index debt_payments_customer on public.debt_payments(customer_id);

create table public.stock_moves (
  id bigint generated always as identity primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  kind text not null check (kind in ('yangi','sotildi','vozvrat','kirim','tahrir','import','nollash','ochirildi')),
  before numeric(14,3) not null,
  after numeric(14,3) not null,
  actor text not null default 'Admin',
  note text not null default '',
  created_at timestamptz not null default now()
);
create index stock_moves_store on public.stock_moves(store_id, created_at desc);
create index stock_moves_product on public.stock_moves(product_id);

create table public.expense_cats (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  type text not null check (type in ('korxona','soliq','texnika')),
  name text not null check (length(trim(name)) between 1 and 120),
  phone text not null default '',
  person text not null default ''
);
create index expense_cats_store on public.expense_cats(store_id);
create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  cat_id uuid not null references public.expense_cats(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  note text not null default '',
  spent_on date not null
);
create index expenses_store on public.expenses(store_id, spent_on);
create index expenses_cat on public.expenses(cat_id);

create table public.requests (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('lead','support')),
  name text not null default '', phone text not null default '',
  store_name text not null default '', message text not null default '',
  tg_chat_id bigint,
  done boolean not null default false,
  created_at timestamptz not null default now()
);

-- ───────────── ICHKI YORDAMCHILAR ─────────────
create function private.today() returns date language sql stable as
$$ select (now() at time zone 'Asia/Tashkent')::date $$;
create function private.ts(d date) returns timestamptz language sql immutable as
$$ select d::timestamp at time zone 'Asia/Tashkent' $$;

create function private.store(p_owner boolean) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v record;
begin
  select m.store_id, m.role, s.status, s.ends_on into v
  from store_members m join stores s on s.id = m.store_id where m.user_id = auth.uid();
  if not found or (p_owner and v.role <> 'owner') then
    raise exception 'Bu amal uchun huquqingiz yo''q' using errcode = 'PT403';
  end if;
  if v.status <> 'faol' or v.ends_on < private.today() then
    raise exception 'Do''kon bloklangan yoki obuna muddati tugagan' using errcode = 'PT402';
  end if;
  return v.store_id;
end $$;

create function private.need_super() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from super_admins where user_id = auth.uid()) then
    raise exception 'Bu amal uchun huquqingiz yo''q' using errcode = 'PT403';
  end if;
end $$;

-- Hisobot: sayt ham, bot ham shuni ishlatadi. Pul hisobi savdo kuni bo'yicha, vozvrat esa qaytarilgan kuni ayriladi.
create function private.report(p_store uuid, p_from date, p_to date) returns jsonb
language plpgsql stable set search_path = public as $$
declare t0 timestamptz := private.ts(p_from); t1 timestamptz := private.ts(p_to + 1);
        days int := p_to - p_from + 1; r jsonb; step text;
begin
  if days < 1 or days > 800 then raise exception 'Sana oralig''i noto''g''ri'; end if;
  step := case when days = 1 then 'HH24' when days <= 62 then 'YYYY-MM-DD' else 'YYYY-MM' end;
  select jsonb_build_object('receipts', count(*), 'gross', coalesce(sum(total),0),
    'cash', coalesce(sum(cash),0), 'card', coalesce(sum(card),0), 'visa', coalesce(sum(visa),0),
    'debt', coalesce(sum(debt),0), 'discount', coalesce(sum(discount),0), 'profit_gross', coalesce(sum(profit),0))
  into r from sales where store_id = p_store and created_at >= t0 and created_at < t1;
  r := r || (select jsonb_build_object('returns', coalesce(sum(amount),0), 'returns_profit', coalesce(sum(profit),0),
    'returns_paid', coalesce(sum(amount - debt_part),0))
    from sale_returns where store_id = p_store and created_at >= t0 and created_at < t1);
  r := r || (select jsonb_build_object('debt_paid', coalesce(sum(amount),0))
    from debt_payments where store_id = p_store and created_at >= t0 and created_at < t1);
  r := r || (select jsonb_build_object('expenses', coalesce(sum(amount),0))
    from expenses where store_id = p_store and spent_on between p_from and p_to);
  r := r || jsonb_build_object('revenue', (r->>'gross')::numeric - (r->>'returns')::numeric,
    'profit', (r->>'profit_gross')::numeric - (r->>'returns_profit')::numeric,
    'net', (r->>'profit_gross')::numeric - (r->>'returns_profit')::numeric - (r->>'expenses')::numeric,
    'money_in', (r->>'gross')::numeric - (r->>'debt')::numeric + (r->>'debt_paid')::numeric - (r->>'returns_paid')::numeric);
  r := r || jsonb_build_object('prev_revenue',
    (select coalesce(sum(total),0) from sales where store_id = p_store and created_at >= private.ts(p_from - days) and created_at < t0)
    - (select coalesce(sum(amount),0) from sale_returns where store_id = p_store and created_at >= private.ts(p_from - days) and created_at < t0));
  r := r || jsonb_build_object('series', (select coalesce(jsonb_object_agg(k, v), '{}') from (
    select k, sum(v) v from (
      select to_char(created_at at time zone 'Asia/Tashkent', step) k, total v from sales
        where store_id = p_store and created_at >= t0 and created_at < t1
      union all select to_char(created_at at time zone 'Asia/Tashkent', step), -amount from sale_returns
        where store_id = p_store and created_at >= t0 and created_at < t1) x group by k) y));
  with it as (
    select i.product_id, min(i.name) as name, min(i.unit) as unit, sum(i.qty - i.returned_qty) as qty,
      sum(round((i.qty - i.returned_qty) * i.price)) as sum,
      sum(case when i.cost > 0 then round((i.qty - i.returned_qty) * (i.price - i.cost)) else 0 end) as profit
    from sales s join sale_items i on i.sale_id = s.id
    where s.store_id = p_store and s.created_at >= t0 and s.created_at < t1
    group by i.product_id having sum(i.qty - i.returned_qty) > 0)
  select r || jsonb_build_object(
    'top_qty', (select coalesce(jsonb_agg(x), '[]') from (select * from it order by qty desc, sum desc limit 10) x),
    'top_sum', (select coalesce(jsonb_agg(x), '[]') from (select * from it order by sum desc limit 10) x),
    'top_profit', (select coalesce(jsonb_agg(x), '[]') from (select * from it order by profit desc limit 10) x)) into r;
  r := r || jsonb_build_object('sellers', (select coalesce(jsonb_agg(x order by x.sum desc), '[]') from (
    select l.name, l.percentage, count(s.id) as receipts,
      coalesce(sum(s.total),0) - coalesce((select sum(amount) from sale_returns q where q.seller_id = l.id
         and q.created_at >= t0 and q.created_at < t1),0) as sum
    from sellers l left join sales s on s.seller_id = l.id and s.created_at >= t0 and s.created_at < t1
    where l.store_id = p_store group by l.id having count(s.id) > 0 or not l.deleted) x));
  return r;
end $$;

-- ───────────── HAMMA A'ZOLAR (egasi va kassa) ─────────────
create function public.my_profile() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('role', m.role, 'store_id', s.id, 'store', s.name, 'phone', s.phone, 'plan', s.plan,
      'ends_on', s.ends_on, 'status', s.status, 'telegram', s.tg_chat_id is not null, 'kassa_email', s.kassa_email,
      'active', s.status = 'faol' and (s.ends_on is null or s.ends_on >= private.today()))
    from store_members m join stores s on s.id = m.store_id where m.user_id = auth.uid()), '{}'::jsonb)
  || jsonb_build_object('super', exists (select 1 from super_admins where user_id = auth.uid()))
$$;

create function public.kassa_data(p_since timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(false); since timestamptz := coalesce(p_since - interval '1 minute', '-infinity');
begin
  return jsonb_build_object('now', now(),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'price', price,
        'stock', stock, 'unit', unit, 'warning', warning, 'deleted', deleted)), '[]')
      from products where store_id = st and updated_at > since and (p_since is not null or not deleted)),
    'customers', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'phone', phone, 'debt', debt)), '[]')
      from customers where store_id = st and updated_at > since),
    'top', (select coalesce(jsonb_agg(product_id), '[]') from (
      select i.product_id from sales s join sale_items i on i.sale_id = s.id
      where s.store_id = st and s.created_at > now() - interval '30 days'
      group by 1 order by count(*) desc limit 24) x));
end $$;

create function public.seller_login(p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare st uuid := private.store(false); v record; lock_t timestamptz;
begin
  select pin_locked_until into lock_t from stores where id = st for update;
  if lock_t > now() then return jsonb_build_object('error', 'Juda ko''p xato urinish. 1 daqiqadan keyin qayta kiring.'); end if;
  select * into v from sellers where store_id = st and not deleted and pin_hash = crypt(p_pin, pin_hash);
  if not found then
    -- raise emas, return: aks holda hisoblagich orqaga qaytadi
    update stores set pin_locked_until = case when pin_fails >= 9 then now() + interval '1 minute' end,
      pin_fails = case when pin_fails >= 9 then 0 else pin_fails + 1 end where id = st;
    return jsonb_build_object('error', 'PIN-kod xato');
  end if;
  update stores set pin_fails = 0 where id = st and pin_fails > 0;
  if v.blocked then return jsonb_build_object('error', 'Siz admin tomonidan vaqtincha bloklangansiz'); end if;
  return jsonb_build_object('id', v.id, 'name', v.name, 'percentage', v.percentage,
    'shift', (select jsonb_build_object('id', id, 'opened_at', opened_at) from shifts where seller_id = v.id and closed_at is null));
end $$;

create function public.seller_stats(p_seller uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(false); v record; s numeric; n int;
begin
  select * into v from sellers where id = p_seller and store_id = st;
  if not found or v.deleted or v.blocked then return jsonb_build_object('blocked', true); end if;
  select count(*), coalesce(sum(total),0) into n, s from sales where seller_id = v.id and created_at >= private.ts(private.today());
  s := s - (select coalesce(sum(amount),0) from sale_returns where seller_id = v.id and created_at >= private.ts(private.today()));
  return jsonb_build_object('blocked', false, 'receipts', n, 'revenue', s, 'percentage', v.percentage, 'share', round(s * v.percentage / 100));
end $$;

create function private.shift_cash(p_shift uuid) returns numeric
language sql stable set search_path = public as $$
  select h.opening_cash
    + (select coalesce(sum(cash),0) from sales where shift_id = h.id)
    + (select coalesce(sum(amount),0) from debt_payments where shift_id = h.id and method = 'cash')
    - (select coalesce(sum(amount - debt_part),0) from sale_returns where shift_id = h.id and method = 'cash')
  from shifts h where h.id = p_shift
$$;

create function public.open_shift(p_id uuid, p_seller uuid, p_cash numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(false); v uuid;
begin
  if not exists (select 1 from sellers where id = p_seller and store_id = st and not blocked and not deleted) then
    raise exception 'Sotuvchi topilmadi'; end if;
  insert into shifts(id, store_id, seller_id, opening_cash) values (p_id, st, p_seller, p_cash) on conflict do nothing;
  select id into v from shifts where seller_id = p_seller and closed_at is null;
  return v;
end $$;

create function public.close_shift(p_id uuid, p_counted numeric, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(false); v shifts; e numeric;
begin
  update shifts set closed_at = coalesce(closed_at, now()), counted_cash = coalesce(counted_cash, p_counted),
    note = case when closed_at is null then left(coalesce(p_note,''), 300) else note end
  where id = p_id and store_id = st returning * into v;
  if not found then raise exception 'Smena topilmadi'; end if;
  e := private.shift_cash(v.id);
  return jsonb_build_object('expected', e, 'counted', v.counted_cash, 'diff', v.counted_cash - e);
end $$;

create function public.create_sale(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st uuid := private.store(false); sid uuid := (p->>'id')::uuid; sel sellers;
  sub numeric; dlv numeric := round(coalesce((p->>'delivery')::numeric, 0)); dsc numeric := round(coalesce((p->>'discount')::numeric, 0));
  tot numeric; prof numeric; chg boolean; n int; uniq int; cust uuid; owed numeric := coalesce((p->'pay'->>'debt')::numeric, 0);
  days int := coalesce((p->'customer'->>'days')::int, 15); at timestamptz := least(coalesce((p->>'created_at')::timestamptz, now()), now());
  shf uuid;
begin
  if sid is null then raise exception 'Chek raqami yo''q'; end if;
  -- Bir xil chek parallel yoki qayta kelsa, ikkinchisi shu yerda kutadi va mavjudini oladi
  perform pg_advisory_xact_lock(hashtextextended(sid::text, 0));
  if exists (select 1 from sales where id = sid) then
    if not exists (select 1 from sales where id = sid and store_id = st) then raise exception 'Chek raqami band'; end if;
    return jsonb_build_object('id', sid, 'duplicate', true);
  end if;
  select * into sel from sellers where id = (p->>'seller_id')::uuid and store_id = st;
  if not found then raise exception 'Sotuvchi topilmadi'; end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Savat bo''sh'; end if;

  -- id tartibida qulflash: ikki kassa bir vaqtda sotsa deadlock bo'lmaydi
  perform 1 from products where store_id = st and id in (select (x->>'product_id')::uuid from jsonb_array_elements(p->'items') x) order by id for update;
  select count(*), sum(round(i.price * i.qty)), sum(case when pr.cost > 0 then round((i.price - pr.cost) * i.qty) else 0 end),
    bool_or(i.price <> pr.price), count(distinct i.product_id) into n, sub, prof, chg, uniq
  from jsonb_to_recordset(p->'items') as i(product_id uuid, qty numeric, price numeric)
  join products pr on pr.id = i.product_id and pr.store_id = st where i.qty > 0 and i.price >= 0;
  if n <> jsonb_array_length(p->'items') or uniq <> n then raise exception 'Savatdagi mahsulot noto''g''ri'; end if;
  if dsc > sub then raise exception 'Chegirma summadan katta'; end if;
  tot := sub + dlv - dsc; prof := prof - dsc;

  if p->'customer' is not null and jsonb_typeof(p->'customer') = 'object' then
    cust := (p->'customer'->>'id')::uuid;
    if cust is not null then
      perform 1 from customers where id = cust and store_id = st;
      if not found then
        -- oflaynda yaratilgan yangi mijoz: id kassadan keladi
        insert into customers(id, store_id, name, phone) values (cust, st, trim(p->'customer'->>'name'), coalesce(p->'customer'->>'phone',''));
      end if;
    end if;
  end if;
  if owed > 0 and cust is null then raise exception 'Nasiya uchun mijoz kerak'; end if;
  if owed > 0 and days not between 1 and 365 then raise exception 'Nasiya muddati 1-365 kun bo''lishi kerak'; end if;
  select id into shf from shifts where id = (p->>'shift_id')::uuid and store_id = st;

  if coalesce((p->'pay'->>'cash')::numeric,0) + coalesce((p->'pay'->>'card')::numeric,0) + coalesce((p->'pay'->>'visa')::numeric,0) + owed <> tot then
    raise exception 'To''lov summasi chek summasiga teng emas'; end if;
  insert into sales(id, store_id, seller_id, customer_id, shift_id, subtotal, delivery, discount, total, profit, cash, card, visa, debt, price_changed, created_at)
  values (sid, st, sel.id, cust, shf, sub, dlv, dsc, tot, prof, coalesce((p->'pay'->>'cash')::numeric,0),
    coalesce((p->'pay'->>'card')::numeric,0), coalesce((p->'pay'->>'visa')::numeric,0), owed, chg, at);
  insert into sale_items(sale_id, store_id, product_id, code, name, unit, qty, price, cost)
  select sid, st, pr.id, pr.code, pr.name, pr.unit, i.qty, i.price, pr.cost
  from jsonb_to_recordset(p->'items') as i(product_id uuid, qty numeric, price numeric) join products pr on pr.id = i.product_id;
  insert into stock_moves(store_id, product_id, kind, before, after, actor, note)
  select st, pr.id, 'sotildi', pr.stock, pr.stock - i.qty, sel.name, case when owed > 0 then 'Nasiya' else '' end
  from jsonb_to_recordset(p->'items') as i(product_id uuid, qty numeric) join products pr on pr.id = i.product_id;
  update products pr set stock = pr.stock - i.qty, updated_at = now()
  from jsonb_to_recordset(p->'items') as i(product_id uuid, qty numeric) where pr.id = i.product_id;
  if owed > 0 then
    update customers set debt = debt + owed, due_on = (at at time zone 'Asia/Tashkent')::date + days, updated_at = now() where id = cust;
  end if;
  return jsonb_build_object('id', sid, 'total', tot);
end $$;

create function public.pay_debt(p_id uuid, p_customer uuid, p_amount numeric, p_method text, p_seller uuid default null) returns numeric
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
  update customers set debt = debt - p_amount, due_on = case when debt = p_amount then null else due_on end, updated_at = now() where id = c.id;
  return c.debt - p_amount;
end $$;

-- ───────────── EGASI ─────────────
create function public.list_products() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'cost', p.cost, 'price', p.price,
      'stock', p.stock, 'unit', p.unit, 'warning', p.warning, 'created_at', p.created_at, 'last_sold', l.at) order by p.name), '[]')
    from products p left join (select i.product_id, max(s.created_at) at from sale_items i join sales s on s.id = i.sale_id
      where s.store_id = st group by 1) l on l.product_id = p.id
    where p.store_id = st and not p.deleted);
end $$;

create function public.save_product(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); v products; pid uuid := (p->>'id')::uuid; ns numeric := (p->>'stock')::numeric;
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
    stock = ns, unit = p->>'unit', warning = coalesce((p->>'warning')::numeric,5), low_notified = low_notified and ns <= warning, updated_at = now() where id = pid;
  if ns <> v.stock or v.price <> (p->>'price')::numeric or v.cost <> coalesce((p->>'cost')::numeric,0) then
    insert into stock_moves(store_id, product_id, kind, before, after, note) values (st, pid, 'tahrir', v.stock, ns,
      case when v.price <> (p->>'price')::numeric then 'Narx: ' || trim_scale(v.price) || ' > ' || (p->>'price') else '' end);
  end if;
  return pid;
end $$;

create function public.import_products(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); a int; u int;
begin
  if jsonb_array_length(p) > 20000 then raise exception 'Bir martada 20 000 tagacha mahsulot'; end if;
  if exists (select 1 from jsonb_to_recordset(p) as r(code text) group by code having count(*) > 1) then raise exception 'Faylda takror kodlar bor'; end if;
  perform 1 from products where store_id = st and not deleted order by id for update;
  insert into stock_moves(store_id, product_id, kind, before, after)
  select st, pr.id, 'import', pr.stock, r.stock from jsonb_to_recordset(p) as r(code text, stock numeric)
  join products pr on pr.store_id = st and pr.code = r.code and not pr.deleted;
  update products pr set name = r.name, cost = r.cost, price = r.price, stock = r.stock, unit = r.unit, warning = r.warning, updated_at = now()
  from jsonb_to_recordset(p) as r(code text, name text, cost numeric, price numeric, stock numeric, unit text, warning numeric)
  where pr.store_id = st and pr.code = r.code and not pr.deleted;
  get diagnostics u = row_count;
  with ins as (
    insert into products(store_id, code, name, cost, price, stock, unit, warning)
    select st, r.code, r.name, r.cost, r.price, r.stock, r.unit, r.warning
    from jsonb_to_recordset(p) as r(code text, name text, cost numeric, price numeric, stock numeric, unit text, warning numeric)
    where not exists (select 1 from products x where x.store_id = st and x.code = r.code and not x.deleted) returning id, stock),
  mv as (insert into stock_moves(store_id, product_id, kind, before, after) select st, id, 'import', 0, stock from ins)
  select count(*) into a from ins;
  return jsonb_build_object('added', a, 'updated', u);
end $$;

create function public.delete_product(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); v products;
begin
  update products set deleted = true, updated_at = now() where id = p_id and store_id = st and not deleted returning * into v;
  if found then insert into stock_moves(store_id, product_id, kind, before, after) values (st, v.id, 'ochirildi', v.stock, 0); end if;
end $$;

create function public.zero_stock() returns int
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); n int;
begin
  perform 1 from products where store_id = st and not deleted order by id for update;
  insert into stock_moves(store_id, product_id, kind, before, after) select st, id, 'nollash', stock, 0 from products where store_id = st and not deleted and stock <> 0;
  update products set stock = 0, updated_at = now() where store_id = st and not deleted and stock <> 0;
  get diagnostics n = row_count; return n;
end $$;

create function public.receive_stock(p_items jsonb, p_note text default '') returns int
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); n int;
begin
  perform 1 from products where store_id = st and id in (select (x->>'product_id')::uuid from jsonb_array_elements(p_items) x) order by id for update;
  select count(distinct pr.id) into n from jsonb_to_recordset(p_items) as i(product_id uuid, qty numeric, cost numeric)
    join products pr on pr.id = i.product_id and pr.store_id = st and not pr.deleted where i.qty > 0 and i.cost >= 0;
  if n = 0 or n <> jsonb_array_length(p_items) then raise exception 'Kirim ro''yxati noto''g''ri'; end if;
  insert into stock_moves(store_id, product_id, kind, before, after, note)
  select st, pr.id, 'kirim', pr.stock, pr.stock + i.qty, left(coalesce(p_note,''), 200)
  from jsonb_to_recordset(p_items) as i(product_id uuid, qty numeric) join products pr on pr.id = i.product_id;
  update products pr set stock = pr.stock + i.qty, cost = i.cost, low_notified = low_notified and pr.stock + i.qty <= warning, updated_at = now()
  from jsonb_to_recordset(p_items) as i(product_id uuid, qty numeric, cost numeric) where pr.id = i.product_id;
  return n;
end $$;

create function public.list_moves(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true); q text := '%' || lower(coalesce(p->>'search','')) || '%'; pg int := greatest(coalesce((p->>'page')::int,1),1);
begin
  return (with f as (select m.id, m.kind, m.before, m.after, m.actor, m.note, m.created_at, pr.name, pr.code, pr.unit
      from stock_moves m join products pr on pr.id = m.product_id
      where m.store_id = st and m.created_at >= private.ts((p->>'from')::date) and m.created_at < private.ts((p->>'to')::date + 1)
        and (coalesce(p->>'kind','') = '' or m.kind = p->>'kind') and (lower(pr.name) like q or lower(pr.code) like q))
    select jsonb_build_object('count', (select count(*) from f),
      'rows', (select coalesce(jsonb_agg(x), '[]') from (select * from f order by id desc limit 30 offset (pg-1)*30) x)));
end $$;

create function public.list_sellers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'percentage', l.percentage, 'blocked', l.blocked,
      'today', (select coalesce(sum(total),0) from sales s where s.seller_id = l.id and s.created_at >= private.ts(private.today()))
             - (select coalesce(sum(amount),0) from sale_returns r where r.seller_id = l.id and r.created_at >= private.ts(private.today()))) order by l.name), '[]')
    from sellers l where l.store_id = st and not l.deleted);
end $$;

create function public.save_seller(p jsonb) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare st uuid := private.store(true); sid uuid := (p->>'id')::uuid; pin text := coalesce(p->>'pin','');
begin
  if pin <> '' or sid is null then
    if pin !~ '^\d{4}$' then raise exception 'PIN-kod 4 ta raqam bo''lishi kerak'; end if;
    perform 1 from stores where id = st for update;
    if exists (select 1 from sellers where store_id = st and not deleted and id is distinct from sid and pin_hash = crypt(pin, pin_hash)) then
      raise exception 'Bu PIN-kod band, boshqasini tanlang'; end if;
  end if;
  if sid is null then
    insert into sellers(store_id, name, pin_hash, percentage) values (st, trim(p->>'name'), crypt(pin, gen_salt('bf', 6)), coalesce((p->>'percentage')::numeric,0)) returning id into sid;
  else
    update sellers set name = trim(p->>'name'), percentage = coalesce((p->>'percentage')::numeric,0), blocked = coalesce((p->>'blocked')::boolean, blocked),
      pin_hash = case when pin <> '' then crypt(pin, gen_salt('bf', 6)) else pin_hash end where id = sid and store_id = st and not deleted;
    if not found then raise exception 'Sotuvchi topilmadi'; end if;
  end if;
  return sid;
end $$;

create function public.delete_seller(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true);
begin update sellers set deleted = true where id = p_id and store_id = st; end $$;

create function public.list_sales(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true); pg int := greatest(coalesce((p->>'page')::int,1),1); m text := coalesce(p->>'method','');
begin
  return (with f as (select s.id, s.total, s.returned, s.cash, s.card, s.visa, s.debt, s.price_changed, s.created_at, l.name as seller, c.name as customer
      from sales s join sellers l on l.id = s.seller_id left join customers c on c.id = s.customer_id
      where s.store_id = st and s.created_at >= private.ts((p->>'from')::date) and s.created_at < private.ts((p->>'to')::date + 1)
        and (coalesce(p->>'seller','') = '' or s.seller_id = (p->>'seller')::uuid)
        and (m = '' or (m = 'cash' and s.cash > 0) or (m = 'card' and s.card > 0) or (m = 'visa' and s.visa > 0) or (m = 'debt' and s.debt > 0)))
    select jsonb_build_object('count', (select count(*) from f), 'sum', (select coalesce(sum(total - returned),0) from f),
      'rows', (select coalesce(jsonb_agg(x), '[]') from (select * from f order by created_at desc, id limit 30 offset (pg-1)*30) x)));
end $$;

create function public.get_sale(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return (select to_jsonb(s) || jsonb_build_object('seller', l.name, 'customer', c.name,
      'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'code', i.code, 'name', i.name, 'unit', i.unit, 'qty', i.qty,
        'price', i.price, 'returned_qty', i.returned_qty) order by i.id) from sale_items i where i.sale_id = s.id))
    from sales s join sellers l on l.id = s.seller_id left join customers c on c.id = s.customer_id where s.id = p_id and s.store_id = st);
end $$;

create function public.return_items(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); rid uuid := (p->>'id')::uuid; s sales; k numeric; amt numeric; prof numeric; dp numeric := 0; n int; left_qty numeric; cdebt numeric;
begin
  select * into s from sales where id = (p->>'sale_id')::uuid and store_id = st for update;
  if not found then raise exception 'Chek topilmadi'; end if;
  if exists (select 1 from sale_returns where id = rid) then return jsonb_build_object('duplicate', true); end if;
  perform 1 from products where id in (select product_id from sale_items where sale_id = s.id) order by id for update;
  select count(distinct i.id), sum(round(r.qty * i.price)), sum(case when i.cost > 0 then round(r.qty * (i.price - i.cost)) else 0 end) into n, amt, prof
  from jsonb_to_recordset(p->'items') as r(item_id bigint, qty numeric) join sale_items i on i.id = r.item_id and i.sale_id = s.id
  where r.qty > 0 and r.qty <= i.qty - i.returned_qty;
  if n = 0 or n <> jsonb_array_length(p->'items') then raise exception 'Qaytarish soni noto''g''ri'; end if;
  k := case when s.subtotal > 0 then (s.subtotal - s.discount) / s.subtotal else 1 end;   -- chegirma ulushi qaytarilmaydi
  prof := prof - (amt - round(amt * k)); amt := round(amt * k);

  insert into stock_moves(store_id, product_id, kind, before, after, note)
  select st, pr.id, 'vozvrat', pr.stock, pr.stock + r.qty, 'Chek ' || left(s.id::text, 8)
  from jsonb_to_recordset(p->'items') as r(item_id bigint, qty numeric) join sale_items i on i.id = r.item_id join products pr on pr.id = i.product_id;
  update products pr set stock = pr.stock + r.qty, updated_at = now()
  from jsonb_to_recordset(p->'items') as r(item_id bigint, qty numeric) join sale_items i on i.id = r.item_id where pr.id = i.product_id;
  update sale_items i set returned_qty = i.returned_qty + r.qty from jsonb_to_recordset(p->'items') as r(item_id bigint, qty numeric) where i.id = r.item_id;
  select sum(qty - returned_qty) into left_qty from sale_items where sale_id = s.id;
  if left_qty = 0 then   -- oxirgi qaytarish: yaxlitlash qoldig'ini yopadi
    prof := prof + (s.total - s.delivery - s.returned - amt); amt := s.total - s.delivery - s.returned;
  end if;
  amt := least(amt, s.total - s.delivery - s.returned);
  if s.debt > 0 then   -- avval qarz kamayadi, ortig'i qo'lga qaytariladi
    select debt into cdebt from customers where id = s.customer_id for update;
    dp := least(amt, cdebt, s.debt - (select coalesce(sum(debt_part),0) from sale_returns where sale_id = s.id));
    update customers set debt = debt - dp, due_on = case when debt = dp then null else due_on end, updated_at = now() where id = s.customer_id;
  end if;
  insert into sale_returns(id, store_id, sale_id, seller_id, shift_id, amount, debt_part, method, profit)
  values (rid, st, s.id, s.seller_id, (select id from shifts where seller_id = s.seller_id and closed_at is null), amt, dp, coalesce(p->>'method','cash'), prof);
  update sales set returned = returned + amt where id = s.id;
  return jsonb_build_object('amount', amt, 'debt_part', dp, 'paid', amt - dp);
end $$;

create function public.list_customers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return (select coalesce(jsonb_agg(x order by x.debt desc, x.sum desc), '[]') from (
    select c.id, c.name, c.phone, c.debt, c.due_on, c.due_on < private.today() as late, count(s.id) as receipts,
      coalesce(sum(s.total - s.returned),0) as sum, max(s.created_at) as last_at
    from customers c left join sales s on s.customer_id = c.id where c.store_id = st group by c.id) x);
end $$;

create function public.customer_history(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return (select coalesce(jsonb_agg(x order by x.created_at desc), '[]') from (
    (select 'savdo' as kind, id, total - returned as amount, debt, created_at from sales where customer_id = p_id and store_id = st order by created_at desc limit 50)
    union all (select 'tolov', id, amount, 0, created_at from debt_payments where customer_id = p_id and store_id = st order by created_at desc limit 50)) x);
end $$;

create function public.save_customer(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  update customers set name = trim(p->>'name'), phone = coalesce(p->>'phone',''),
    due_on = case when debt > 0 then coalesce((p->>'due_on')::date, due_on) end, updated_at = now() where id = (p->>'id')::uuid and store_id = st;
  if not found then raise exception 'Mijoz topilmadi'; end if;
end $$;

create function public.list_expenses(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return jsonb_build_object(
    'cats', (select coalesce(jsonb_agg(to_jsonb(c) - 'store_id' order by c.name), '[]') from expense_cats c where c.store_id = st),
    'rows', (select coalesce(jsonb_agg(to_jsonb(e) - 'store_id' order by e.spent_on desc), '[]') from expenses e where e.store_id = st and e.spent_on between p_from and p_to));
end $$;
create function public.save_expense_cat(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  if p->>'id' is null then
    insert into expense_cats(store_id, type, name, phone, person) values (st, p->>'type', trim(p->>'name'), coalesce(p->>'phone',''), coalesce(p->>'person',''));
  else
    update expense_cats set type = p->>'type', name = trim(p->>'name'), phone = coalesce(p->>'phone',''), person = coalesce(p->>'person','') where id = (p->>'id')::uuid and store_id = st;
  end if;
end $$;
create function public.delete_expense_cat(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); begin delete from expense_cats where id = p_id and store_id = st; end $$;
create function public.add_expense(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  if not exists (select 1 from expense_cats where id = (p->>'cat_id')::uuid and store_id = st) then raise exception 'Bo''lim topilmadi'; end if;
  insert into expenses(store_id, cat_id, amount, note, spent_on) values (st, (p->>'cat_id')::uuid, (p->>'amount')::numeric, coalesce(p->>'note',''), (p->>'spent_on')::date);
end $$;
create function public.delete_expense(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); begin delete from expenses where id = p_id and store_id = st; end $$;

create function public.list_shifts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return (select coalesce(jsonb_agg(x), '[]') from (
    select h.id, l.name as seller, h.opened_at, h.closed_at, h.opening_cash, h.counted_cash, h.note, private.shift_cash(h.id) as expected,
      (select coalesce(sum(total),0) from sales where shift_id = h.id) as sales
    from shifts h join sellers l on l.id = h.seller_id where h.store_id = st order by h.opened_at desc limit 60) x);
end $$;

create function public.report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin return private.report(private.store(true), p_from, p_to); end $$;

create function public.tg_link() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare st uuid := private.store(true); c text := encode(gen_random_bytes(12), 'hex');
begin update stores set tg_code = c where id = st; return c; end $$;

-- ───────────── SUPER ADMIN ─────────────
create function public.sa_stores() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform private.need_super();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'owner_email', s.owner_email, 'kassa_email', s.kassa_email,
    'plan', s.plan, 'status', s.status, 'ends_on', s.ends_on, 'expired', coalesce(s.ends_on < private.today(), false), 'created_at', s.created_at,
    'last_sale', (select max(created_at) from sales where store_id = s.id)) order by s.created_at desc), '[]') from stores s);
end $$;
create function public.sa_create_store(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  perform private.need_super();
  insert into stores(name, phone, owner_email, kassa_email, plan, ends_on)
  values (p->>'name', p->>'phone', p->>'owner_email', p->>'kassa_email', p->>'plan', case when p->>'plan' <> 'vip' then (p->>'ends_on')::date end) returning id into v;
  insert into store_members values ((p->>'owner_user')::uuid, v, 'owner'), ((p->>'kassa_user')::uuid, v, 'kassa');
  return v;
end $$;
create function public.sa_save_store(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.need_super();
  update stores set name = p->>'name', phone = p->>'phone', plan = p->>'plan', status = p->>'status',
    ends_on = case when p->>'plan' <> 'vip' then (p->>'ends_on')::date end where id = (p->>'id')::uuid;
end $$;
-- Do'konni o'chiradi va auth hisoblarini qaytaradi (ularni backend o'chiradi)
create function public.sa_delete_store(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u jsonb;
begin
  perform private.need_super();
  select coalesce(jsonb_agg(user_id), '[]') into u from store_members where store_id = p_id;
  delete from sale_items where store_id = p_id; delete from sale_returns where store_id = p_id; delete from debt_payments where store_id = p_id;
  delete from sales where store_id = p_id; delete from shifts where store_id = p_id; delete from stores where id = p_id;
  return u;
end $$;
-- Parol yangilash uchun: super-admin har kimni, egasi faqat o'z kassasini
create function public.member_user(p_store uuid, p_role text) returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if p_role = 'kassa' and exists (select 1 from store_members where user_id = auth.uid() and store_id = p_store and role = 'owner') then null;
  else perform private.need_super(); end if;
  return (select user_id from store_members where store_id = p_store and role = p_role limit 1);
end $$;
create function public.sa_requests() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform private.need_super();
  return (select coalesce(jsonb_agg(x), '[]') from (select * from requests order by done, id desc limit 200) x);
end $$;
create function public.sa_request_done(p_id bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare c bigint;
begin perform private.need_super(); update requests set done = true where id = p_id returning tg_chat_id into c; return c; end $$;

-- ───────────── BACKEND (faqat service_role) ─────────────
create function public.bot_link(p_code text, p_chat bigint) returns text
language sql security definer set search_path = public as
$$ update stores set tg_chat_id = p_chat, tg_code = null where tg_code = p_code returning name $$;
create function public.bot_report(p_chat bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('store', name, 'report', private.report(id, private.today(), private.today()))), '[]')
  from stores where tg_chat_id = p_chat and status = 'faol' and (ends_on is null or ends_on >= private.today()) $$;
create function public.bot_low(p_chat bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x), '[]') from (select p.name, p.stock, p.unit from products p join stores s on s.id = p.store_id
    where s.tg_chat_id = p_chat and s.status = 'faol' and (s.ends_on is null or s.ends_on >= private.today())
      and not p.deleted and p.stock <= p.warning order by p.stock limit 40) x $$;
create function public.bot_request(p jsonb) returns bigint
language sql security definer set search_path = public as $$
  insert into requests(kind, name, phone, store_name, message, tg_chat_id)
  values (p->>'kind', left(coalesce(p->>'name',''),120), left(coalesce(p->>'phone',''),30), left(coalesce(p->>'store_name',''),120), left(coalesce(p->>'message',''),2000), (p->>'chat')::bigint) returning id $$;
-- Yangi kam qolgan tovarlar: har biri bir marta xabar qilinadi, to'ldirilsa bayroq tushadi
create function public.bot_low_alerts() returns jsonb
language sql security definer set search_path = public as $$
  with back as (update products set low_notified = false where low_notified and stock > warning),
  u as (update products p set low_notified = true from stores s where s.id = p.store_id and s.tg_chat_id is not null and s.status = 'faol'
      and (s.ends_on is null or s.ends_on >= private.today()) and not p.deleted and not p.low_notified and p.stock <= p.warning
      returning s.tg_chat_id as chat, s.name as store, p.name, p.stock, p.unit)
  select coalesce(jsonb_agg(x), '[]') from (select chat, store, jsonb_agg(jsonb_build_object('name', name, 'stock', stock, 'unit', unit)) as items from u group by 1, 2) x $$;
create function public.bot_daily() returns jsonb
language sql security definer set search_path = public as $$
  with u as (update stores set last_daily = private.today() where tg_chat_id is not null and status = 'faol'
    and (ends_on is null or ends_on >= private.today()) and last_daily is distinct from private.today() returning id, name, tg_chat_id)
  select coalesce(jsonb_agg(jsonb_build_object('chat', tg_chat_id, 'store', name, 'report', private.report(id, private.today(), private.today()))), '[]') from u $$;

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
