import assert from 'node:assert/strict'
import test from 'node:test'
import { createDatabase, environment, load } from './helpers.mjs'

const login = load('../functions/api/auth/login.ts').onRequest
const session = load('../functions/api/auth/session.ts').onRequest
const logout = load('../functions/api/auth/logout.ts').onRequest
const moments = load('../functions/api/moments/index.ts').onRequest
const visibility = load('../functions/api/moments/[id].ts').onRequest
const cookieName = '__Host-scatter_session'
const oauthName = '__Host-scatter_oauth'

function request(path, { method = 'GET', token, origin = 'https://blog.example', body, cookies } = {}) {
  const headers = new Headers({ Origin: origin })
  if (token) headers.set('Cookie', `${cookieName}=${token}`)
  if (cookies) headers.set('Cookie', cookies)
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  return new Request(`https://blog.example${path}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function hash(value) {
  return Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))).toString('hex')
}

async function seedSession(sqlite, id = '123', expires = Math.floor(Date.now() / 1000) + 60) {
  const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
  sqlite.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(await hash(token), id, 'tester', expires)
  return token
}

function seedMoment(sqlite, isPublic = false, createdAt = '2026-12-01T12:00:00.123456Z') {
  const id = crypto.randomUUID()
  sqlite.prepare('INSERT INTO moments (id, content, is_public, created_at) VALUES (?, ?, ?, ?)')
    .run(id, isPublic ? '公开内容' : '私密内容', isPublic ? 1 : 0, createdAt)
  return id
}

test('GitHub 登录启用 state 和 PKCE，回调创建 HttpOnly 会话且不保存 GitHub token', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  const env = environment(DB)
  const started = await login({ request: request('/api/auth/login'), env })
  assert.equal(started.status, 302)
  const authorize = new URL(started.headers.get('Location'))
  assert.equal(authorize.origin, 'https://github.com')
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(authorize.searchParams.get('redirect_uri'), `${env.SITE_URL}/api/auth/callback`)
  assert.equal(authorize.searchParams.has('scope'), false)
  const state = authorize.searchParams.get('state')
  const oauthCookie = started.headers.getSetCookie()[0].split(';')[0]
  assert.equal(oauthCookie, `${oauthName}=${state}`)
  assert.match(started.headers.get('Set-Cookie'), /HttpOnly; Secure; SameSite=Lax/)
  const pending = sqlite.prepare('SELECT * FROM oauth_states').get()
  assert.notEqual(pending.state_hash, state)

  const calls = []
  const callback = load('../functions/api/auth/callback.ts', { fetch: async (url, options) => {
    calls.push({ url, options })
    return Response.json(url.includes('access_token') ? { access_token: 'github-secret-token' } : { id: 123, login: 'scattter' })
  } }).onRequest
  const callbackRequest = request(`/api/auth/callback?code=github-code&state=${state}`, { cookies: oauthCookie })
  const finished = await callback({ env, request: callbackRequest })
  assert.equal(finished.headers.get('Location'), `${env.SITE_URL}/moments`)
  assert.equal(calls[0].options.body.get('code_verifier'), pending.verifier)
  assert.equal(calls[1].options.headers.Authorization, 'Bearer github-secret-token')
  const sessionCookie = finished.headers.getSetCookie().find(value => value.startsWith(`${cookieName}=`))
  assert.match(sessionCookie, /HttpOnly; Secure; SameSite=Lax; Max-Age=604800/)
  const rawToken = sessionCookie.split(';')[0].split('=')[1]
  const stored = sqlite.prepare('SELECT * FROM sessions').get()
  assert.equal(stored.token_hash, await hash(rawToken))
  assert.doesNotMatch(JSON.stringify(stored), /github-secret-token/)
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM oauth_states').get().n, 0)
  const identity = await session({ env, request: request('/api/auth/session', { token: rawToken }) })
  assert.deepEqual(await identity.json(), { user: { id: '123', login: 'scattter', isOwner: true } })
  const replay = await callback({ env, request: callbackRequest })
  assert.equal(replay.headers.get('Location'), `${env.SITE_URL}/moments?auth_error=login`)
  assert.equal(calls.length, 2)
})

test('缺失或伪造 state、过期授权、GitHub 失败均不能创建会话', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  const env = environment(DB)
  let externalCalls = 0
  const callback = load('../functions/api/auth/callback.ts', { fetch: async () => {
    externalCalls++
    return new Response('failed', { status: 500 })
  } }).onRequest
  const started = await login({ env, request: request('/api/auth/login') })
  const state = new URL(started.headers.get('Location')).searchParams.get('state')
  for (const cookies of [undefined, `${oauthName}=${'a'.repeat(64)}`]) {
    const result = await callback({ env, request: request(`/api/auth/callback?code=x&state=${state}`, { cookies }) })
    assert.match(result.headers.get('Location'), /auth_error=login$/)
  }
  assert.equal(externalCalls, 0)
  sqlite.prepare('UPDATE oauth_states SET expires_at = 0').run()
  await callback({ env, request: request(`/api/auth/callback?code=x&state=${state}`, { cookies: `${oauthName}=${state}` }) })
  assert.equal(externalCalls, 0)
  const restarted = await login({ env, request: request('/api/auth/login') })
  const newState = new URL(restarted.headers.get('Location')).searchParams.get('state')
  await callback({ env, request: request(`/api/auth/callback?code=x&state=${newState}`, { cookies: `${oauthName}=${newState}` }) })
  assert.equal(externalCalls, 1)
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM sessions').get().n, 0)
})

test('匿名和其他 GitHub 账号只能读公开内容，作者能读取所有内容', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  const env = environment(DB)
  const publicId = seedMoment(sqlite, true)
  seedMoment(sqlite)
  for (const token of [undefined, await seedSession(sqlite, '456')]) {
    const result = await moments({ env, request: request('/api/moments?owner=true&is_public=false', { token }) })
    assert.equal(result.headers.get('Cache-Control'), 'no-store')
    assert.equal(result.headers.get('Vary'), 'Cookie')
    assert.deepEqual((await result.json()).items.map(item => item.id), [publicId])
  }
  const owner = await seedSession(sqlite)
  const result = await moments({ env, request: request('/api/moments', { token: owner }) })
  const body = await result.json()
  assert.equal(body.items.length, 2)
  assert.equal(body.items.find(item => item.id !== publicId).is_public, false)
})

test('伪造或过期会话不能写入、读取私密内容，前端传入的作者标记无效', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  const env = environment(DB)
  seedMoment(sqlite)
  for (const token of ['b'.repeat(64), await seedSession(sqlite, '123', 0)]) {
    assert.deepEqual(await (await session({ env, request: request('/api/auth/session', { token }) })).json(), { user: null })
    const result = await moments({ env, request: request('/api/moments', { token }) })
    assert.equal(result.status, 401)
    assert.doesNotMatch(await result.text(), /私密内容/)
    assert.match(result.headers.get('Set-Cookie'), /Max-Age=0/)
  }
  const other = await seedSession(sqlite, '456')
  const result = await moments({ env, request: request('/api/moments', {
    method: 'POST', token: other, body: { id: crypto.randomUUID(), content: '不应保存', isOwner: true, user_id: '123' },
  }) })
  assert.equal(result.status, 403)
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM moments').get().n, 1)
})

test('发布默认私密、生成服务器时间；重试不重复写入且不覆盖正文或时间', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  const env = environment(DB)
  const token = await seedSession(sqlite)
  const id = crypto.randomUUID()
  const post = body => moments({ env, request: request('/api/moments', { method: 'POST', token, body }) })
  const first = await post({ id, content: '  新记录  ', created_at: '2000-01-01' })
  assert.equal(first.status, 200)
  const saved = await first.json()
  assert.equal(saved.is_public, false)
  assert.equal(saved.content, '新记录')
  assert.ok(Math.abs(Date.now() - Date.parse(saved.created_at)) < 2000)
  assert.match(saved.created_at, /\.\d{6}Z$/)
  const retried = await (await post({ id, content: '新记录', is_public: true })).json()
  assert.equal(retried.created_at, saved.created_at)
  assert.equal(retried.is_public, true)
  assert.equal((await post({ id, content: '不同内容' })).status, 409)
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM moments').get().n, 1)
})

test('只有作者能切换公开状态，正文、ID、时间保持原值', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  const env = environment(DB)
  const id = seedMoment(sqlite)
  const update = (token, body, origin) => visibility({ env, params: { id }, request: request(`/api/moments/${id}`, {
    method: 'PATCH', token, body, origin,
  }) })
  assert.equal((await update(undefined, { is_public: true })).status, 401)
  assert.equal((await update(await seedSession(sqlite, '456'), { is_public: true })).status, 403)
  const owner = await seedSession(sqlite)
  assert.equal((await update(owner, { is_public: true }, 'https://attacker.example')).status, 403)
  const result = await update(owner, { is_public: true, content: '篡改', id: crypto.randomUUID(), created_at: '2000-01-01' })
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), { id, content: '私密内容', is_public: true, created_at: '2026-12-01T12:00:00.123456Z' })
})

test('分页保持微秒与 ID 顺序，私密记录不会进入匿名分页', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  const env = environment(DB)
  const ids = [seedMoment(sqlite, true), seedMoment(sqlite, true), seedMoment(sqlite, true, '2026-12-01T12:00:00.123455Z')]
  seedMoment(sqlite, false, '2026-12-01T12:00:00.123457Z')
  const received = []
  let query = 'limit=1'
  for (let i = 0; i < 3; i++) {
    const result = await moments({ env, request: request(`/api/moments?${query}`) })
    const page = await result.json()
    assert.equal(page.items.length, 1)
    assert.equal(page.hasMore, i < 2)
    received.push(page.items[0].id)
    query = new URLSearchParams({ limit: '1', before: page.items[0].created_at, before_id: page.items[0].id })
  }
  assert.deepEqual(received, [...ids.slice(0, 2).sort().reverse(), ids[2]])
  assert.equal((await moments({ env, request: request('/api/moments?limit=101') })).status, 400)
  assert.equal((await moments({ env, request: request('/api/moments?before=bad') })).status, 400)
})

test('发布校验 Unicode 字数、内容、ID、公开状态与同源请求', async (t) => {
  const { DB } = createDatabase(t)
  const env = environment(DB)
  const token = 'a'.repeat(64)
  await DB.prepare('INSERT INTO sessions VALUES (?, ?, ?, unixepoch() + 60)').bind(await hash(token), '123', 'tester').run()
  const body = { id: crypto.randomUUID(), content: '😀'.repeat(2000) }
  const post = (payload, origin) => moments({ env, request: request('/api/moments', { method: 'POST', token, body: payload, origin }) })
  assert.equal((await post(body)).status, 200)
  for (const invalid of [{ ...body, content: '😀'.repeat(2001) }, { ...body, content: ' \n\t' }, { ...body, content: '\0' },
    { ...body, id: 'bad' }, { ...body, is_public: 'true' }]) assert.equal((await post(invalid)).status, 400)
  assert.equal((await post(body, 'https://attacker.example')).status, 403)
})

test('退出会撤销数据库会话，跨域退出被拒绝，改作者 ID 立即收回权限', async (t) => {
  const { DB, sqlite } = createDatabase(t)
  const env = environment(DB)
  const token = await seedSession(sqlite)
  const forbidden = await logout({ env, request: request('/api/auth/logout', { method: 'POST', token, origin: 'https://attacker.example' }) })
  assert.equal(forbidden.status, 403)
  const changedOwner = await session({ env: { ...env, GITHUB_OWNER_ID: '999' }, request: request('/api/auth/session', { token }) })
  assert.equal((await changedOwner.json()).user.isOwner, false)
  const result = await logout({ env, request: request('/api/auth/logout', { method: 'POST', token }) })
  assert.equal(result.status, 200)
  assert.match(result.headers.get('Set-Cookie'), /Max-Age=0/)
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM sessions').get().n, 0)
  assert.deepEqual(await (await session({ env, request: request('/api/auth/session', { token }) })).json(), { user: null })
})

test('未配置 OAuth、未绑定 D1 或预览域名不会开启管理入口', async (t) => {
  const { DB } = createDatabase(t)
  const env = environment(DB)
  for (const key of ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'GITHUB_OWNER_ID', 'DB']) {
    assert.equal((await login({ env: { ...env, [key]: undefined }, request: request('/api/auth/login') })).status, 503)
  }
  assert.equal((await moments({ env: { ...env, VITE_MOMENTS_ENABLED: 'false' }, request: request('/api/moments') })).status, 404)
  assert.equal((await moments({ env, request: new Request('https://preview.pages.dev/api/moments') })).status, 403)
})
