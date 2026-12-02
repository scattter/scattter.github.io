import { cookie, hashToken, readCookie, sessionCookie } from '../../../server/auth'
import { failure, json, methodNotAllowed, momentsDatabase, requireSameOrigin } from '../../../server/http'
import type { Context } from '../../../server/types'

export async function onRequest({ request, env }: Context) {
  if (request.method !== 'POST') return methodNotAllowed('POST')
  try {
    const db = momentsDatabase(request, env)
    requireSameOrigin(request, env)
    const token = readCookie(request, sessionCookie)
    if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hashToken(token)).run()
    return json({ user: null }, 200, { 'Set-Cookie': cookie(sessionCookie, '', 0) })
  } catch (error) {
    return failure(error)
  }
}
