import { requireOwner } from '../../../server/auth'
import { HttpError, failure, json, methodNotAllowed, readJson, requireSameOrigin, uuidPattern } from '../../../server/http'
import { columns, toMoment, type MomentRow } from '../../../server/moments'
import type { Context } from '../../../server/types'

export async function onRequest({ request, env, params }: Context) {
  if (request.method !== 'PATCH') return methodNotAllowed('PATCH')
  try {
    requireSameOrigin(request, env)
    const db = await requireOwner(request, env)
    const data = await readJson(request)
    const id = params.id
    if (typeof id !== 'string' || !uuidPattern.test(id) || typeof data.is_public !== 'boolean') {
      throw new HttpError(400, '公开状态无效。')
    }
    const saved = await db.prepare(`UPDATE moments SET is_public = ? WHERE id = ? RETURNING ${columns}`)
      .bind(data.is_public ? 1 : 0, id.toLowerCase()).first<MomentRow>()
    if (!saved) throw new HttpError(404, '记录不存在。')
    return json(toMoment(saved))
  } catch (error) {
    return failure(error)
  }
}
