import { getDb } from '#/lib/db'
import type { DepartmentLite, UserLite } from '#/lib/types'

const TOKEN_TTL_MS = 60_000
const DEFAULT_BOT_NAME = '招聘助手'

function serverUrl(): string {
  return (process.env.DOOTASK_SERVER || 'http://nginx').replace(/\/+$/, '')
}

function appId(): string {
  return process.env.DOOTASK_APP_ID || 'recruiting'
}

export function normalizeAvatar(raw?: string): string | undefined {
  if (!raw) return undefined
  let s = raw.trim()
  if (!s) return undefined
  s = s.replace(/^\{\{RemoteURL\}\}\/?/, '/')
  const origin = serverUrl().replace(/\/+$/, '')
  if (origin && s.startsWith(origin)) s = s.slice(origin.length)
  s = s.replace(/^https?:\/\/(nginx|localhost|127\.0\.0\.1)(:\d+)?/i, '')
  return s || undefined
}

type DTClient = {
  get: <T = unknown>(api: string, params?: unknown) => Promise<T>
  post: <T = unknown>(api: string, body?: unknown) => Promise<T>
  sendBotMessage: <T = unknown>(message: {
    userid: number
    text: string
    bot_type?: string
    bot_name?: string
    silence?: boolean
  }) => Promise<T>
  setAppBadge: (
    userid: number,
    options: { count?: number; dot?: boolean; menuKey?: string },
  ) => Promise<unknown>
  getUserBasic: (userid: number) => Promise<{
    userid: number
    nickname?: string
    email?: string
    userimg?: string
  }>
  getUserInfo: (noCache?: boolean) => Promise<{
    userid: number
    identity?: Array<string>
    nickname?: string
    email?: string
    userimg?: string
  }>
}

async function makeClient(
  token: string,
  extra?: { appid?: string; secret?: string },
): Promise<DTClient | null> {
  try {
    const mod = await import('@dootask/tools')
    const Ctor = (
      mod as unknown as { DooTaskClient: new (o: unknown) => DTClient }
    ).DooTaskClient
    return new Ctor({
      token,
      server: serverUrl(),
      timeoutMs: 8000,
      ...(extra ?? {}),
    })
  } catch {
    return null
  }
}

export interface VerifiedUser {
  userid: number
  nickname: string
  email?: string
  avatar?: string
  identity: Array<string>
}

interface BotConfig {
  userid: number | null
  token: string | null
  name: string
}

function getBotConfig(): BotConfig {
  try {
    const db = getDb()
    const row = db
      .prepare("SELECT value FROM sys_settings WHERE key = 'bot_config'")
      .get() as { value: string } | undefined
    if (row) {
      const parsed = JSON.parse(row.value) as Partial<BotConfig>
      return {
        userid: typeof parsed.userid === 'number' ? parsed.userid : null,
        token: typeof parsed.token === 'string' ? parsed.token : null,
        name: parsed.name || DEFAULT_BOT_NAME,
      }
    }
  } catch {
    // ignore
  }
  return { userid: null, token: null, name: DEFAULT_BOT_NAME }
}

function setBotConfig(cfg: BotConfig): void {
  try {
    const db = getDb()
    db.prepare(
      "INSERT OR REPLACE INTO sys_settings (key, value) VALUES ('bot_config', ?)",
    ).run(JSON.stringify(cfg))
  } catch {
    // ignore
  }
}

interface ServerState {
  tokenCache: Map<string, { value: VerifiedUser; expiresAt: number }>
  userCache: Map<number, UserLite>
  customTokenVerifier: ((token: string) => Promise<VerifiedUser | null>) | null
  customNotifySender:
    | ((
        userid: number,
        text: string,
        operatorToken: string | null,
      ) => Promise<boolean>)
    | null
  customBadgeSetter: ((userid: number, count: number) => Promise<void>) | null
  customDepartmentsFetcher:
    | ((token: string | null) => Promise<Array<DepartmentLite>>)
    | null
}

const SERVER_STATE_KEY = Symbol.for('recruiting.server-state')

function serverState(): ServerState {
  const g = globalThis as unknown as Record<symbol, ServerState | undefined>
  return (g[SERVER_STATE_KEY] ??= {
    tokenCache: new Map(),
    userCache: new Map(),
    customTokenVerifier: null,
    customNotifySender: null,
    customBadgeSetter: null,
    customDepartmentsFetcher: null,
  })
}

export function setTokenVerifierForTesting(
  fn: ((token: string) => Promise<VerifiedUser | null>) | null,
): void {
  const s = serverState()
  s.customTokenVerifier = fn
  s.tokenCache.clear()
}

export function setNotifySenderForTesting(
  fn:
    | ((
        userid: number,
        text: string,
        operatorToken: string | null,
      ) => Promise<boolean>)
    | null,
): void {
  serverState().customNotifySender = fn
}

export function setBadgeSetterForTesting(
  fn: ((userid: number, count: number) => Promise<void>) | null,
): void {
  serverState().customBadgeSetter = fn
}

export function setDepartmentsFetcherForTesting(
  fn: ((token: string | null) => Promise<Array<DepartmentLite>>) | null,
): void {
  serverState().customDepartmentsFetcher = fn
}

export async function verifyUserToken(
  token: string | null,
): Promise<VerifiedUser | null> {
  if (!token) return null
  const s = serverState()
  if (s.customTokenVerifier) {
    return s.customTokenVerifier(token)
  }

  const now = Date.now()
  const hit = s.tokenCache.get(token)
  if (hit && hit.expiresAt > now) {
    return hit.value
  }

  try {
    const client = await makeClient(token)
    if (!client) return null
    const info = await client.getUserInfo(true)
    const userid = Number(info.userid)
    if (!Number.isFinite(userid) || userid <= 0) return null

    const value: VerifiedUser = {
      userid,
      nickname: info.nickname?.trim() || `用户#${userid}`,
      email: info.email || undefined,
      avatar: normalizeAvatar(info.userimg),
      identity: Array.isArray(info.identity) ? info.identity : [],
    }
    s.tokenCache.set(token, { value, expiresAt: now + TOKEN_TTL_MS })
    s.userCache.set(userid, {
      userid,
      nickname: value.nickname,
      email: value.email,
      avatar: value.avatar,
    })
    return value
  } catch {
    return null
  }
}

export async function resolveUsers(
  userIds: Array<number>,
  operatorToken?: string | null,
): Promise<Record<number, UserLite>> {
  const s = serverState()
  const result: Record<number, UserLite> = {}
  const missing: Array<number> = []

  for (const rawId of userIds) {
    const id = Number(rawId)
    if (!Number.isInteger(id) || id <= 0) continue
    const cached = s.userCache.get(id)
    if (cached) result[id] = cached
    else if (!missing.includes(id)) missing.push(id)
  }

  const effectiveToken = operatorToken || getBotConfig().token
  if (missing.length > 0 && effectiveToken) {
    const client = await makeClient(effectiveToken)
    if (client) {
      await Promise.all(
        missing.map(async (id) => {
          try {
            const u = await client.getUserBasic(id)
            const lite: UserLite = {
              userid: id,
              nickname: u.nickname?.trim() || `用户#${id}`,
              email: u.email,
              avatar: normalizeAvatar(u.userimg),
            }
            s.userCache.set(id, lite)
            result[id] = lite
          } catch {
            result[id] = { userid: id, nickname: `用户#${id}` }
          }
        }),
      )
    }
  }

  for (const id of missing) {
    if (!(id in result)) {
      result[id] = { userid: id, nickname: `用户#${id}` }
    }
  }
  return result
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function fetchBotToken(
  client: DTClient,
  botUserId: number,
): Promise<string | null> {
  try {
    const dlg = await client.post<{ id?: number }>('/api/dialog/open/user', {
      userid: botUserId,
    })
    const dialogId = Number(dlg.id) || null
    if (!dialogId) return null

    await client.post('/api/dialog/msg/sendtext', {
      dialog_id: dialogId,
      text: '/token',
    })

    for (let i = 0; i < 6; i += 1) {
      await delay(1500)
      const res = await client.get<{
        list?: Array<{
          type?: string
          msg?: { type?: string; data?: { token?: string } }
        }>
      }>('/api/dialog/msg/list', { dialog_id: dialogId, take: 10 })
      const list = Array.isArray(res.list) ? res.list : []
      for (const m of list) {
        if (
          m.type === 'template' &&
          m.msg?.type === '/token' &&
          m.msg.data?.token
        ) {
          return String(m.msg.data.token)
        }
      }
    }
    return null
  } catch (e) {
    console.error('[recruiting] fetchBotToken failed:', (e as Error).message)
    return null
  }
}

let ensureBotInFlight: Promise<{
  userid: number | null
  token: string
} | null> | null = null

export async function ensureBot(
  operatorToken: string | null,
): Promise<{ userid: number | null; token: string } | null> {
  const cached = getBotConfig()
  if (cached.token) {
    return { userid: cached.userid, token: cached.token }
  }
  if (!operatorToken) return null

  if (ensureBotInFlight) return ensureBotInFlight

  ensureBotInFlight = (async () => {
    try {
      const client = await makeClient(operatorToken)
      if (!client) return null
      const name = cached.name || DEFAULT_BOT_NAME

      let botId: number | null = null
      try {
        const list = await client.get<{
          list?: Array<{ id?: number; name?: string }>
        }>('/api/users/bot/list')
        const found = (list.list ?? []).find((b) => b.name === name)
        if (found) botId = Number(found.id) || null
      } catch {
        // fallback to create
      }

      if (!botId) {
        const created = await client.post<{ id?: number }>(
          '/api/users/bot/edit',
          { name },
        )
        botId = Number(created.id) || null
      }
      if (!botId) return null

      const token = await fetchBotToken(client, botId)
      if (!token) return null

      setBotConfig({ userid: botId, token, name })
      return { userid: botId, token }
    } catch (e) {
      console.error('[recruiting] ensureBot failed:', (e as Error).message)
      return null
    } finally {
      ensureBotInFlight = null
    }
  })()

  return ensureBotInFlight
}

export async function notifyUser(
  userid: number,
  text: string,
  operatorToken: string | null = null,
): Promise<boolean> {
  if (!userid || userid <= 0 || !text) return false
  const s = serverState()
  if (s.customNotifySender) {
    return s.customNotifySender(userid, text, operatorToken)
  }

  try {
    const bot = await ensureBot(operatorToken)
    if (bot?.token) {
      const client = await makeClient(bot.token)
      if (client) {
        const dlg = await client.post<{ id?: number }>(
          '/api/dialog/open/user',
          { userid },
        )
        const dialogId = Number(dlg.id) || null
        if (dialogId) {
          await client.post('/api/dialog/msg/sendtext', {
            dialog_id: dialogId,
            text,
            text_type: 'md',
          })
          return true
        }
      }
    }

    if (operatorToken) {
      const client = await makeClient(operatorToken)
      if (client) {
        await client.sendBotMessage({
          userid,
          text,
          bot_name: DEFAULT_BOT_NAME,
        })
        return true
      }
    }

    return false
  } catch (e) {
    console.error('[recruiting] notifyUser failed:', (e as Error).message)
    return false
  }
}

export async function syncUserBadge(
  userid: number,
  count: number,
): Promise<void> {
  const s = serverState()
  if (s.customBadgeSetter) {
    await s.customBadgeSetter(userid, count)
    return
  }

  const secret = process.env.APP_SECRET?.trim()
  if (!secret || !userid || userid <= 0) return
  try {
    const client = await makeClient('', { appid: appId(), secret })
    if (!client) return
    if (count > 0) {
      await client.setAppBadge(userid, { count, menuKey: 'home' })
    } else {
      await client.setAppBadge(userid, {
        count: 0,
        dot: false,
        menuKey: 'home',
      })
    }
  } catch (e) {
    console.error('[recruiting] syncUserBadge failed:', (e as Error).message)
  }
}

/** 构造 DooTask 聊天卡片内的 open-micro-app 深链按钮（直达候选人抽屉） */
export function buildOpenCandidateCard(
  candidateId: string | null | undefined,
  label: string,
): string {
  const id = appId()
  const cleanId = candidateId?.trim() ?? ''
  const query = cleanId ? { candidateId: cleanId } : { tab: 'candidates' }
  const encoded = JSON.stringify(query)
  return `> <div class="open-micro-app" data-app-id="${id}" data-app-key="home" data-app-query='${encoded}'>${label}</div>`
}

/** 拉取真实 DooTask 组织部门树并扁平化（服务端必须带 /api/ 前缀） */
export async function listContactsDepartments(
  token: string | null,
): Promise<Array<DepartmentLite>> {
  const custom = serverState().customDepartmentsFetcher
  if (custom) return custom(token)

  if (!token) {
    if (process.env.NODE_ENV !== 'production') {
      return [
        { id: 10, name: '研发中心', parentId: 0, level: 0 },
        { id: 20, name: '产品与设计部', parentId: 0, level: 0 },
        { id: 30, name: '商业化与增长部', parentId: 0, level: 0 },
        { id: 40, name: '人力与行政部', parentId: 0, level: 0 },
      ]
    }
    return []
  }

  try {
    const client = await makeClient(token)
    if (!client) return []
    type RawDept = {
      id?: number
      name?: string
      parent_id?: number
      level?: number
      children?: Array<RawDept>
    }
    const res = await client.get<{
      departments?: Array<RawDept>
      data?: { departments?: Array<RawDept> } | Array<RawDept>
    }>('/api/contacts/departments')

    const roots: Array<RawDept> = Array.isArray(res?.departments)
      ? res.departments
      : Array.isArray(
            (res?.data as { departments?: Array<RawDept> } | undefined)
              ?.departments,
          )
        ? (res.data as { departments: Array<RawDept> }).departments
        : Array.isArray(res?.data)
          ? (res.data as Array<RawDept>)
          : []

    const flat: Array<DepartmentLite> = []
    const walk = (nodes: Array<RawDept>, depth = 0) => {
      for (const n of nodes) {
        if (Number(n.id) > 0 && n.name) {
          flat.push({
            id: Number(n.id),
            name: String(n.name).trim(),
            parentId: Number(n.parent_id) || 0,
            level: typeof n.level === 'number' ? n.level : depth,
          })
        }
        if (Array.isArray(n.children) && n.children.length > 0) {
          walk(n.children, depth + 1)
        }
      }
    }
    walk(roots)
    return flat
  } catch (e) {
    console.error(
      '[recruiting] listContactsDepartments failed:',
      (e as Error).message,
    )
    return []
  }
}
