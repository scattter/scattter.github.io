import type { Env } from './types'

export const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export function json(data: unknown, status = 200, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers)
  responseHeaders.set('Content-Type', 'application/json;charset=utf-8')
  responseHeaders.set('Cache-Control', 'no-store')
  responseHeaders.set('Vary', 'Cookie')
  responseHeaders.set('X-Content-Type-Options', 'nosniff')
  return new Response(JSON.stringify(data), { status, headers: responseHeaders })
}

export function failure(error: unknown) {
  if (error instanceof HttpError) return json({ error: error.message }, error.status)
  console.error('博客接口请求失败')
  return json({ error: '服务暂不可用，请稍后重试。' }, 503)
}

export function methodNotAllowed(allow: string) {
  return json({ error: '不支持此请求方式。' }, 405, { Allow: allow })
}

export function siteOrigin(env: Env) {
  try {
    const url = new URL(env.SITE_URL || '')
    if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash
      || url.username || url.password) throw new Error()
    return url.origin
  } catch {
    throw new HttpError(503, '站点地址尚未配置。')
  }
}

export function requireSite(request: Request, env: Env) {
  const origin = siteOrigin(env)
  if (new URL(request.url).origin !== origin) throw new HttpError(403, '请求域名不匹配。')
  return origin
}

export function requireSameOrigin(request: Request, env: Env) {
  if (request.headers.get('Origin') !== requireSite(request, env)) {
    throw new HttpError(403, '请求来源不匹配。')
  }
}

export function momentsDatabase(request: Request, env: Env) {
  if (env.VITE_MOMENTS_ENABLED !== 'true') throw new HttpError(404, '碎碎念暂未开放。')
  requireSite(request, env)
  if (!env.DB) throw new HttpError(503, '数据库尚未配置。')
  return env.DB
}

export async function readJson(request: Request, limit = 16384): Promise<Record<string, unknown>> {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, '请求内容必须为 JSON。')
  }
  const reader = request.body?.getReader()
  if (!reader) throw new HttpError(400, '请求内容为空。')
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        throw new HttpError(413, '请求内容过大。')
      }
      text += decoder.decode(value, { stream: true })
    }
    const data: unknown = JSON.parse(text + decoder.decode())
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
    return data as Record<string, unknown>
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, '请求内容无效。')
  }
}
