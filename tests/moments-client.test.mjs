import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { computed, ref } from 'vue'
import { load } from './helpers.mjs'

const owner = { id: '123', login: 'scattter', isOwner: true }
const privateMoment = { id: crypto.randomUUID(), content: '私密记录', is_public: false, created_at: '2026-12-01T12:00:00.123456Z' }
const publicMoment = { ...privateMoment, id: crypto.randomUUID(), content: '公开记录', is_public: true }
const define = { 'import.meta.env.VITE_MOMENTS_ENABLED': '"true"' }

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

async function mount(t, fetch) {
  const listeners = new Map()
  const stored = new Map()
  let mounted
  let unmounted
  const window = {
    location: { href: 'https://blog.example/moments', assign() {} },
    history: { state: {}, replaceState() {} },
    localStorage: { setItem: (key, value) => stored.set(key, value) },
    addEventListener: (key, callback) => listeners.set(key, callback),
    removeEventListener: key => listeners.delete(key),
  }
  const { useMoments } = load('../docs/components/moments/useMoments.ts', {
    window, fetch,
    require: () => ({ computed, ref, onMounted: fn => { mounted = fn }, onUnmounted: fn => { unmounted = fn } }),
  }, define)
  const ui = useMoments()
  t.after(() => unmounted())
  await mounted()
  await setImmediate()
  return { ui, listeners, stored }
}

test('退出登录后清除私密列表，晚到的分页响应不能恢复私密内容', async (t) => {
  let loggedIn = true
  let reads = 0
  const oldPage = deferred()
  const { ui, stored } = await mount(t, async (url, options) => {
    assert.equal(options.credentials, 'same-origin')
    if (url === '/api/auth/session') return Response.json({ user: loggedIn ? owner : null })
    if (url === '/api/auth/logout') { loggedIn = false; return Response.json({ user: null }) }
    reads++
    if (reads === 2) return oldPage.promise
    return Response.json({ items: loggedIn ? [privateMoment] : [publicMoment], hasMore: loggedIn })
  })
  assert.equal(ui.isOwner.value, true)
  assert.equal(ui.moments.value[0].is_public, false)
  const pending = ui.loadMore()
  await setImmediate()
  await ui.signOut()
  await setImmediate()
  oldPage.resolve(Response.json({ items: [{ ...privateMoment, id: crypto.randomUUID() }], hasMore: false }))
  await pending
  assert.equal(ui.user.value, null)
  assert.deepEqual(Array.from(ui.moments.value, item => item.id), [publicMoment.id])
  assert.match(stored.get('scatter:auth-change'), /^logout:/)
})

test('退出前发起的身份检查晚到时不会恢复旧登录', async (t) => {
  let sessionReads = 0
  let loggedIn = true
  const stale = deferred()
  const { ui, listeners } = await mount(t, async url => {
    if (url === '/api/auth/session') {
      sessionReads++
      return sessionReads === 1 ? Response.json({ user: owner }) : stale.promise
    }
    if (url === '/api/auth/logout') { loggedIn = false; return Response.json({ user: null }) }
    return Response.json({ items: loggedIn ? [privateMoment] : [], hasMore: false })
  })
  listeners.get('focus')()
  await ui.signOut()
  stale.resolve(Response.json({ user: owner }))
  await setImmediate()
  assert.equal(ui.user.value, null)
  assert.equal(ui.moments.value.length, 0)
  assert.equal(ui.authLoading.value, false)
})

test('会话过期时重新确认身份，清除私密数据并读取公开列表', async (t) => {
  let expired = false
  let rejected = false
  const { ui } = await mount(t, async url => {
    if (url === '/api/auth/session') return Response.json({ user: expired ? null : owner })
    if (expired && !rejected) { rejected = true; return Response.json({ error: 'expired' }, { status: 401 }) }
    return Response.json({ items: expired ? [publicMoment] : [privateMoment], hasMore: !expired })
  })
  expired = true
  await ui.loadMore()
  await setImmediate()
  assert.equal(ui.isOwner.value, false)
  assert.deepEqual(Array.from(ui.moments.value, item => item.id), [publicMoment.id])
  assert.equal(ui.loading.value, false)
})

test('另一个标签页退出时立即清理私密内容，失败的退出不会卡住登录状态', async (t) => {
  let loggedIn = true
  const { ui, listeners } = await mount(t, async url => {
    if (url === '/api/auth/session') return Response.json({ user: loggedIn ? owner : null })
    if (url === '/api/auth/logout') throw new Error('offline')
    return Response.json({ items: loggedIn ? [privateMoment] : [publicMoment], hasMore: false })
  })
  await ui.signOut()
  assert.equal(ui.authBusy.value, false)
  assert.equal(ui.authLoading.value, false)
  loggedIn = false
  listeners.get('storage')({ key: 'scatter:auth-change', newValue: 'logout:other-tab' })
  assert.equal(ui.moments.value.length, 0)
  await setImmediate()
  assert.equal(ui.user.value, null)
  assert.deepEqual(Array.from(ui.moments.value, item => item.id), [publicMoment.id])
})

test('发布失败保留草稿，重试复用事件 ID 并保持默认私密', async (t) => {
  const submissions = []
  const { ui } = await mount(t, async (url, options) => {
    if (url === '/api/auth/session') return Response.json({ user: owner })
    if (options.method === 'POST') {
      const body = JSON.parse(options.body)
      submissions.push(body)
      if (submissions.length === 1) throw new Error('offline')
      return Response.json({ ...body, created_at: privateMoment.created_at })
    }
    return Response.json({ items: [], hasMore: false })
  })
  ui.draft.value = '新记录'
  await ui.publish()
  assert.equal(ui.draft.value, '新记录')
  await ui.publish()
  assert.equal(submissions.length, 2)
  assert.equal(submissions[0].id, submissions[1].id)
  assert.equal(submissions[0].is_public, false)
  assert.equal(ui.draft.value, '')
  assert.equal(ui.moments.value.length, 1)
})

test('从 GitHub 返回缓存页面时恢复登录按钮，并重新检查会话', async (t) => {
  let loggedIn = true
  const { ui, listeners } = await mount(t, async url => {
    if (url === '/api/auth/session') return Response.json({ user: loggedIn ? owner : null })
    return Response.json({ items: loggedIn ? [privateMoment] : [publicMoment], hasMore: false })
  })
  ui.signIn()
  assert.equal(ui.authBusy.value, true)
  loggedIn = false
  listeners.get('pageshow')({ persisted: true })
  await setImmediate()
  assert.equal(ui.authBusy.value, false)
  assert.equal(ui.authLoading.value, false)
  assert.equal(ui.user.value, null)
  assert.deepEqual(Array.from(ui.moments.value, item => item.id), [publicMoment.id])
})

test('导出中途会话失效会失败，不返回不完整备份', async () => {
  let count = 0
  const { exportMoments } = load('../docs/utils/moments.ts', {
    fetch: async (url, options) => {
      assert.equal(options.credentials, 'same-origin')
      count++
      if (count === 1) return Response.json({ items: [privateMoment], hasMore: true })
      assert.equal(new URL(url, 'https://blog.example').searchParams.get('before'), privateMoment.created_at)
      return Response.json({ error: 'expired' }, { status: 401 })
    },
  }, define)
  await assert.rejects(() => exportMoments(), error => error.status === 401)
})
