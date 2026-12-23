-- Kirim va ta'minotchi qarzi, sanoq, bir nechta do'kon, tarif chegaralari, bot eslatmalari, fiskal navbat.

-- ───────────── KIRIM VA TA'MINOTCHILAR ─────────────
create function private.do_purchase(st uuid, p jsonb) returns int
language plpgsql set search_path = public as $$
declare pid uuid := (p->>'id')::uuid; its jsonb := p->'items'; sup uuid := (p->>'supplier_id')::uuid; n int; tot numeric; paid numeric := coalesce((p->>'paid')::numeric, 0);
begin
  perform pg_advisory_xact_lock(hashtextextended(pid::text, 0));
  if exists (select 1 from purchases where id = pid and store_id = st) then return 0; end if;
  if sup is not null and not exists (select 1 from suppliers where id = sup and store_id = st and not deleted) then raise exception 'Ta''minotchi topilmadi'; end if;
  perform 1 from products where store_id = st and id in (select (x->>'product_id')::uuid from jsonb_array_elements(its) x) order by id for update;
  select count(distinct pr.id), sum(round(i.qty * i.cost)) into n, tot from jsonb_to_recordset(its) as i(product_id uuid, qty numeric, cost numeric)
    join products pr on pr.id = i.product_id and pr.store_id = st and not pr.deleted where i.qty > 0 and i.cost >= 0;
  if n = 0 or n <> jsonb_array_length(its) then raise exception 'Kirim ro''yxati noto''g''ri'; end if;
  if paid < 0 or paid > tot then raise exception 'To''langan pul kirim summasidan oshmasin'; end if;
  insert into purchases(id, store_id, supplier_id, from_store, total, due_on, note)
  values (pid, st, sup, (p->>'from_store')::uuid, tot, case when sup is not null and paid < tot then (p->>'due_on')::date end, left(coalesce(p->>'note',''), 200));
  insert into stock_moves(store_id, product_id, kind, before, after, note)
  select st, pr.id, 'kirim', pr.stock, pr.stock + i.qty, left(concat_ws(', ', (select name from suppliers where id = sup), nullif(p->>'note','')), 200)
  from jsonb_to_recordset(its) as i(product_id uuid, qty numeric) join products pr on pr.id = i.product_id;
  -- Tan narx eski qoldiq bilan o'rtacha hisoblanadi, 0 yozilsa eski narx qoladi
  insert into purchase_items(purchase_id, store_id, product_id, qty, cost, cost_before, cost_after)
  select pid, st, pr.id, i.qty, i.cost, pr.cost, case when i.cost = 0 then pr.cost when pr.stock <= 0 or pr.cost = 0 then i.cost else round((pr.stock * pr.cost + i.qty * i.cost) / (pr.stock + i.qty)) end
  from jsonb_to_recordset(its) as i(product_id uuid, qty numeric, cost numeric) join products pr on pr.id = i.product_id;
  update products pr set stock = pr.stock + i.qty, cost = i.cost_after, low_notified = low_notified and pr.stock + i.qty <= warning, updated_at = now()
  from purchase_items i where i.purchase_id = pid and pr.id = i.product_id;
  if sup is not null and paid > 0 then
    perform private.lock_shift(st, (p->>'shift_id')::uuid);
    insert into supplier_payments(id, store_id, supplier_id, purchase_id, shift_id, amount, method) values (gen_random_uuid(), st, sup, pid, (p->>'shift_id')::uuid, paid, coalesce(p->>'method','cash'));
  end if;
  return n;
end $$;
create function public.save_purchase(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
begin return private.do_purchase(private.store(true), p - 'from_store'); end $$;
-- Sahifasi yangilanmagan brauzerlar uchun eski nom
create or replace function public.receive_stock(p_items jsonb, p_note text default '') returns int
language plpgsql security definer set search_path = public as $$
begin return private.do_purchase(private.store(true), jsonb_build_object('id', gen_random_uuid(), 'items', p_items, 'note', p_note)); end $$;

create function public.cancel_purchase(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); v purchases;
begin
  select * into v from purchases where id = p_id and store_id = st for update;
  if not found then raise exception 'Kirim topilmadi'; end if;
  if v.canceled then return; end if;
  if v.from_store is not null then raise exception 'Bu boshqa do''kondan ko''chirilgan. Uni teskari ko''chirish bilan qaytaring.'; end if;
  if exists (select 1 from supplier_payments x join shifts h on h.id = x.shift_id where x.purchase_id = p_id and h.closed_at is not null) then
    raise exception 'Bu kirimga yopilgan smenadan pul to''langan. Bekor qilib bo''lmaydi.'; end if;
  perform 1 from products where id in (select product_id from purchase_items where purchase_id = p_id) order by id for update;
  insert into stock_moves(store_id, product_id, kind, before, after, note)
  select st, pr.id, 'bekor', pr.stock, pr.stock - i.qty, 'Kirim bekor qilindi' from purchase_items i join products pr on pr.id = i.product_id where i.purchase_id = p_id;
  -- Tan narx keyin o'zgargan bo'lsa unga tegilmaydi
  update products pr set stock = pr.stock - i.qty, cost = case when pr.cost = i.cost_after then i.cost_before else pr.cost end, updated_at = now()
  from purchase_items i where i.purchase_id = p_id and pr.id = i.product_id;
  delete from supplier_payments where purchase_id = p_id;
  update purchases set canceled = true where id = p_id;
end $$;
create function public.save_supplier(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); sid uuid := (p->>'id')::uuid;
begin
  if sid is null then insert into suppliers(store_id, name, phone, opening) values (st, trim(p->>'name'), coalesce(p->>'phone',''), coalesce((p->>'opening')::numeric,0)) returning id into sid;
  else
    update suppliers set name = trim(p->>'name'), phone = coalesce(p->>'phone',''), opening = coalesce((p->>'opening')::numeric, opening), deleted = coalesce((p->>'deleted')::boolean, false) where id = sid and store_id = st;
    if not found then raise exception 'Ta''minotchi topilmadi'; end if;
  end if;
  return sid;
end $$;
create function private.supplier_debt(p_id uuid) returns numeric language sql stable set search_path = public as $$
  select opening + (select coalesce(sum(total),0) from purchases where supplier_id = p_id and not canceled) - (select coalesce(sum(amount),0) from supplier_payments where supplier_id = p_id) from suppliers where id = p_id $$;
create function public.pay_supplier(p jsonb) returns numeric
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); sid uuid := (p->>'supplier_id')::uuid;
begin
  perform 1 from suppliers where id = sid and store_id = st for update;
  if not found then raise exception 'Ta''minotchi topilmadi'; end if;
  if exists (select 1 from supplier_payments where id = (p->>'id')::uuid) then return private.supplier_debt(sid); end if;
  if (p->>'amount')::numeric > private.supplier_debt(sid) then raise exception 'To''lov qarzdan oshmasin'; end if;
  perform private.lock_shift(st, (p->>'shift_id')::uuid);
  insert into supplier_payments(id, store_id, supplier_id, shift_id, amount, method) values ((p->>'id')::uuid, st, sid, (p->>'shift_id')::uuid, (p->>'amount')::numeric, coalesce(p->>'method','cash'));
  return private.supplier_debt(sid);
end $$;
create function public.list_suppliers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return jsonb_build_object('shifts', private.open_shifts(st),
    'suppliers', (select coalesce(jsonb_agg(x order by x.debt desc, x.name), '[]') from (select s.id, s.name, s.phone, s.opening, private.supplier_debt(s.id) as debt,
        (select min(due_on) from purchases where supplier_id = s.id and not canceled) as due_on from suppliers s where s.store_id = st and not s.deleted) x),
    'purchases', (select coalesce(jsonb_agg(x), '[]') from (select u.id, u.total, u.due_on, u.note, u.canceled, u.created_at, u.from_store is not null as moved, s.name as supplier,
        (select coalesce(sum(amount),0) from supplier_payments where purchase_id = u.id) as paid,
        (select jsonb_agg(jsonb_build_object('name', pr.name, 'unit', pr.unit, 'qty', i.qty, 'cost', i.cost) order by i.id) from purchase_items i join products pr on pr.id = i.product_id where i.purchase_id = u.id) as items
      from purchases u left join suppliers s on s.id = u.supplier_id where u.store_id = st order by u.created_at desc limit 60) x));
end $$;

-- ───────────── SANOQ ─────────────
-- seen: sanash boshlanganda ekrandagi qoldiq. Sanash paytida o'tgan savdolar yo'qolmasligi uchun faqat farq qo'shiladi.
create function public.stocktake(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); n int; r jsonb;
begin
  perform 1 from products where store_id = st and id in (select (x->>'product_id')::uuid from jsonb_array_elements(p->'items') x) order by id for update;
  select count(distinct pr.id), jsonb_build_object('count', count(*), 'shortage', coalesce(sum(round((i.seen - i.counted) * pr.cost)) filter (where i.counted < i.seen), 0),
    'surplus', coalesce(sum(round((i.counted - i.seen) * pr.cost)) filter (where i.counted > i.seen), 0)) into n, r
  from jsonb_to_recordset(p->'items') as i(product_id uuid, counted numeric, seen numeric) join products pr on pr.id = i.product_id and pr.store_id = st and not pr.deleted where i.counted >= 0 and i.seen is not null;
  if n = 0 or n <> jsonb_array_length(p->'items') then raise exception 'Sanoq ro''yxati noto''g''ri'; end if;
  insert into stock_moves(store_id, product_id, kind, before, after, note)
  select st, pr.id, 'sanoq', pr.stock, pr.stock + i.counted - i.seen, left(coalesce(p->>'note',''), 200)
  from jsonb_to_recordset(p->'items') as i(product_id uuid, counted numeric, seen numeric) join products pr on pr.id = i.product_id;
  update products pr set stock = pr.stock + i.counted - i.seen, low_notified = low_notified and pr.stock + i.counted - i.seen <= warning, updated_at = now()
  from jsonb_to_recordset(p->'items') as i(product_id uuid, counted numeric, seen numeric) where pr.id = i.product_id and i.counted <> i.seen;
  return r;
end $$;

-- ───────────── XARAJATNI TAHRIRLASH ─────────────
create function public.edit_expense(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); e expenses;
begin
  select * into e from expenses where id = (p->>'id')::uuid and store_id = st for update;
  if not found then raise exception 'Xarajat topilmadi'; end if;
  if (p->>'spent_on')::date > private.today() then raise exception 'Xarajat sanasi kelajakda bo''lmasin'; end if;
  if not exists (select 1 from expense_cats where id = (p->>'cat_id')::uuid and store_id = st) then raise exception 'Bo''lim topilmadi'; end if;
  if e.shift_id is not null and e.amount <> (p->>'amount')::numeric and exists (select 1 from shifts where id = e.shift_id and closed_at is not null) then
    raise exception 'Pul yopilgan smenadan olingan, summasini o''zgartirib bo''lmaydi'; end if;
  update expenses set cat_id = (p->>'cat_id')::uuid, amount = (p->>'amount')::numeric, note = coalesce(p->>'note',''), spent_on = (p->>'spent_on')::date where id = e.id;
end $$;

-- ───────────── MAHSULOT: SOLIQ MAYDONLARI ─────────────
create or replace function public.list_products() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'cost', p.cost, 'price', p.price,
      'stock', p.stock, 'unit', p.unit, 'warning', p.warning, 'mxik', p.mxik, 'pack_code', p.pack_code, 'vat', p.vat, 'created_at', p.created_at, 'last_sold', l.at) order by p.name), '[]')
    from products p left join (select i.product_id, max(s.created_at) at from sale_items i join sales s on s.id = i.sale_id
      where s.store_id = st group by 1) l on l.product_id = p.id
    where p.store_id = st and not p.deleted);
end $$;
create function public.save_tax_codes(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); n int;
begin
  if exists (select 1 from jsonb_to_recordset(p) as r(mxik text) where coalesce(mxik,'') !~ '^(\d{17})?$') then raise exception 'MXIK kodi 17 ta raqam bo''lishi kerak'; end if;
  update products pr set mxik = coalesce(r.mxik, pr.mxik), pack_code = coalesce(r.pack_code, pr.pack_code), vat = r.vat
  from jsonb_to_recordset(p) as r(code text, mxik text, pack_code text, vat numeric) where pr.store_id = st and pr.code = r.code and not pr.deleted;
  get diagnostics n = row_count; return n;
end $$;

-- ───────────── BIR NECHTA DO'KON ─────────────
create function public.report_all(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'revenue', x.r->'revenue', 'profit', x.r->'profit', 'net', x.r->'net', 'receipts', x.r->'receipts',
      'debt', (select coalesce(sum(left_amount),0) from debts where store_id = x.id and left_amount > 0 and not cod)) order by (x.r->>'revenue')::numeric desc), '[]')
    from (select s.id, s.name, private.report(s.id, p_from, p_to) r from store_members m join stores s on s.id = m.store_id where m.user_id = auth.uid() and m.role = 'owner') x);
end $$;
create function public.transfer_stock(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true); dst uuid := (p->>'to')::uuid; its jsonb := p->'items'; n int; dn text; sn text; mapped jsonb;
begin
  select s.name into dn from store_members m join stores s on s.id = m.store_id where m.user_id = auth.uid() and m.role = 'owner' and s.id = dst and s.id <> st
    and s.status = 'faol' and (s.ends_on is null or s.ends_on >= private.today());
  if not found then raise exception 'Qabul qiluvchi do''kon topilmadi yoki faol emas'; end if;
  select name into sn from stores where id = st;
  perform pg_advisory_xact_lock(hashtextextended(p->>'id', 1));
  if exists (select 1 from purchases where id = (p->>'id')::uuid and store_id = dst) then return 0; end if;
  -- Ikki do'kon mahsulotlari bitta tartibda qulflanadi: qarama-qarshi ko'chirishlar deadlock bermaydi
  perform 1 from products where not deleted and store_id in (st, dst) and code in (select pr.code from jsonb_to_recordset(its) as i(product_id uuid) join products pr on pr.id = i.product_id and pr.store_id = st) order by id for update;
  select count(distinct pr.id) into n from jsonb_to_recordset(its) as i(product_id uuid, qty numeric) join products pr on pr.id = i.product_id and pr.store_id = st and not pr.deleted where i.qty > 0 and i.qty <= pr.stock;
  if n = 0 or n <> jsonb_array_length(its) then raise exception 'Miqdor ombordagi qoldiqdan oshmasin'; end if;
  insert into products(store_id, code, name, cost, price, stock, unit, warning, mxik, pack_code, vat)
  select dst, pr.code, pr.name, pr.cost, pr.price, 0, pr.unit, pr.warning, pr.mxik, pr.pack_code, pr.vat from jsonb_to_recordset(its) as i(product_id uuid) join products pr on pr.id = i.product_id
  where not exists (select 1 from products x where x.store_id = dst and x.code = pr.code and not x.deleted);
  select jsonb_agg(jsonb_build_object('product_id', t.id, 'qty', i.qty, 'cost', pr.cost)) into mapped
  from jsonb_to_recordset(its) as i(product_id uuid, qty numeric) join products pr on pr.id = i.product_id join products t on t.store_id = dst and t.code = pr.code and not t.deleted;
  perform private.do_purchase(dst, jsonb_build_object('id', p->>'id', 'items', mapped, 'from_store', st, 'note', sn || ' do''konidan'));
  insert into stock_moves(store_id, product_id, kind, before, after, note)
  select st, pr.id, 'kochirish', pr.stock, pr.stock - i.qty, dn || ' do''koniga' from jsonb_to_recordset(its) as i(product_id uuid, qty numeric) join products pr on pr.id = i.product_id;
  update products pr set stock = pr.stock - i.qty, updated_at = now() from jsonb_to_recordset(its) as i(product_id uuid, qty numeric) where pr.id = i.product_id;
  return n;
end $$;

create or replace function public.save_seller(p jsonb) returns uuid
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
    if (select count(*) from sellers where store_id = st and not deleted) >= private.tier_limit(st, 'sellers') then raise exception 'Tarifdagi sotuvchilar soni tugadi. Kengroq tarifga o''ting.'; end if;
    insert into sellers(store_id, name, pin_hash, percentage) values (st, trim(p->>'name'), crypt(pin, gen_salt('bf', 6)), coalesce((p->>'percentage')::numeric,0)) returning id into sid;
  else
    update sellers set name = trim(p->>'name'), percentage = coalesce((p->>'percentage')::numeric,0), blocked = coalesce((p->>'blocked')::boolean, blocked),
      pin_hash = case when pin <> '' then crypt(pin, gen_salt('bf', 6)) else pin_hash end where id = sid and store_id = st and not deleted;
    if not found then raise exception 'Sotuvchi topilmadi'; end if;
  end if;
  return sid;
end $$;

-- ───────────── SUPER ADMIN ─────────────
create or replace function public.sa_stores() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform private.need_super();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'owner_email', s.owner_email, 'kassa_email', s.kassa_email,
    'plan', s.plan, 'tier', s.tier, 'status', s.status, 'ends_on', s.ends_on, 'expired', coalesce(s.ends_on < private.today(), false), 'created_at', s.created_at,
    'last_sale', (select max(created_at) from sales where store_id = s.id)) order by s.created_at desc), '[]') from stores s);
end $$;
-- Shu email bilan ochilgan egasi bo'lsa, yangi do'kon uning hisobiga qo'shiladi
create function public.sa_owner(p_email text) returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  perform private.need_super();
  return (select m.user_id from stores s join store_members m on m.store_id = s.id and m.role = 'owner' where s.owner_email = lower(p_email) limit 1);
end $$;
create or replace function public.sa_create_store(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  perform private.need_super();
  insert into stores(name, phone, owner_email, kassa_email, plan, tier, ends_on)
  values (p->>'name', p->>'phone', p->>'owner_email', p->>'kassa_email', p->>'plan', coalesce(p->>'tier','pro'), case when p->>'plan' <> 'vip' then (p->>'ends_on')::date end) returning id into v;
  if (select count(*) from store_members where user_id = (p->>'owner_user')::uuid) >= private.tier_limit(v, 'stores') then raise exception 'Bu tarifda boshqa do''kon qo''shib bo''lmaydi'; end if;
  insert into store_members(user_id, store_id, role) values ((p->>'owner_user')::uuid, v, 'owner'), ((p->>'kassa_user')::uuid, v, 'kassa');
  return v;
end $$;
create or replace function public.sa_save_store(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.need_super();
  update stores set name = p->>'name', phone = p->>'phone', plan = p->>'plan', tier = coalesce(p->>'tier', tier), status = p->>'status',
    ends_on = case when p->>'plan' <> 'vip' then (p->>'ends_on')::date end where id = (p->>'id')::uuid;
end $$;
-- Boshqa do'koni ham bor egasining hisobi o'chirilmaydi
create or replace function public.sa_delete_store(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u jsonb;
begin
  perform private.need_super();
  select coalesce(jsonb_agg(user_id), '[]') into u from store_members m where store_id = p_id and not exists (select 1 from store_members x where x.user_id = m.user_id and x.store_id <> p_id);
  delete from supplier_payments where store_id = p_id; delete from purchases where store_id = p_id; delete from deliveries where store_id = p_id;
  delete from sale_items where store_id = p_id; delete from sale_returns where store_id = p_id; delete from debt_payments where store_id = p_id;
  delete from sales where store_id = p_id; delete from shifts where store_id = p_id; delete from stores where id = p_id;
  return u;
end $$;

-- ───────────── FISKAL CHEK ─────────────
-- Operatorga boradigan ma'lumot. Summalar so'mda; chegirma qatorlarga ulushi bo'yicha bo'linadi va yig'indisi aniq chiqadi.
create function private.fiscal_payload(p_id uuid) returns jsonb
language plpgsql stable set search_path = public as $$
declare f fiscal_receipts; s sales; r sale_returns; c jsonb; v_items jsonb; v_fee numeric; v_total numeric;
begin
  select * into f from fiscal_receipts where id = p_id; select * into s from sales where id = f.sale_id; c := private.cfg(f.store_id);
  if f.kind = 'qaytarish' then select * into r from sale_returns where id = f.id; end if;
  with l as (select i.id, i.name, i.code, i.unit, pr.mxik, pr.pack_code, i.price, q.qty, round(i.price * q.qty) as sum,
      case when (c->>'vat_payer')::boolean then coalesce(pr.vat, 12) else 0 end as rate
    from sale_items i join products pr on pr.id = i.product_id
    join lateral (select case when f.kind = 'savdo' then i.qty else (select (x->>'qty')::numeric from jsonb_array_elements(r.items) x where (x->>'item_id')::bigint = i.id) end as qty) q on q.qty > 0
    where i.sale_id = s.id),
  b as (select coalesce(sum(sum),0) as base from l),
  z as (select b.base, case when f.kind = 'savdo' then s.delivery else greatest(0, r.amount - b.base) end as fee, case when f.kind = 'savdo' then s.total else r.amount end as total from b),
  d as (select l.*, z.base, sum(l.sum) over (order by l.id) as cum, z.base + z.fee - z.total as dsc from l, z),
  e as (select d.*, case when base > 0 then round(dsc * cum / base) - round(dsc * (cum - sum) / base) else 0 end as cut from d)
  select z.fee, z.total, (select jsonb_agg(jsonb_build_object('name', name, 'barcode', code, 'mxik', mxik, 'pack_code', pack_code, 'unit', unit, 'qty', qty, 'price', price, 'sum', sum, 'discount', cut,
      'vat_rate', rate, 'vat', round((sum - cut) * rate / (100 + rate), 2)) order by id) from e) into v_fee, v_total, v_items from z;
  if v_fee > 0 then v_items := v_items || jsonb_build_object('name', 'Yetkazib berish', 'barcode', '', 'mxik', c->>'delivery_mxik', 'pack_code', '', 'unit', 'xizmat', 'qty', 1, 'price', v_fee, 'sum', v_fee, 'discount', 0,
    'vat_rate', case when (c->>'vat_payer')::boolean then 12 else 0 end, 'vat', case when (c->>'vat_payer')::boolean then round(v_fee * 12 / 112, 2) else 0 end); end if;
  return jsonb_build_object('id', f.id, 'mode', f.mode, 'kind', f.kind, 'time', case when f.kind = 'savdo' then s.created_at else r.created_at end,
    'tin', c->>'tin', 'legal_name', c->>'legal_name', 'address', c->>'address', 'cashier', (select name from sellers where id = s.seller_id), 'items', v_items, 'total', v_total,
    'cash', case when f.kind = 'savdo' then s.cash when r.method = 'cash' then r.amount - r.debt_part else 0 end,
    'card', case when f.kind = 'savdo' then s.card + s.visa when r.method <> 'cash' then r.amount - r.debt_part else 0 end,
    'credit', case when f.kind = 'savdo' then s.debt else r.debt_part end,
    'origin', case when f.kind = 'qaytarish' then (select result from fiscal_receipts where id = s.id) end);
end $$;
-- Navbatdan olish: qator 'yuborilmoqda' deb belgilanadi, shuning uchun kassa va rejali vazifa bitta chekni ikki marta yubormaydi.
-- Javobi kelmagan chek o'zi qayta ketmaydi: operatorda yozilgan bo'lishi mumkin, egasi tekshirib qayta yuboradi.
create function public.bot_fiscal_next(p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  with t as (select f.id from fiscal_receipts f where f.status in ('kutmoqda','xato') and (case when p_id is null then f.attempts < 8 else f.id = p_id end)
      and (f.kind = 'savdo' or exists (select 1 from fiscal_receipts o where o.id = f.sale_id and o.status = 'tayyor'))
      order by f.created_at limit 20 for update skip locked),
  u as (update fiscal_receipts f set status = 'yuborilmoqda', attempts = attempts + 1, claimed_at = now() from t where f.id = t.id returning f.id)
  select array_agg(id) into ids from u;
  return (select coalesce(jsonb_agg(private.fiscal_payload(x)), '[]') from unnest(ids) x);
end $$;
create function public.bot_fiscal_done(p_id uuid, p_result jsonb, p_error text) returns void
language sql security definer set search_path = public as $$
  update fiscal_receipts set status = case when p_result is null then 'xato' else 'tayyor' end, result = p_result, error = left(coalesce(p_error,''), 300) where id = p_id and status = 'yuborilmoqda' $$;
-- Kassa va egasi: shu do'kon chekining holati (backend ham shu orqali huquqni tekshiradi)
create function public.fiscal_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(false);
begin return (select jsonb_build_object('status', status, 'mode', mode, 'error', error, 'result', result) from fiscal_receipts where id = p_id and store_id = st); end $$;
create function public.fiscal_retry(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  update fiscal_receipts set status = 'kutmoqda', attempts = 0, error = '' where id = p_id and store_id = st and (status = 'xato' or (status = 'yuborilmoqda' and claimed_at < now() - interval '5 minutes'));
  if not found then raise exception 'Bu chek hozir yuborilmoqda yoki tayyor'; end if;
end $$;
create function public.list_fiscal() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.store(true);
begin
  return jsonb_build_object('settings', private.cfg(st), 'no_mxik', (select count(*) from products where store_id = st and not deleted and mxik = ''), 'products', (select count(*) from products where store_id = st and not deleted),
    'counts', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from fiscal_receipts where store_id = st group by 1) x),
    'rows', (select coalesce(jsonb_agg(x), '[]') from (select f.id, f.kind, f.mode, f.status, f.error, f.result, f.created_at, f.claimed_at < now() - interval '5 minutes' as stale, coalesce(r.amount, s.total) as total
      from fiscal_receipts f join sales s on s.id = f.sale_id left join sale_returns r on r.id = f.id where f.store_id = st order by (f.status = 'tayyor'), f.created_at desc limit 50) x));
end $$;

-- ───────────── BOT ─────────────
-- Kuniga bir marta: bugun qaytarilishi kerak va muddati o'tgan qarzlar
create function public.bot_debts() returns jsonb
language sql security definer set search_path = public as $$
  with u as (update stores s set last_debts = private.today() where tg_chat_id is not null and status = 'faol' and (ends_on is null or ends_on >= private.today()) and last_debts is distinct from private.today()
    and exists (select 1 from debts d where d.store_id = s.id and d.left_amount > 0 and not d.cod and d.due_on <= private.today()) returning id, name, tg_chat_id),
  g as (select d.store_id, c.name, c.phone, sum(d.left_amount) as amount, min(d.due_on) as due_on from debts d join customers c on c.id = d.customer_id join u on u.id = d.store_id
    where d.left_amount > 0 and not d.cod and d.due_on <= private.today() group by d.store_id, c.id)
  select coalesce(jsonb_agg(jsonb_build_object('chat', tg_chat_id, 'store', name, 'today', private.today(), 'items', (select jsonb_agg(to_jsonb(g) - 'store_id' order by g.due_on, g.amount desc) from g where g.store_id = u.id))), '[]') from u $$;
create function public.bot_expiring() returns jsonb
language sql security definer set search_path = public as $$
  with u as (update stores set last_expiry = private.today() where status = 'faol' and ends_on - private.today() in (7, 3, 1) and last_expiry is distinct from private.today() returning name, phone, tg_chat_id, ends_on)
  select coalesce(jsonb_agg(jsonb_build_object('chat', tg_chat_id, 'store', name, 'phone', phone, 'ends_on', ends_on, 'days', ends_on - private.today())), '[]') from u $$;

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
