import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  ApiError, contentLimit, exportMoments, getSession, isConfigured, listMoments,
  logout, publishMoment, setMomentVisibility, type Moment, type MomentUser,
} from '../../utils/moments'

export function useMoments() {
  const user = ref<MomentUser | null>(null)
  const moments = ref<Moment[]>([])
  const draft = ref('')
  const draftPublic = ref(false)
  const authLoading = ref(isConfigured)
  const authBusy = ref(false)
  const loading = ref(false)
  const publishing = ref(false)
  const exporting = ref(false)
  const updatingId = ref<string | null>(null)
  const hasMore = ref(true)
  const loadError = ref('')
  const actionError = ref('')
  const notice = ref('')
  const isOwner = computed(() => user.value?.isOwner === true)
  const contentLength = computed(() => Array.from(draft.value.trim()).length)
  const canPublish = computed(() => isOwner.value && !authBusy.value && !publishing.value
    && contentLength.value > 0 && contentLength.value <= contentLimit)
  let cursor: Moment | undefined
  let pendingPost: { id: string; content: string } | undefined
  let disposed = false
  let sessionVersion = 0
  let authVersion = 0
  const authKey = 'scatter:auth-change'

  function setUser(next: MomentUser | null) {
    const changed = user.value?.id !== next?.id || user.value?.isOwner !== next?.isOwner
    user.value = next
    if (!changed) return false
    // 身份变化后丢弃旧请求和私密内容，防止退出后旧响应重新填充列表。
    sessionVersion++
    moments.value = []
    cursor = undefined
    hasMore.value = true
    loading.value = false
    publishing.value = false
    exporting.value = false
    updatingId.value = null
    loadError.value = ''
    notice.value = ''
    if (!isOwner.value) {
      draft.value = ''
      draftPublic.value = false
      pendingPost = undefined
    }
    return true
  }

  function notifyAuthChange(kind: 'login' | 'logout') {
    try { window.localStorage.setItem(authKey, `${kind}:${crypto.randomUUID()}`) } catch {}
  }

  async function refreshSession() {
    if (authBusy.value || disposed) return
    const version = ++authVersion
    authLoading.value = true
    let changed = false
    try {
      const session = await getSession()
      if (!disposed && version === authVersion) changed = setUser(session.user)
    } catch {
      if (!disposed && version === authVersion) {
        changed = setUser(null)
        actionError.value = '暂时无法确认登录，请稍后重试。'
      }
    } finally {
      if (!disposed && version === authVersion) {
        authLoading.value = false
        if (changed) void loadMore()
      }
    }
  }

  function refreshOnFocus() {
    if (isConfigured && !authBusy.value) void refreshSession()
  }

  function refreshOnRestore(event: PageTransitionEvent) {
    if (!event.persisted) return
    // 从 GitHub 返回的缓存页面仍保留跳转前的忙碌状态，需要重新确认会话。
    authBusy.value = false
    void refreshSession()
  }

  function syncAuth(event: StorageEvent) {
    if (event.key !== authKey) return
    if (event.newValue?.startsWith('logout:')) setUser(null)
    void refreshSession().then(() => { if (!disposed && !moments.value.length) void loadMore() })
  }

  async function checkSessionError(error: unknown) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) await refreshSession()
  }

  async function loadMore() {
    if (!isConfigured || authLoading.value || loading.value || !hasMore.value) return
    const version = sessionVersion
    loading.value = true
    loadError.value = ''
    try {
      const page = await listMoments(cursor)
      if (disposed || version !== sessionVersion) return
      const existing = new Set(moments.value.map(item => item.id))
      moments.value.push(...page.items.filter(item => !existing.has(item.id)))
      cursor = page.items[page.items.length - 1] ?? cursor
      hasMore.value = page.hasMore
    } catch (error) {
      if (!disposed && version === sessionVersion) {
        await checkSessionError(error)
        if (version === sessionVersion) loadError.value = '暂时无法加载记录，请稍后重试。'
      }
    } finally {
      if (!disposed && version === sessionVersion) loading.value = false
    }
  }

  function signIn() {
    if (authBusy.value) return
    authBusy.value = true
    actionError.value = ''
    try {
      window.location.assign('/api/auth/login')
    } catch {
      actionError.value = '暂时无法登录，请稍后重试。'
      authBusy.value = false
    }
  }

  async function signOut() {
    if (authBusy.value) return
    authBusy.value = true
    authVersion++
    actionError.value = ''
    notice.value = ''
    try {
      await logout()
      if (disposed) return
      setUser(null)
      notifyAuthChange('logout')
      authLoading.value = false
      void loadMore()
    } catch {
      if (!disposed) actionError.value = '退出未完成，请稍后重试。'
    } finally {
      if (!disposed) {
        authBusy.value = false
        authLoading.value = false
      }
    }
  }

  async function publish() {
    if (!canPublish.value) return
    const version = sessionVersion
    publishing.value = true
    actionError.value = ''
    notice.value = ''
    const content = draft.value.trim()
    try {
      if (pendingPost?.content !== content) pendingPost = { id: crypto.randomUUID(), content }
      const saved = await publishMoment(pendingPost.id, content, draftPublic.value)
      if (disposed || version !== sessionVersion) return
      moments.value = [saved, ...moments.value.filter(item => item.id !== saved.id)]
      draft.value = ''
      draftPublic.value = false
      pendingPost = undefined
      notice.value = '已发布。'
    } catch (error) {
      if (!disposed && version === sessionVersion) {
        await checkSessionError(error)
        if (!disposed) actionError.value = error instanceof ApiError && error.status === 401
          ? '登录已过期，请重新登录。' : '发布未完成，内容已保留，请重试。'
      }
    } finally {
      if (!disposed && version === sessionVersion) publishing.value = false
    }
  }

  async function toggleVisibility(moment: Moment) {
    if (!isOwner.value || authBusy.value || updatingId.value) return
    const version = sessionVersion
    updatingId.value = moment.id
    actionError.value = ''
    notice.value = ''
    try {
      const saved = await setMomentVisibility(moment.id, !moment.is_public)
      if (disposed || version !== sessionVersion) return
      moments.value = moments.value.map(item => item.id === saved.id ? saved : item)
      notice.value = saved.is_public ? '已设为公开。' : '已设为私密。'
    } catch (error) {
      if (!disposed && version === sessionVersion) {
        await checkSessionError(error)
        if (!disposed) actionError.value = '状态保存未完成，请重试。'
      }
    } finally {
      if (!disposed && version === sessionVersion) updatingId.value = null
    }
  }

  async function downloadBackup() {
    if (!isOwner.value || authBusy.value || exporting.value) return
    const version = sessionVersion
    exporting.value = true
    actionError.value = ''
    notice.value = ''
    try {
      const items = await exportMoments()
      if (disposed || version !== sessionVersion) return
      const exportedAt = new Date().toISOString()
      const blob = new Blob([JSON.stringify({ version: 1, exportedAt, moments: items }, null, 2)], {
        type: 'application/json;charset=utf-8',
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `moments-${exportedAt.slice(0, 10)}.json`
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 0)
      notice.value = `已导出 ${items.length} 条记录。`
    } catch (error) {
      if (!disposed && version === sessionVersion) {
        await checkSessionError(error)
        if (!disposed) actionError.value = '备份导出失败，请稍后重试。'
      }
    } finally {
      if (!disposed && version === sessionVersion) exporting.value = false
    }
  }

  onMounted(async () => {
    if (!isConfigured) return
    window.addEventListener('focus', refreshOnFocus)
    window.addEventListener('pageshow', refreshOnRestore)
    window.addEventListener('storage', syncAuth)
    const callback = new URL(window.location.href)
    if (callback.searchParams.has('auth_error')) {
      actionError.value = '登录未完成，请重新尝试。'
      callback.searchParams.delete('auth_error')
      window.history.replaceState(window.history.state, '', callback.pathname + callback.search + callback.hash)
    }
    await refreshSession()
    if (disposed) return
    if (user.value) notifyAuthChange('login')
    if (!moments.value.length) void loadMore()
  })
  onUnmounted(() => {
    disposed = true
    window.removeEventListener('focus', refreshOnFocus)
    window.removeEventListener('pageshow', refreshOnRestore)
    window.removeEventListener('storage', syncAuth)
  })

  return {
    user, moments, draft, draftPublic, authLoading, authBusy, loading, publishing, exporting, updatingId,
    hasMore, loadError, actionError, notice, isOwner, contentLength, canPublish,
    isConfigured, contentLimit, loadMore, signIn, signOut, publish, toggleVisibility, downloadBackup,
  }
}
