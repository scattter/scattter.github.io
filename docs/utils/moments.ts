import type { Moment, MomentUser } from '../types/moments'

export type { Moment, MomentUser } from '../types/moments'
export { contentLimit } from '../types/moments'
export const isConfigured = import.meta.env.VITE_MOMENTS_ENABLED === 'true'

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'same-origin', cache: 'no-store', ...options,
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new ApiError(response.status, data?.error || '请求未完成，请稍后重试。')
  }
  return response.json()
}

export function getSession() {
  return requestJson<{ user: MomentUser | null }>('/api/auth/session')
}

export function logout() {
  return requestJson<{ user: null }>('/api/auth/logout', { method: 'POST' })
}

export function listMoments(cursor?: Moment, limit = 20) {
  const params = new URLSearchParams({ limit: String(limit) })
  if (cursor) {
    params.set('before', cursor.created_at)
    params.set('before_id', cursor.id)
  }
  return requestJson<{ items: Moment[]; hasMore: boolean }>(`/api/moments?${params}`)
}

export function publishMoment(id: string, content: string, isPublic: boolean) {
  return requestJson<Moment>('/api/moments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, content, is_public: isPublic }),
  })
}

export function setMomentVisibility(id: string, isPublic: boolean) {
  return requestJson<Moment>(`/api/moments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_public: isPublic }),
  })
}

export async function exportMoments() {
  const items: Moment[] = []
  let cursor: Moment | undefined
  while (true) {
    const page = await listMoments(cursor, 100)
    items.push(...page.items)
    if (!page.hasMore) return items
    cursor = page.items[page.items.length - 1]
  }
}
