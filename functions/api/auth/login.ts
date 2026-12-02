import { codeChallenge, cookie, hashToken, oauthCookie, oauthLifetime, randomToken, redirect, requireGithubConfig } from '../../../server/auth'
import { failure, methodNotAllowed, momentsDatabase, siteOrigin } from '../../../server/http'
import type { Context } from '../../../server/types'

export async function onRequest({ request, env }: Context) {
  if (request.method !== 'GET') return methodNotAllowed('GET')
  try {
    const db = momentsDatabase(request, env)
    requireGithubConfig(env)
    const state = randomToken()
    const verifier = randomToken()
    await db.batch([
      db.prepare('DELETE FROM oauth_states WHERE expires_at <= unixepoch()'),
      db.prepare('DELETE FROM sessions WHERE expires_at <= unixepoch()'),
      db.prepare('INSERT INTO oauth_states (state_hash, verifier, expires_at) VALUES (?, ?, unixepoch() + ?)')
        .bind(await hashToken(state), verifier, oauthLifetime),
    ])
    const url = new URL('https://github.com/login/oauth/authorize')
    url.searchParams.set('client_id', env.GITHUB_CLIENT_ID!.trim())
    url.searchParams.set('redirect_uri', `${siteOrigin(env)}/api/auth/callback`)
    url.searchParams.set('state', state)
    url.searchParams.set('code_challenge', await codeChallenge(verifier))
    url.searchParams.set('code_challenge_method', 'S256')
    url.searchParams.set('allow_signup', 'false')
    return redirect(url.href, [cookie(oauthCookie, state, oauthLifetime)])
  } catch (error) {
    return failure(error)
  }
}
