import { contentLimit } from '../../../docs/types/moments'
import { cookie, getUser, requireOwner, sessionCookie } from '../../../server/auth'
import { HttpError, failure, json, methodNotAllowed, momentsDatabase, readJson, requireSameOrigin, uuidPattern } from '../../../server/http'
import { columns, toMoment, type MomentRow } from '../../../server/moments'
import type { Context } from '../../../server/types'

export async function onRequest({ request, env }: Context) {
  if (!['GET', 'POST'].includes(request.method)) return methodNotAllowed('GET, POST')
  try {
    const db = momentsDatabase(request, env)
    if (request.method === 'GET') {
      const user = await getUser(request, db, env)
      if (!user && (request.headers.get('Cookie') || '').split(';').some(value => value.trim().startsWith(`${sessionCookie}=`))) {
        return json({ error: '登录已过期，请重新登录。' }, 401, { 'Set-Cookie': cookie(sessionCookie, '', 0) })
      }
      const params = new URL(request.url).searchParams
      const limit = Number(params.get('limit') ?? 20)
      const before = params.get('before')
      const beforeId = params.get('before_id')
      if (!Number.isInteger(limit) || limit < 1 || limit > 100
        || Boolean(before) !== Boolean(beforeId)
        || (before && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(before) || !Number.isFinite(Date.parse(before))))
        || (beforeId && !uuidPattern.test(beforeId))) throw new HttpError(400, '分页参数无效。')
      const where = [user?.isOwner ? '1 = 1' : 'is_public = 1']
      const values: (string | number)[] = []
      if (before && beforeId) {
        where.push('(created_at < ? OR (created_at = ? AND id < ?))')
        values.push(before, before, beforeId.toLowerCase())
      }
      const { results } = await db.prepare(
        `SELECT ${columns} FROM moments WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`,
      ).bind(...values, limit + 1).all<MomentRow>()
      return json({ items: results.slice(0, limit).map(toMoment), hasMore: results.length > limit })
    }

    requireSameOrigin(request, env)
    await requireOwner(request, env)
    const data = await readJson(request)
    const content = typeof data.content === 'string' ? data.content.trim() : ''
    const isPublic = data.is_public ?? false
    if (typeof data.id !== 'string' || !uuidPattern.test(data.id) || !content
      || content.includes('\0') || Array.from(content).length > contentLimit || typeof isPublic !== 'boolean') {
      throw new HttpError(400, '发布内容无效。')
    }
    // 同一事件重试只同步公开状态；ID 冲突时不能覆盖正文和原发布时间。
    const saved = await db.prepare(
      `INSERT INTO moments (id, content, is_public) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET is_public = excluded.is_public WHERE moments.content = excluded.content
       RETURNING ${columns}`,
    ).bind(data.id.toLowerCase(), content, isPublic ? 1 : 0).first<MomentRow>()
    if (!saved) throw new HttpError(409, '发布标识冲突，请重新发布。')
    return json(toMoment(saved))
  } catch (error) {
    return failure(error)
  }
}
