-- Hisob-kitobdagi mantiqiy xatolar tuzatildi. Funksiya imzolari o'zgarmaydi, shuning uchun huquqlar saqlanadi.

alter table public.expense_cats add column deleted boolean not null default false;
-- Kassadagi naqd puldan olingan xarajat smenaga bog'lanadi
alter table public.expenses add column shift_id uuid references public.shifts(id) on delete set null;
create index expenses_shift on public.expenses(shift_id);

-- Smena kassasi: undan olingan xarajatlar ayriladi
create or replace function private.shift_cash(p_shift uuid) returns numeric
language sql stable set search_path = public as $$
  select h.opening_cash
    + (select coalesce(sum(cash),0) from sales where shift_id = h.id)
    + (select coalesce(sum(amount),0) from debt_payments where shift_id = h.id and method = 'cash')
    - (select coalesce(sum(amount - debt_part),0) from sale_returns where shift_id = h.id and method = 'cash')
    - (select coalesce(sum(amount),0) from expenses where shift_id = h.id)
  from shifts h where h.id = p_shift
$$;

-- Xarajatlar: takroriy yuborish ikkilanmaydi, kelajak sanasi rad etiladi, o'chirilgan bo'lim tarixi saqlanadi
create or replace function public.list_expenses(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return jsonb_build_object(
    'cats', (select coalesce(jsonb_agg(to_jsonb(c) - 'store_id' order by c.name), '[]') from expense_cats c where c.store_id = st
      and (not c.deleted or exists (select 1 from expenses e where e.cat_id = c.id and e.spent_on between p_from and p_to))),
    'shifts', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'seller', l.name) order by h.opened_at desc), '[]')
      from shifts h join sellers l on l.id = h.seller_id where h.store_id = st and h.closed_at is null),
    'rows', (select coalesce(jsonb_agg(to_jsonb(e) - 'store_id' order by e.spent_on desc, e.id), '[]') from expenses e where e.store_id = st and e.spent_on between p_from and p_to));
end $$;
create or replace function public.delete_expense_cat(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); begin update expense_cats set deleted = true where id = p_id and store_id = st; end $$;
create or replace function public.add_expense(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); sh uuid := (p->>'shift_id')::uuid;
begin
  if not exists (select 1 from expense_cats where id = (p->>'cat_id')::uuid and store_id = st and not deleted) then raise exception 'Bo''lim topilmadi'; end if;
  if (p->>'spent_on')::date > private.today() then raise exception 'Xarajat sanasi kelajakda bo''lmasin'; end if;
  if sh is not null then   -- qulf: hisob shu paytda yopilayotgan smenaga tushib qolmasin
    perform 1 from shifts where id = sh and store_id = st and closed_at is null for update;
    if not found then raise exception 'Bu smena yopilgan. Sahifani yangilang.'; end if;
  end if;
  insert into expenses(id, store_id, cat_id, amount, note, spent_on, shift_id) values (coalesce((p->>'id')::uuid, gen_random_uuid()), st, (p->>'cat_id')::uuid, (p->>'amount')::numeric, coalesce(p->>'note',''), (p->>'spent_on')::date, sh)
  on conflict (id) do nothing;
end $$;

-- Kirim: tan narx eski qoldiq bilan o'rtacha hisoblanadi, 0 yozilsa eski narx qoladi
create or replace function public.receive_stock(p_items jsonb, p_note text default '') returns int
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
  update products pr set stock = pr.stock + i.qty, cost = case when i.cost = 0 then pr.cost when pr.stock <= 0 or pr.cost = 0 then i.cost
      else round((pr.stock * pr.cost + i.qty * i.cost) / (pr.stock + i.qty)) end, low_notified = low_notified and pr.stock + i.qty <= warning, updated_at = now()
  from jsonb_to_recordset(p_items) as i(product_id uuid, qty numeric, cost numeric) where pr.id = i.product_id;
  return n;
end $$;

-- Excel: faylda bo'lmagan ustun eski qiymatni o'zgartirmaydi
create or replace function public.import_products(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); a int; u int;
begin
  if jsonb_array_length(p) > 20000 then raise exception 'Bir martada 20 000 tagacha mahsulot'; end if;
  if exists (select 1 from jsonb_to_recordset(p) as r(code text) group by code having count(*) > 1) then raise exception 'Faylda takror kodlar bor'; end if;
  perform 1 from products where store_id = st and not deleted order by id for update;
  insert into stock_moves(store_id, product_id, kind, before, after)
  select st, pr.id, 'import', pr.stock, r.stock from jsonb_to_recordset(p) as r(code text, stock numeric)
  join products pr on pr.store_id = st and pr.code = r.code and not pr.deleted;
  update products pr set name = r.name, cost = coalesce(r.cost, pr.cost), price = r.price, stock = r.stock, unit = coalesce(r.unit, pr.unit), warning = coalesce(r.warning, pr.warning), updated_at = now()
  from jsonb_to_recordset(p) as r(code text, name text, cost numeric, price numeric, stock numeric, unit text, warning numeric)
  where pr.store_id = st and pr.code = r.code and not pr.deleted;
  get diagnostics u = row_count;
  with ins as (
    insert into products(store_id, code, name, cost, price, stock, unit, warning)
    select st, r.code, r.name, coalesce(r.cost, 0), r.price, r.stock, coalesce(r.unit, 'dona'), coalesce(r.warning, 5)
    from jsonb_to_recordset(p) as r(code text, name text, cost numeric, price numeric, stock numeric, unit text, warning numeric)
    where not exists (select 1 from products x where x.store_id = st and x.code = r.code and not x.deleted) returning id, stock),
  mv as (insert into stock_moves(store_id, product_id, kind, before, after) select st, id, 'import', 0, stock from ins)
  select count(*) into a from ins;
  return jsonb_build_object('added', a, 'updated', u);
end $$;

-- Savdo: yangi nasiya eski qarz muddatini uzaytirmaydi; mijozning telefoni bo'sh bo'lsa to'ldiriladi
create or replace function public.create_sale(p jsonb) returns jsonb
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
      elsif coalesce(p->'customer'->>'phone','') <> '' then
        update customers set phone = p->'customer'->>'phone', updated_at = now() where id = cust and phone = '';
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
    update customers set debt = debt + owed, due_on = least(case when debt > 0 then due_on end, (at at time zone 'Asia/Tashkent')::date + days), updated_at = now() where id = cust;
  end if;
  return jsonb_build_object('id', sid, 'total', tot);
end $$;

-- Vozvrat: sotuvchining smenasi yopiq bo'lsa ham naqd pul ochiq kassadan ayriladi; takroriy so'rov avvalgi javobni oladi
-- shortcut: bir nechta kassa ochiq bo'lsa oxirgi ochilgani olinadi, kerak bo'lsa oynada kassani tanlash qo'shiladi
create or replace function public.return_items(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); rid uuid := (p->>'id')::uuid; s sales; k numeric; amt numeric; prof numeric; dp numeric := 0; n int; left_qty numeric; cdebt numeric;
begin
  select * into s from sales where id = (p->>'sale_id')::uuid and store_id = st for update;
  if not found then raise exception 'Chek topilmadi'; end if;
  if exists (select 1 from sale_returns where id = rid) then
    return (select jsonb_build_object('amount', amount, 'debt_part', debt_part, 'paid', amount - debt_part, 'duplicate', true) from sale_returns where id = rid and sale_id = s.id);
  end if;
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
    prof := s.profit - (select coalesce(sum(profit),0) from sale_returns where sale_id = s.id); amt := s.total - s.delivery - s.returned;
  end if;
  amt := least(amt, s.total - s.delivery - s.returned);
  if s.debt > 0 then   -- avval qarz kamayadi, ortig'i qo'lga qaytariladi
    select debt into cdebt from customers where id = s.customer_id for update;
    dp := least(amt, cdebt, s.debt - (select coalesce(sum(debt_part),0) from sale_returns where sale_id = s.id));
    update customers set debt = debt - dp, due_on = case when debt = dp then null else due_on end, updated_at = now() where id = s.customer_id;
  end if;
  insert into sale_returns(id, store_id, sale_id, seller_id, shift_id, amount, debt_part, method, profit)
  values (rid, st, s.id, s.seller_id, (select id from shifts where store_id = st and closed_at is null order by seller_id = s.seller_id desc, opened_at desc limit 1), amt, dp, coalesce(p->>'method','cash'), prof);
  update sales set returned = returned + amt where id = s.id;
  return jsonb_build_object('amount', amt, 'debt_part', dp, 'paid', amt - dp);
end $$;
