// Haqiqiy Postgres (WASM) + Supabase'ning auth sxemasi o'rnini bosuvchi eng kichik qism. Faqat lokal ishlab chiqish uchun.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../supabase/migrations/', import.meta.url);
export async function makeDb(until = '9') {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; grant usage on schema auth to public;
    create table auth.users(id uuid primary key default gen_random_uuid(), email text unique, password text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  for (const f of readdirSync(dir).sort()) if (f <= until) await db.exec(readFileSync(new URL(f, dir), 'utf8'));
  return db;
}
// PostgREST kabi: rol va foydalanuvchi bilan funksiyani chaqiradi
export function rpc(db, role, uid, fn, args = {}, store = '') {
  if (!/^[a-z_]+$/.test(fn) || !Object.keys(args).every(k => /^[a-z_]+$/.test(k))) throw new Error('nom xato');
  return db.transaction(async tx => {
    await tx.query(`select set_config('request.uid', $1, true)`, [uid || '']);
    await tx.query(`select set_config('request.headers', $1, true)`, [JSON.stringify(store ? { 'x-store': store } : {})]);
    await tx.exec(`set local role ${role}`);
    const keys = Object.keys(args);
    const vals = keys.map(k => typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k] === null ? null : String(args[k]));
    const types = await tx.query(`select p.proargnames n, array(select format_type(t, null) from unnest(p.proargtypes) with ordinality as u(t, o) order by o) t
      from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and proname = $1`, [fn]);
    const ty = k => types.rows[0].t[types.rows[0].n.indexOf(k)];
    const sql = `select to_jsonb(public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}::text::${ty(k)}`).join(', ')})) r`;
    return (await tx.query(sql, vals)).rows[0].r;
  });
}
