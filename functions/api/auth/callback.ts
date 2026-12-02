import { cookie, hashToken, oauthCookie, randomToken, readCookie, redirect, requireGithubConfig, sessionCookie, sessionLifetime } from '../../../server/auth'
import { HttpError, failure, methodNotAllowed, momentsDatabase, siteOrigin } from '../../../server/http'
import type { Context } from '../../../server/types'

export async function onRequest({ request, env }: Context) {
  if (request.method !== 'GET') return methodNotAllowed('GET')
  let origin: string
  try {
    origin = siteOrigin(env)
    momentsDatabase(request, env)
  } catch (error) {
    return failure(error)
  }
  const clearOAuth = cookie(oauthCookie, '', 0)
  try {
    requireGithubConfig(env)
    const db = env.DB!
    const params = new URL(request.url).searchParams
    const state = params.get('state')
    const code = params.get('code')
    if (!state || state !== readCookie(request, oauthCookie) || params.getAll('state').length !== 1) {
      throw new HttpError(400, '登录校验失败。')
    }
    // 原子消费 state：回调重放和并发请求不能重复兑换登录会话。
    const pending = await db.prepare(
      'DELETE FROM oauth_states WHERE state_hash = ? AND expires_at > unixepoch() RETURNING verifier',
    ).bind(await hashToken(state)).first<{ verifier: string }>()
    if (!pending || !code || code.length > 512 || params.getAll('code').length !== 1 || params.has('error')) {
      throw new HttpError(400, '登录未完成。')
    }

    const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID!.trim(),
        client_secret: env.GITHUB_CLIENT_SECRET!.trim(),
        code,
        redirect_uri: `${origin}/api/auth/callback`,
        code_verifier: pending.verifier,
      }),
      signal: AbortSignal.timeout(10000),
    })
    if (!tokenResponse.ok) throw new Error('GitHub token request failed')
    const token = await tokenResponse.json() as { access_token?: unknown }
    if (typeof token.access_token !== 'string' || !token.access_token) throw new Error('Missing GitHub token')
    const profileResponse = await fetch('https://api.github.com/user', {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token.access_token}`,
        'User-Agent': 'scatter-blog',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(10000),
    })
    if (!profileResponse.ok) throw new Error('GitHub profile request failed')
    const profile = await profileResponse.json() as { id?: unknown; login?: unknown }
    if (typeof profile.id !== 'number' || !Number.isSafeInteger(profile.id) || profile.id <= 0
      || typeof profile.login !== 'string' || !/^[a-z\d-]{1,39}$/i.test(profile.login)) {
      throw new Error('Invalid GitHub profile')
    }

    const session = randomToken()
    const statements = [db.prepare(
      'INSERT INTO sessions (token_hash, github_id, login, expires_at) VALUES (?, ?, ?, unixepoch() + ?)',
    ).bind(await hashToken(session), String(profile.id), profile.login, sessionLifetime)]
    const previousSession = readCookie(request, sessionCookie)
    if (previousSession) statements.push(db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hashToken(previousSession)))
    await db.batch(statements)
    // GitHub access token 只用于本次身份确认，本站仅保存随机会话令牌的哈希。
    return redirect(`${origin}/moments`, [clearOAuth, cookie(sessionCookie, session, sessionLifetime)])
  } catch {
    return redirect(`${origin}/moments?auth_error=login`, [clearOAuth])
  }
}
