import { cookie, getUser, sessionCookie } from '../../../server/auth'
import { failure, json, methodNotAllowed, momentsDatabase } from '../../../server/http'
import type { Context } from '../../../server/types'

export async function onRequest({ request, env }: Context) {
  if (request.method !== 'GET') return methodNotAllowed('GET')
  try {
    const db = momentsDatabase(request, env)
    const user = await getUser(request, db, env)
    return json({ user }, 200, user ? undefined : { 'Set-Cookie': cookie(sessionCookie, '', 0) })
  } catch (error) {
    return failure(error)
  }
}
