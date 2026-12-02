import type { MomentUser } from '../docs/types/moments'
import { HttpError, momentsDatabase } from './http'
import type { Database, Env } from './types'

export const sessionCookie = '__Host-scatter_session'
export const oauthCookie = '__Host-scatter_oauth'
export const sessionLifetime = 7 * 24 * 60 * 60
export const oauthLifetime = 10 * 60

export function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function hashToken(token: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function codeChallenge(verifier: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function cookie(name: string, token: string, maxAge: number) {
  return `${name}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`
}

export function readCookie(request: Request, name: string) {
  const values = (request.headers.get('Cookie') || '').split(';')
    .map(value => value.trim()).filter(value => value.startsWith(`${name}=`))
  if (values.length !== 1) return null
  const token = values[0].slice(name.length + 1)
  return /^[a-f0-9]{64}$/.test(token) ? token : null
}

export function requireGithubConfig(env: Env) {
  if (!env.GITHUB_CLIENT_ID?.trim() || !env.GITHUB_CLIENT_SECRET?.trim()
    || !/^[1-9]\d*$/.test(env.GITHUB_OWNER_ID || '')) {
    throw new HttpError(503, 'GitHub 登录尚未配置。')
  }
}

export async function getUser(request: Request, db: Database, env: Env): Promise<MomentUser | null> {
  const token = readCookie(request, sessionCookie)
  if (!token) return null
  const session = await db.prepare(
    'SELECT github_id, login FROM sessions WHERE token_hash = ? AND expires_at > unixepoch()',
  ).bind(await hashToken(token)).first<{ github_id: string; login: string }>()
  if (!session) return null
  return { id: session.github_id, login: session.login, isOwner: session.github_id === env.GITHUB_OWNER_ID }
}

export async function requireOwner(request: Request, env: Env) {
  const db = momentsDatabase(request, env)
  const user = await getUser(request, db, env)
  if (!user) throw new HttpError(401, '登录已过期，请重新登录。')
  if (!user.isOwner) throw new HttpError(403, '此账号没有操作权限。')
  return db
}

export function redirect(location: string, cookies: string[] = []) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  for (const value of cookies) headers.append('Set-Cookie', value)
  return new Response(null, { status: 302, headers })
}
