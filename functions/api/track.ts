import { HttpError, failure, methodNotAllowed, readJson, requireSameOrigin, uuidPattern } from '../../server/http'
import type { Context } from '../../server/types'

function clientIp(request: Request) {
  const connectingIp = request.headers.get('CF-Connecting-IP')
  // 只有 Cloudflare 生成伪 IPv4 时才使用原始 IPv6，避免采信额外伪造的 IPv6 头。
  const pseudoIpv4 = connectingIp && /^(24\d|25[0-5])\./.test(connectingIp)
  const ip = pseudoIpv4 ? request.headers.get('CF-Connecting-IPv6') : connectingIp
  if (!ip || ip.length > 45 || !/^[0-9a-f:.]+$/i.test(ip)) throw new HttpError(400, '访问 IP 无效。')
  if (ip.includes(':')) {
    try {
      return new URL(`https://[${ip}]/`).hostname.slice(1, -1)
    } catch {
      throw new HttpError(400, '访问 IP 无效。')
    }
  }
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) || ip.split('.').some(part => Number(part) > 255)) {
    throw new HttpError(400, '访问 IP 无效。')
  }
  return ip.split('.').map(Number).join('.')
}

export async function onRequest({ request, env }: Context) {
  if (request.method !== 'POST') return methodNotAllowed('POST')
  try {
    if (env.VITE_ANALYTICS_ENABLED !== 'true') throw new HttpError(404, '访问统计未启用。')
    if (!env.DB) throw new HttpError(503, '数据库尚未配置。')
    requireSameOrigin(request, env)
    const { id, visitor_id, path } = await readJson(request, 8192)
    if (typeof id !== 'string' || !uuidPattern.test(id)
      || typeof visitor_id !== 'string' || !uuidPattern.test(visitor_id)
      || typeof path !== 'string' || path.length > 2048
      || !path.startsWith('/') || path.startsWith('//') || /[\\?#\u0000-\u001f\u007f]/.test(path)) {
      throw new HttpError(400, '访问事件无效。')
    }
    await env.DB.prepare(
      'INSERT INTO page_views (id, visitor_id, path, ip) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING',
    ).bind(id.toLowerCase(), visitor_id.toLowerCase(), path, clientIp(request)).run()
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return failure(error)
  }
}
