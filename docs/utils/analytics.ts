import type { Router } from 'vitepress'

const visitorKey = 'scatter:visitor-id'
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export function installAnalytics(router: Router) {
  if (typeof window === 'undefined' || !import.meta.env.PROD
    || import.meta.env.VITE_ANALYTICS_ENABLED !== 'true') return

  let visitorId: string | undefined
  let lastPath: string | undefined

  function getVisitorId() {
    if (visitorId) return visitorId
    try {
      const saved = window.localStorage.getItem(visitorKey)
      visitorId = saved && uuidPattern.test(saved) ? saved : crypto.randomUUID()
      window.localStorage.setItem(visitorKey, visitorId)
    } catch {
      // 禁用本地存储时，本次页面生命周期内仍复用同一个访客标识。
      visitorId ??= crypto.randomUUID()
    }
    return visitorId
  }

  function trackPageView() {
    try {
      const path = new URL(router.route.path, window.location.origin).pathname
      if (router.route.data.isNotFound) {
        lastPath = undefined
        return
      }
      if (path === lastPath) return
      lastPath = path

      void fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        mode: 'same-origin',
        keepalive: true,
        body: JSON.stringify({ id: crypto.randomUUID(), visitor_id: getVisitorId(), path }),
      }).catch(() => {})
    } catch {
      // 统计不可用时不影响文章阅读和路由跳转。
    }
  }

  const previousHook = router.onAfterRouteChange
  router.onAfterRouteChange = async (to) => {
    await previousHook?.(to)
    // VitePress 首次加载也会触发此钩子；按路径去重，避免锚点与查询参数重复计数。
    trackPageView()
  }

  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return
    lastPath = undefined
    trackPageView()
  })
}
