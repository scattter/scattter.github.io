import assert from 'node:assert/strict'
import test from 'node:test'
import { load, createDatabase, environment } from './helpers.mjs'

function browser({ storage = new Map(), enabled = true, prod = true, fetchFails = false } = {}) {
  const events = []
  const listeners = new Map()
  const router = { route: { path: '/', data: {} } }
  const { installAnalytics } = load('../docs/utils/analytics.ts', {
    window: {
      location: { origin: 'https://blog.example' },
      localStorage: {
        getItem: key => storage.get(key),
        setItem: (key, value) => storage.set(key, value),
      },
      addEventListener: (name, callback) => listeners.set(name, callback),
    },
    fetch: async (url, options) => {
      events.push({ url, options, payload: JSON.parse(options.body) })
      if (fetchFails) throw new Error('offline')
      return new Response(null, { status: 204 })
    },
  }, {
    'import.meta.env.PROD': String(prod),
    'import.meta.env.VITE_ANALYTICS_ENABLED': JSON.stringify(String(enabled)),
  })
  return {
    events, listeners, router,
    install: () => installAnalytics(router),
    async visit(path, data = {}) {
      router.route = { path, data }
      await router.onAfterRouteChange?.(path)
    },
  }
}

test('首次加载、跨页面与返回分别计 PV，同页锚点和查询参数不重复计数', async () => {
  const page = browser()
  const previousCalls = []
  page.router.onAfterRouteChange = to => previousCalls.push(to)
  page.install()
  assert.equal(page.events.length, 0)
  for (const path of ['/', '/#intro', '/?code=private', '/article', '/']) await page.visit(path)
  assert.equal(previousCalls.length, 5)
  assert.deepEqual(page.events.map(event => event.payload.path), ['/', '/article', '/'])
  assert.equal(new Set(page.events.map(event => event.payload.visitor_id)).size, 1)
  assert.equal(new Set(page.events.map(event => event.payload.id)).size, 3)
  assert.equal(page.events[0].url, '/api/track')
  assert.equal(page.events[0].options.keepalive, true)
  assert.equal(page.events[0].options.credentials, 'omit')
})

test('刷新与新标签页复用浏览器访客 ID，登录参数不会进入上报内容', async () => {
  const storage = new Map([['scatter:visitor-id', 'invalid']])
  const first = browser({ storage })
  first.install()
  await first.visit('/moments?code=private#access_token=secret')
  const second = browser({ storage })
  second.install()
  await second.visit('/moments')
  assert.equal(first.events[0].payload.path, '/moments')
  assert.equal(first.events[0].payload.visitor_id, second.events[0].payload.visitor_id)
  assert.notEqual(first.events[0].payload.visitor_id, 'invalid')
  assert.notEqual(first.events[0].payload.id, second.events[0].payload.id)
})

test('禁用存储或上报失败不会中断跳转，本次页面内的 UV 仍可去重', async () => {
  const page = browser({
    storage: { get() { throw new Error('blocked') } },
    fetchFails: true,
  })
  page.install()
  await page.visit('/')
  await page.visit('/article')
  assert.equal(page.events.length, 2)
  assert.equal(page.events[0].payload.visitor_id, page.events[1].payload.visitor_id)
})

test('开发模式、开关关闭和 SSR 不安装埋点', () => {
  for (const options of [{ prod: false }, { enabled: false }]) {
    const page = browser(options)
    page.install()
    assert.equal(page.router.onAfterRouteChange, undefined)
    assert.equal(page.listeners.size, 0)
  }
  const { installAnalytics } = load('../docs/utils/analytics.ts', {}, {
    'import.meta.env.PROD': 'true', 'import.meta.env.VITE_ANALYTICS_ENABLED': '"true"',
  })
  assert.doesNotThrow(() => installAnalytics({}))
})

test('404 不计数，从 404 返回和浏览器缓存恢复会记录新的访问', async () => {
  const page = browser()
  page.install()
  await page.visit('/article')
  await page.visit('/missing', { isNotFound: true })
  await page.visit('/article')
  page.listeners.get('pageshow')({ persisted: false })
  assert.equal(page.events.length, 2)
  page.listeners.get('pageshow')({ persisted: true })
  assert.equal(page.events.length, 3)
})

const { onRequest } = load('../functions/api/track.ts')
const payload = {
  id: '12345678-1234-4234-8234-123456789012',
  visitor_id: '87654321-4321-4321-8321-210987654321',
  path: '/article',
}

function request({ headers = {}, body = payload, method = 'POST', origin = 'https://blog.example' } = {}) {
  return new Request(`${origin}/api/track`, {
    method,
    headers: { Origin: 'https://blog.example', 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.8', ...headers },
    ...(method === 'GET' ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
}

test('D1 保存边缘 IP、服务器时间并对重复事件去重，不采用前端伪造字段', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  const env = environment(DB)
  for (let i = 0; i < 2; i++) {
    const result = await onRequest({ env, request: request({
      body: { ...payload, ip: '1.1.1.1', created_at: '2000-01-01', visit_date: '2000-01-01' },
      headers: { 'X-Forwarded-For': '1.1.1.1', 'CF-Connecting-IPv6': '2001:db8::bad' },
    }) })
    assert.equal(result.status, 204)
    assert.equal(result.headers.get('Cache-Control'), 'no-store')
  }
  const rows = sqlite.prepare('SELECT * FROM page_views').all()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].ip, '203.0.113.8')
  assert.equal(rows[0].path, payload.path)
  assert.ok(Math.abs(Date.now() - Date.parse(rows[0].created_at)) < 2000)
})

test('D1 统计按北京时间跨日、访客和规范化 IP 去重', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  for (const ip of ['2001:db8::1', '2001:0db8:0:0:0:0:0:1']) {
    const result = await onRequest({ env: environment(DB), request: request({
      headers: { 'CF-Connecting-IP': ip }, body: { ...payload, id: crypto.randomUUID() },
    }) })
    assert.equal(result.status, 204)
  }
  sqlite.prepare("UPDATE page_views SET created_at = '2026-12-01T16:00:00.000000Z'").run()
  sqlite.prepare('INSERT INTO page_views (id, visitor_id, path, ip, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(crypto.randomUUID(), crypto.randomUUID(), '/', '203.0.113.8', '2026-12-01T15:59:59.999999Z')
  const rows = sqlite.prepare('SELECT * FROM analytics_daily ORDER BY visit_date').all().map(row => ({ ...row }))
  assert.deepEqual(rows, [
    { visit_date: '2026-12-01', pv: 1, uv: 1, ip_count: 1 },
    { visit_date: '2026-12-02', pv: 2, uv: 1, ip_count: 1 },
  ])
})

test('Cloudflare 伪 IPv4 模式保存原始 IPv6', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  const result = await onRequest({ env: environment(DB), request: request({
    headers: { 'CF-Connecting-IP': '240.1.2.3', 'CF-Connecting-IPv6': '2001:db8::1' },
  }) })
  assert.equal(result.status, 204)
  assert.equal(sqlite.prepare('SELECT ip FROM page_views').get().ip, '2001:db8::1')
})

test('跨域、无 Origin 和预览域名请求不能写入 D1', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  for (const options of [
    { headers: { Origin: 'https://elsewhere.example' } },
    { headers: { Origin: 'null' } },
    { origin: 'https://preview.pages.dev', headers: { Origin: 'https://preview.pages.dev' } },
  ]) assert.equal((await onRequest({ env: environment(DB), request: request(options) })).status, 403)
  const missingOrigin = request()
  missingOrigin.headers.delete('Origin')
  assert.equal((await onRequest({ env: environment(DB), request: missingOrigin })).status, 403)
  assert.equal(sqlite.prepare('SELECT count(*) AS count FROM page_views').get().count, 0)
})

test('关闭开关、缺失 D1 绑定或站点配置、非 POST 请求被拒绝', async (t) => {
  const { DB } = createDatabase(t)
  const env = environment(DB)
  assert.equal((await onRequest({ env: { ...env, VITE_ANALYTICS_ENABLED: 'false' }, request: request() })).status, 404)
  for (const key of ['DB', 'SITE_URL']) {
    assert.equal((await onRequest({ env: { ...env, [key]: undefined }, request: request() })).status, 503)
  }
  const result = await onRequest({ env, request: request({ method: 'GET' }) })
  assert.equal(result.status, 405)
  assert.equal(result.headers.get('Allow'), 'POST')
})

test('无效事件、敏感 URL 参数、伪造 IP 和超大请求被拒绝', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  const env = environment(DB)
  for (const body of [null, [], '{invalid', { ...payload, id: 'invalid' }, { ...payload, visitor_id: null },
    ...['https://elsewhere.example', '//elsewhere.example', '/\\elsewhere', '/?code=secret', '/#secret', '/\n', '/'.repeat(2049)]
      .map(path => ({ ...payload, path })),
  ]) assert.equal((await onRequest({ env, request: request({ body }) })).status, 400)
  for (const ip of ['', '127.0.0.1, 1.1.1.1', '999.0.0.1', '2001:::::1']) {
    assert.equal((await onRequest({ env, request: request({ headers: { 'CF-Connecting-IP': ip } }) })).status, 400)
  }
  assert.equal((await onRequest({ env, request: request({ headers: { 'Content-Type': 'text/plain' } }) })).status, 415)
  const oversized = request({ body: JSON.stringify({ ...payload, extra: 'x'.repeat(8192) }) })
  assert.equal(oversized.headers.has('Content-Length'), false)
  assert.equal((await onRequest({ env, request: oversized })).status, 413)
  assert.equal(sqlite.prepare('SELECT count(*) AS count FROM page_views').get().count, 0)
})

test('D1 故障返回失败，响应不泄露数据库错误', async () => {
  const env = environment({ prepare() { throw new Error('private database details') } })
  const result = await onRequest({ env, request: request() })
  assert.equal(result.status, 503)
  assert.doesNotMatch(await result.text(), /private database/)
})
