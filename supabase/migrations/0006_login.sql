-- Login va parolni foydalanuvchi o'zi tanlaydi. Parol bazaga kelmaydi: uni faqat Supabase Auth saqlaydi.

-- Kassa logini almashganda do'kon yozuvidagi nusxasi ham almashadi
create function public.bot_kassa_login(p_user uuid, p_email text) returns void
language sql security definer set search_path = public as $$
  update stores set kassa_email = p_email where id = (select store_id from store_members where user_id = p_user and role = 'kassa') $$;
revoke all on function public.bot_kassa_login(uuid, text) from public, anon, authenticated;
grant execute on function public.bot_kassa_login(uuid, text) to service_role;

-- login: endi "bor/yo'q" emas, xodimning logini (yo'q bo'lsa null)
create or replace function public.list_sellers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st uuid := private.can('savdo');
begin
  if private.role() <> 'owner' then return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from sellers where store_id = st and not deleted); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'percentage', l.percentage, 'blocked', l.blocked, 'perms', l.perms,
      'login', (select split_part(u.email, '@', 1) from store_members m join auth.users u on u.id = m.user_id where m.seller_id = l.id),
      'today', (select coalesce(sum(total),0) from sales s where s.seller_id = l.id and s.created_at >= private.ts(private.today()))
             - (select coalesce(sum(amount),0) from sale_returns r where r.seller_id = l.id and r.created_at >= private.ts(private.today()))) order by l.name), '[]')
    from sellers l where l.store_id = st and not l.deleted);
end $$;
