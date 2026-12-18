import { createClient } from '@supabase/supabase-js'
import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto'
import { env, local, id, transaction, check, query, audit, now } from '../db.js'
import { z } from 'zod'
export const supa = () =>
  createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const secret = () => {
  check(env.APP_SECRET && env.APP_SECRET.length >= 32, 'Configure APP_SECRET')
  return Buffer.from(hash(env.APP_SECRET), 'hex')
}
export function seal(text: string) {
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', secret(), iv)
  return Buffer.concat([iv, c.update(text), c.final(), c.getAuthTag()]).toString('base64')
}
export function open(text: string) {
  const buf = Buffer.from(text, 'base64'),
    c = createDecipheriv('aes-256-gcm', secret(), buf.subarray(0, 12))
  c.setAuthTag(buf.subarray(-16))
  return Buffer.concat([c.update(buf.subarray(12, -16)), c.final()]).toString()
}
function digest(password: string, salt = id()) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex')
}
export const account = z.object({
  name: z.string().trim().min(1).max(100),
  username: z
    .string()
    .toLowerCase()
    .regex(/^[a-z0-9_.-]{3,50}$/),
  email: z.email().toLowerCase(),
  password: z.string().min(10).max(100),
  tokens: z.coerce.number().int().min(0).max(1e10),
})
export async function provision(body: any, actor: string, admin = false, reset = true) {
  const a = account.parse(body),
    key = id()
  let uid: string = id()
  if (!local) {
    const { data, error } = await supa().auth.admin.createUser({
      email: a.email,
      password: a.password,
      email_confirm: true,
    })
    check(!error && data.user, 'Account creation failed')
    uid = data.user.id
  }
  try {
    await transaction(async (q) => {
      await q(
        'insert into profiles(id,username,email,role,password,reset) values($1,$2,$3,$4,$5,$6)',
        [
          uid,
          a.username,
          a.email,
          admin ? 'admin' : 'seller',
          local ? digest(a.password) : null,
          reset,
        ],
      )
      if (!admin) {
        await q('insert into stores(id,name,balance,allocated) values($1,$2,$3,$3)', [
          key,
          a.name,
          a.tokens,
        ])
        await q('insert into store_members values($1,$2)', [uid, key])
        for (const t of ['token_allocations', 'token_ledger']) {
          const record = { id: id(), date: now(), amount: a.tokens, actor }
          await q('insert into ' + t + '(store_id,id,data) values($1,$2,$3::text::jsonb)', [
            key,
            record.id,
            JSON.stringify(record),
          ])
        }
      }
      await audit(q, actor, 'Created ' + a.username, admin ? undefined : key)
    })
  } catch (e) {
    if (!local) await supa().auth.admin.deleteUser(uid)
    throw e
  }
  return key
}
const userSql =
  'select p.id,p.username,p.role,p.reset,m.store_id from profiles p left join store_members m on p.id=m.profile_id left join stores s on s.id=m.store_id '
export async function login(username: string, password: string) {
  const [p] = await query('select * from profiles where username=$1', [username.toLowerCase()])
  if (local) {
    const d = digest(password, p?.password.split(':')[0])
    check(p && timingSafeEqual(Buffer.from(d), Buffer.from(p.password)), 'Invalid login', 401)
  } else {
    const { data } = await supa().auth.signInWithPassword({
      email: p?.email || 'missing@example.invalid',
      password,
    })
    check(data.user && p?.id === data.user.id, 'Invalid login', 401)
  }
  const token = randomBytes(32).toString('hex')
  await query("insert into sessions values($1,$2,now()+interval '12 hours')", [hash(token), p.id])
  return token
}
export async function session(token: string) {
  return (
    await query(
      userSql +
        "join sessions x on x.profile_id=p.id where x.id=$1 and expires>now() and (s.status='Active' or p.role='admin')",
      [hash(token)],
    )
  )[0]
}
export async function password(uid: string, value: string, reset: boolean, actor: string) {
  z.string().min(10).max(100).parse(value)
  if (!local)
    check(
      !(await supa().auth.admin.updateUserById(uid, { password: value })).error,
      'Password change failed',
    )
  await transaction(async (q) => {
    await q('update profiles set password=$2, reset=$3 where id=$1', [
      uid,
      local ? digest(value) : null,
      reset,
    ])
    await q('delete from sessions where profile_id=$1', [uid])
    await audit(q, actor, 'Password changed for ' + uid)
  })
}
