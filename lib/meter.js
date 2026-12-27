// dsh-ballast 的计量桥。
//
// 把 ctx.tokenMeter（按路由定价的逐条消息计量）与 ctx.sessions（活跃会话
// 查找）接起来。两个服务都是核心服务，绑定规则仍然成立：访问 ctx 服务的
// 方法必须在 ctx.inject 围栏内绑定，不能在 apply() 时解构——围栏决定这些
// 服务的生命周期覆盖绑定。
//
// ctx.tokenMeter 与 ctx.sessionQuery 的粒度约定：
//   - ctx.tokenMeter.measure(session) 返回 TokenMeasurement：
//     { logRevision, baseline, surfaceDeltaTokens, totalTokens, surfaceTokens,
//       nodes: [{ seq, tokens, heuristicTokens }] }
//   - measure() 仅宿主可用：token-meter 的 ./client 导出不包含
//     TokenMeter/TokenMeasurement/measure，DOM 插件无法复制这条路径。
//   - nodes[] 已经是当前 surface：先 'append'、后来被压缩 'replace' 折叠的
//     事件不在其中。不要从 events.filter(e => e.surfaceOp) 重建 surface，
//     那会显示已被遮蔽的行。
//   - nodes[] 索引当前 surface，不是原始日志：`seq` 是添加该节点的事件的
//     seq；压缩折叠一段 surface 后，存活条目仍指向创建它们的事件 seq。
//   - measure() 为完整日志定价，包含继承的前缀，所以分叉会话会以自己的名字
//     报告父会话的对话。切分点是 Session.inheritedEventCount，下面的结构
//     按它拆分合计。
//
// 持久化日志通过 ctx.sessionQuery 读取。两个纯会话状态字段保持同步读取：
// Session.seq 表示日志长度，Session.inheritedEventCount 表示分叉继承的前缀。
// 投影值通过 ctx.sessionProjections 的受支持读取面获取：活跃会话走
// getProjections(session, keys)，已存储会话走 getProjectionsFromCache(header, keys)。
//
// 已存储会话的真实计量走同一条路：`readSession` 取完整事件日志，在
// `ArraySessionData` 上构造一个只存在于本次调用栈的 Session，再交给同一个
// `ctx.tokenMeter.measure()`。`Session.fromData` 需要可写数据；数组数据只在
// 内存中保存这份副本并绑定宿主 `ctx.sessionData`，不进入 Session Store，也
// 不写入持久化存储。口径因此与活跃会话完全一致——同一段代码、同一套定价、
// 同一个 `shapeMeasurement`。损坏日志按单行失败上报，与 `top()` 的失败行
// 同一形状。

import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'
import { buildToolNameMap, chatIdentityOf, extractPreview, surfaceOpKind } from './preview.js'

/** 面板读取的投影键。 */
const PROJECTION_KEYS = ['tokenUsage', 'contextPressure', 'contextBreakdown']

/** 数据来源标识：活跃计量、缓存投影、按完整日志重新计量、不可用。 */
export const SOURCES = Object.freeze({
  live: 'live',
  cache: 'cache',
  remeasure: 'remeasure',
  unavailable: 'unavailable'
})

/**
 * 建立计量桥。两个必需服务都可用后 availability 才变成 'available'。
 */
export function createMeterBridge(ctx) {
  let meter = null
  let sessions = null
  let projections = null
  let query = null
  let persistence = null
  let sessionData = null
  let compaction = null
  let ready = false

  // cordis 把回调当作插件执行：回调收到派生出的 *scope*，服务挂在 scope 上
  // （scope.tokenMeter），不会作为位置参数传入。从第二个参数读取会得到
  // undefined，从而让只读路由在真实宿主上崩溃。
  ctx.inject(['tokenMeter', 'sessions'], (scope) => {
    const candidateMeter = scope.tokenMeter
    const candidateSessions = scope.sessions
    if (!candidateMeter || !candidateSessions) return
    // 声明可用之前先检查服务形状：绑定了没有 measure() 的 tokenMeter 的宿主，
    // 否则会让 availability() 变成 'available'，然后每个请求都失败。
    if (typeof candidateMeter.measure !== 'function') return
    if (typeof candidateSessions.list !== 'function' || typeof candidateSessions.get !== 'function') return
    if (!Array.isArray(candidateSessions.messageProjections)) return
    meter = candidateMeter
    sessions = candidateSessions
    ready = true
  })

  // 可选：没有投影注册表的宿主仍然得到核心面板。这一层与必需的
  // meter/sessions 围栏分开——把一个缺席的增强项放进那道围栏，会让受支持
  // 宿主上的核心面板一起下线。
  ctx.inject(['sessionProjections'], (scope) => {
    const candidate = scope.sessionProjections
    if (!candidate) return
    if (typeof candidate.getProjections !== 'function') return
    if (typeof candidate.getProjectionsFromCache !== 'function') return
    projections = candidate
  })

  // 精确的持久化日志读取：`readSession` 用于逐节点关联，`readTitleSnapshots`
  // 用于批量标题。两者在绑定时检查，形状不全的服务会让每次读取都变成
  // 被拒绝的 promise。
  ctx.inject(['sessionQuery'], (scope) => {
    const candidate = scope.sessionQuery
    if (!candidate) return
    if (typeof candidate.readSession !== 'function') return
    if (typeof candidate.readTitleSnapshots !== 'function') return
    query = candidate
  })

  // 已存储会话与为它作答的服务：投影缓存保存宿主已经折算好的数字，所以
  // 不读日志也能给已存储行定价。
  ctx.inject(['sessionPersistence'], (scope) => {
    if (scope.sessionPersistence) persistence = scope.sessionPersistence
  })
  ctx.inject(['sessionData'], (scope) => {
    const candidate = scope.sessionData
    if (!candidate) return
    if (typeof candidate.getState !== 'function') return
    if (typeof candidate.getStates !== 'function') return
    sessionData = candidate
  })

  // 自动压缩阈值只在宿主提供 BasicCompactionEngine 的解析后配置时才可读。
  // 其他压缩后端可以自由实现自己的策略，插件不猜测它的阈值。
  ctx.inject(['compaction'], (scope) => {
    const candidate = scope.compaction
    if (!candidate || typeof candidate !== 'object') return
    compaction = candidate
    if (typeof scope.on === 'function') {
      scope.on('dispose', () => {
        if (compaction === candidate) compaction = null
      })
    }
  })

  /**
   * 某个活跃会话的持久化日志；没有查询服务作答时返回 null。
   *
   * 返回的观察值就地使用，从不保存到 Session 上：缓存它会让完整事件序列以
   * 本插件的名义重新驻留内存，而 Session.snapshotEvents() 正是因为这一点
   * 被弃用。服务拒绝的日志不参与行关联，调用方渲染没有逐节点类型的计量
   * 结果，面板不因此失败。
   */
  async function readDurableLog(session) {
    if (!query || typeof query.readSession !== 'function') return null
    if (!session || session.id === undefined || session.id === null) return null
    try {
      const snapshot = await query.readSession(session.id)
      return snapshot && Array.isArray(snapshot.events) ? snapshot : null
    } catch {
      return null
    }
  }

  /**
   * 给定会话的持久化标题；查询服务完全无法作答时返回 null。
   *
   * 映射里只有服务读取并命名的行；读不到的行直接缺席，`null` 专指“没有
   * 服务或整批失败”——调用方对两者作同样处理，把该会话的标题槽留给 header 回退。
   */
  async function readTitles(sessionIds) {
    if (!query || typeof query.readTitleSnapshots !== 'function') return null
    if (sessionIds.length === 0) return new Map()
    let observations
    try {
      observations = await query.readTitleSnapshots(sessionIds)
    } catch (e) {
      // 整批读取失败，不是单行失败：记录下来，让持续的宿主故障可见，然后
      // 返回 null，交给 header 回退为各行取标题。面板仍可用，只是没有持久化
      // 标题路径。
      console.error('[dsh-ballast] readTitleSnapshots failed:', String((e && e.stack) || (e && e.message) || e))
      return null
    }
    if (!Array.isArray(observations)) return null
    const titles = new Map()
    for (const observation of observations) {
      // 单个会话读不到是那一行自己的事：在这里跳过，让 header 回退为它作答，
      // 列表其余部分保留服务已折算出的标题。
      if (!observation || observation.status !== 'fulfilled') continue
      const value = observation.value
      const session = value && value.session
      const title = value && value.title && typeof value.title.title === 'string' ? value.title.title.trim() : ''
      if (session && session.id !== undefined && title !== '') titles.set(String(session.id), title)
    }
    return titles
  }

  /**
   * 为日志自上次调用后增长过的会话填充标题缓存。
   *
   * `readTitleSnapshots` 从完整日志中折算标题，所以日志未变的会话不应重复
   * 读取——`derived` 里的修订号记录让空闲宿主的刷新不产生读取开销。
   *
   * 只缓存服务真正返回的标题。没有服务，或某行整批读取未成功时，槽位保持
   * 空，由 `resolveSessionTitle` 退回工作区目录名或会话 id。把退路写进缓存
   * 会让较差的答案在本进程余下的时间里固定下来。
   */
  async function loadTitles(live) {
    const pending = live.filter((session) => derivedRead(session, 'title') === undefined)
    if (pending.length === 0) return
    const titles = await readTitles(pending.map((session) => session.id))
    if (titles === null) return
    for (const session of pending) {
      const answer = titles.get(String(session.id))
      if (answer === undefined) continue
      derivedWrite(session, 'title', { title: answer, titleSource: 'title' })
    }
  }

  /** 已经由 `loadTitles` 覆盖的会话标题；尚未见过的会话退回 header。 */
  function titleOf(session) {
    const memoized = derivedRead(session, 'title')
    return memoized === undefined ? resolveSessionTitle(session) : memoized
  }

  function availability() {
    return ready ? 'available' : 'unavailable'
  }

  // ---- 已存储会话的真实计量 ----------------------------------------------
  //
  /**
   * 已存储会话能提供真实计量吗：需要查询服务读取完整日志，以及
   * `ctx.sessionData` 为隔离的数组数据提供状态绑定。
   *
   * 面板据此决定是否给已存储行渲染计量入口，所以这是一个能力判定，不是一次
   * 读取：这里不读任何日志。
   */
  function coldMeasureAvailability() {
    if (!ready || !query || typeof query.readSession !== 'function') return 'unavailable'
    return sessionData === null ? 'unavailable' : 'available'
  }

  /**
   * 为一个已存储会话在内存里造一个隔离 Session，供宿主的计量器定价。
   *
   * `Session.fromData` 需要可写数据，所以用 `ArraySessionData` 接管快照副本；
   * 它只在内存里接受 Session 构造期间的恢复标记，不调用持久化服务，也不进入
   * `ctx.sessions`。这份数据与 Session 随本次调用结束一起被回收。
   */
  function buildDetachedSession(sessionId, snapshot) {
    if (!snapshot || !Array.isArray(snapshot.events)) {
      throw new Error('stored log has no events')
    }
    if (!snapshot.session || typeof snapshot.session.id !== 'string') {
      throw new Error('stored log has no session header')
    }
    if (snapshot.session.id !== sessionId) {
      throw new Error('stored log header does not match session id')
    }
    if (!Number.isInteger(snapshot.inheritedEventCount) || snapshot.inheritedEventCount < 0) {
      throw new Error('stored log has no valid inherited event count')
    }
    const data = new ArraySessionData({
      header: snapshot.session,
      inheritedEventCount: snapshot.inheritedEventCount,
      events: [...snapshot.events]
    }, sessionData)
    return Session.fromData(data, {
      mode: 'restore',
      projections: sessions.messageProjections
    })
  }

  /**
   * 计量一个已存储会话。
   *
   * 与 `top()` 同样的形状：成功交回一行，失败进 `failures`。完整事件日志会在
   * 内存里停留到这次调用结束——这比投影缓存贵一个量级，所以由调用方按需触发，
   * 并在这里串行执行，不让多个会话的完整日志同时驻留。
   *
   * 游离 Session 与日志的引用只活在这个函数的栈上：返回时它们就不可达，
   * 计量器与投影状态按对象身份存放在 WeakMap 里，随之可回收。
   */
  async function measureStored(sessionId) {
    const snapshot = await query.readSession(sessionId)
    const session = buildDetachedSession(sessionId, snapshot)
    // 整理行放在围栏内：格式错误的计量结果与损坏日志属于同一类失败，两者都
    // 不能掩盖宿主上的其余会话。
    const measurement = shapeMeasurement(meter.measure(session), session, snapshot)
    const overview = readProjectionOverview(projections, session, { compaction, events: snapshot.events })
    return {
      measurement,
      projections: overview,
      projectionSource: overview === null ? SOURCES.unavailable : SOURCES.remeasure
    }
  }

  /**
   * 活跃会话，日志最大的在前。
   *
   * 异步是因为持久化标题读取是异步的：一次批量 `readTitleSnapshots` 观察值
   * 覆盖所有自上次调用后日志增长的会话，缓存让没有变化的刷新不产生开销。
   */
  async function listSessions() {
    if (!ready) return []
    const live = sessions.list()
    await loadTitles(live)
    const listed = live.map((session) => {
      const eventCount = eventCountOf(session)
      const inherited = inheritedEventCountOf(session)
      return {
        sessionId: session.id,
        // 新建的会话可能在事件日志初始化之前就可见（DSH alpha）。把这种
        // 生命周期状态当作空日志。
        eventCount,
        // 分叉继承的前缀属于父会话的对话，所以列表同时给出两个数字，而不是
        // 用一个数字把这部分悄悄算到子会话头上。
        ownEventCount: inherited === null ? null : Math.max(0, eventCount - inherited),
        inheritedEventCount: inherited,
        ...titleOf(session)
      }
    })
    listed.sort((a, b) => b.eventCount - a.eventCount)
    return listed
  }

  /**
   * 计量一个活跃会话并整理成面板行。
   * 错误以 { ok, code } 形状返回，客户端据此渲染三态：'unavailable'（服务
   * 未注入）、'no_live_session'（已结束或属于另一个宿主）、'measure_failed'
   * （measure() 在损坏的日志上抛出）。
   */
  async function measure(sessionId) {
    if (!ready) return { ok: false, code: 'unavailable' }
    const session = sessions.get(sessionId)
    if (!session) return { ok: false, code: 'no_live_session' }
    // measure() 在日志损坏和 step 事件不匹配时抛出——只读面板应把它报告为
    // 单个会话失败，而不是 500。整理行读取同一份计量结果，所以放在同一个
    // 围栏里：格式错误的节点列表属于同一类失败，不能让异常逃逸。
    try {
      const m = meter.measure(session)
      await loadTitles([session])
      // 持久化日志只读一次并向下传递：整理行需要它做逐节点关联和分叉切分，
      // 查询服务作答之后，两者都不应再使用已弃用的同步读取。
      const log = await readDurableLog(session)
      const overview = readProjectionOverview(projections, session, { compaction, events: log && log.events })
      return {
        ok: true,
        sessionId,
        source: SOURCES.live,
        ...titleOf(session),
        measurement: shapeMeasurement(m, session, log),
        projections: overview,
        projectionSource: overview === null ? SOURCES.unavailable : SOURCES.live
      }
    } catch (e) {
      return { ok: false, code: 'measure_failed', error: String((e && e.message) || e) }
    }
  }

  /**
   * 所有活跃会话中最重的节点——面板的跨会话形式，逐会话看不出的问题在这里
   * 能得到回答。
   *
   * 不并入 listSessions：它会计量每个活跃会话，成本因此保持为按需触发，
   * 不会落到下拉列表上。
   */
  async function top(limit) {
    if (!ready) return { ok: false, code: 'unavailable' }
    const live = sessions.list()
    await loadTitles(live)
    const entries = []
    const failures = []
    for (const session of live) {
      let measurement
      try {
        // 整理行放在围栏内：格式错误的计量结果与损坏日志属于同一类失败，
        // 两者都不能掩盖宿主上的其余会话。
        const log = await readDurableLog(session)
        measurement = shapeMeasurement(meter.measure(session), session, log)
      } catch (e) {
        // 一个损坏的日志不能掩盖宿主上的其余会话。
        failures.push({ sessionId: session.id, error: String((e && e.message) || e) })
        continue
      }
      entries.push({
        sessionId: session.id,
        ...titleOf(session),
        surfaceTokens: measurement.surfaceTokens,
        nodeCount: measurement.nodeCount,
        shadowPricing: measurement.shadowPricing,
        fork: measurement.fork,
        rows: measurement.rows.slice(0, limit)
      })
    }
    // 按每个会话承载的最重条目排序。
    const heaviest = (entry) => (entry.rows.length && entry.rows[0].tokens !== null ? entry.rows[0].tokens : -1)
    entries.sort((a, b) => heaviest(b) - heaviest(a) || a.sessionId.localeCompare(b.sessionId))
    return { ok: true, source: SOURCES.live, limit, sessions: entries, failedCount: failures.length, failures }
  }

  /**
   * 没有活跃 Agent 的已存储会话，附带投影缓存已经折算好的 token 数字。
   *
   * token 数字来自缓存而不是日志读取，所以一行的新鲜度截至该会话最后一次
   * 写入——对一个用户正在浏览的列表来说，这个取舍比一个即将据以行动的数字
   * 更合适。标题是缓存回答不了的一列，来自下面的批量观察。
   *
   * 按存储字节数降序：这个列表回答的是哪些会话占着磁盘，从未在本进程运行
   * 过的会话，本宿主没有比自身大小更可信的排序依据。
   */
  async function coldSessions() {
    if (!ready || !persistence || typeof persistence.list !== 'function') {
      return { availability: 'unavailable', sessions: [] }
    }
    let stored
    try {
      stored = await persistence.list()
    } catch {
      // 后端无法列表不是让活跃面板失败的理由，但存储部分必须报告读不到：
      // 空列表是关于数据目录的陈述，这里不是。
      return { availability: 'unavailable', sessions: [] }
    }
    if (!Array.isArray(stored) || stored.length === 0) return { availability: 'available', sessions: [] }
    const liveIds = new Set(sessions.list().map((session) => String(session.id)))
    const kept = []
    for (const snapshot of stored) {
      const header = snapshot && snapshot.header
      if (!header || typeof header.id !== 'string') continue
      // 活跃会话在面板里已有自己的条目；再列一次会把同一段对话报告成
      // 两个会话。
      if (liveIds.has(header.id)) continue
      kept.push({ snapshot, header, sessionId: header.id })
    }
    // 整个列表用一次批量标题观察，而不是每行读一次：已存储会话没有 Session
    // 对象，日志里的标题只能通过查询服务取得。
    const titles = await readTitles(kept.map((entry) => entry.sessionId))
    const rows = kept.map(({ snapshot, header, sessionId }) => {
      const title = titles === null ? undefined : titles.get(sessionId)
      const overview = cachedProjectionOverview(projections, header, compaction)
      return {
        sessionId,
        ...(title !== undefined ? { title, titleSource: 'title' } : fallbackTitle(sessionId, header)),
        sizeBytes: sizeBytesOf(snapshot),
        eventCount: eventCountOfSnapshot(snapshot),
        revision: Number.isInteger(snapshot.revision) && snapshot.revision >= 0 ? snapshot.revision : null,
        projections: overview,
        projectionSource: overview === null ? SOURCES.unavailable : SOURCES.cache
      }
    })
    rows.sort((a, b) => compareDesc(a.sizeBytes, b.sizeBytes) || compareDesc(a.eventCount, b.eventCount) || a.sessionId.localeCompare(b.sessionId))
    return { availability: 'available', sessions: rows }
  }

  /**
   * 按需计量若干个已存储会话，一次一个。
   *
   * 串行是刻意的：每次计量都把一份完整事件日志读进内存，多个会话并行会让这些
   * 日志同时驻留，并发峰值随会话数量翻倍。逐个测量让峰值保持在一次读取的量级。
   *
   * 结果与 `top()` 同一形状：成功的行、失败的行、失败计数。日志损坏是那一行
   * 自己的事（`Session.fromData` 与 `measure()` 都会抛出），不能让整个列表挂掉。
   */
  async function coldMeasure(sessionIds) {
    if (!ready || !query || typeof query.readSession !== 'function' || sessionData === null) {
      return { ok: false, code: 'unavailable' }
    }
    const measured = []
    const failures = []
    for (const sessionId of sessionIds) {
      try {
        measured.push({
          sessionId,
          source: SOURCES.remeasure,
          ...(await measureStored(sessionId))
        })
      } catch (e) {
        failures.push({ sessionId, error: String((e && e.message) || e) })
      }
    }
    return { ok: true, sessions: measured, failedCount: failures.length, failures }
  }

  return { availability, listSessions, measure, top, coldSessions, coldMeasure, coldMeasureAvailability }
}

/** 后端报告时，返回存储产物的字节数。 */
function sizeBytesOf(snapshot) {
  const bytes = snapshot && snapshot.sizeBytes
  return Number.isInteger(bytes) && bytes >= 0 ? bytes : null
}

/** 已存储日志长度；无法低成本统计的后端会省略该字段。 */
function eventCountOfSnapshot(snapshot) {
  const count = snapshot && snapshot.eventCount
  return Number.isInteger(count) && count >= 0 ? count : null
}

/**
 * 比较两个可选数字，最大在前，未知最后。
 *
 * 后端没有报告大小不等于大小为零，所以也不能按零排序：`null - null` 是 0，
 * 会把顺序交给运气。
 */
function compareDesc(left, right) {
  if (left === right) return 0
  if (left === null) return 1
  if (right === null) return -1
  return right - left
}

/**
 * 为已存储会话折算 token 数字，使用与活跃路径相同的转换器，所以格式错误的
 * 缓存值与活跃会话一样退化为 `null`。缓存没有该会话的行，或头部生命周期
 * 不匹配时，不返回任何概览。
 */
function cachedProjectionOverview(registry, header, compaction = null) {
  if (!registry || typeof registry.getProjectionsFromCache !== 'function' || !header) return null
  try {
    const snapshot = registry.getProjectionsFromCache(header, PROJECTION_KEYS)
    if (!snapshot || 'error' in snapshot) return null
    return withCompactionThreshold(projectionOverview(snapshot.values), compaction, null)
  } catch {
    return null
  }
}

/**
 * 派生结果缓存，按会话存放。
 *
 * 每次刷新下拉列表都会为每个活跃会话索取标题，`measure` 还要工具名映射，
 * 两者都来自完整日志。core/session 保证 seq 连续且只追加，所以事件数量是
 * 一个可靠的修订号：日志没有增长，由它派生的结果就没有变化。
 *
 * 每个会话为每种派生结果保留一个槽位——共用一个槽位会把上一次派生结果交给
 * 调用方。这里只缓存这些小型派生结果，日志观察值从不存放在此。
 */
const derived = new WeakMap()

function memoizable(session) {
  return !!session && (typeof session === 'object' || typeof session === 'function')
}

/** 日志长度。Session 通过公开的 seq 字段报告已提交事件数。 */
function eventCountOf(session) {
  if (!Number.isInteger(session && session.seq) || session.seq < 0) {
    throw new Error('session has no valid seq')
  }
  return session.seq
}

/**
 * 分叉继承的前缀长度。
 *
 * 分叉会话的持久化日志以父会话已经写下的前缀开头，按整份日志计数会把父
 * 会话的对话算到子会话头上。`Session.inheritedEventCount` 是公开的会话状态，
 * 也是唯一的精确来源；头部只记录是否存在这样一段前缀，所以这里读取它，
 * 不从 `isSeeded` 推断。
 */
function inheritedEventCountOf(session) {
  const inherited = session && session.inheritedEventCount
  return Number.isInteger(inherited) && inherited >= 0 ? inherited : null
}

function derivedRead(session, key) {
  if (!memoizable(session)) return undefined
  const slots = derived.get(session)
  if (!slots || slots.revision !== eventCountOf(session)) return undefined
  return slots.values.get(key)
}

function derivedWrite(session, key, value) {
  if (!memoizable(session)) return value
  const revision = eventCountOf(session)
  let slots = derived.get(session)
  if (!slots || slots.revision !== revision) {
    slots = { revision, values: new Map() }
    derived.set(session, slots)
  }
  slots.values.set(key, value)
  return value
}

function derive(session, key, compute) {
  const cached = derivedRead(session, key)
  return cached === undefined ? derivedWrite(session, key, compute()) : cached
}

/**
 * 标题由 sessionQuery 的 `readTitleSnapshots` 从完整日志读取。查询服务未
 * 作答时，只使用持久化头部里的工作区目录名，再退回原始 id。
 */
export function resolveSessionTitle(session) {
  return fallbackTitle(session && session.id, session && session.header)
}

/**
 * Web UI 在持久化标题之下的回退链：工作区目录名，然后原始 id。活跃路径与
 * 存储路径共用，区别只在于 cwd 来自 `Session` 还是解码后的头部。
 */
function fallbackTitle(sessionId, header) {
  const base = workspaceBasename(header && header.cwd)
  if (base) return { title: base, titleSource: 'cwd' }
  return { title: String(sessionId === undefined || sessionId === null ? '' : sessionId), titleSource: 'id' }
}

/** cwd 的最后一段，兼容 POSIX 与 Windows 分隔符。 */
export function workspaceBasename(cwd) {
  if (typeof cwd !== 'string') return ''
  const trimmed = cwd.replace(/[\\/]+$/, '')
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  const base = index < 0 ? trimmed : trimmed.slice(index + 1)
  // 'C:' 与 '' 是根，不是名字：交给调用方回退到 id。
  if (base === '' || /^[a-zA-Z]:$/.test(base)) return ''
  return base
}

/**
 * 把 TokenMeasurement 整理成面板行：最重的在前，每行关联持久化事件的
 * type/time/preview，并显式给出路由价与启发式影子价之间的差值。
 *
 * `log` 是查询服务作答时经过校验的观察值；缺席时行仍列出 token 数，但
 * 没有事件类型、时间与摘要可关联，相关字段保持 null。
 */
export function shapeMeasurement(m, session, log) {
  const events = log && Array.isArray(log.events) ? log.events : []
  const bySeq = log && Array.isArray(log.events) ? new Map(events.map((event) => [event.seq, event])) : null
  const eventAtSeq = (seq) => (bySeq ? bySeq.get(seq) : undefined)
  const toolNames = bySeq ? derive(session, 'toolNames', () => buildToolNameMap(events)) : new Map()
  const summaries = compactionSummaryMap(events)
  const prunes = pruneMap(events)
  const inheritedEventCount = inheritedEventCountOf(session)
  const eventCount = eventCountOf(session)
  const positionBySeq = new Map(m.nodes.map((node, position) => [node.seq, position]))
  const checkpointRows = []
  const rows = m.nodes.map((node, position) => {
    const event = eventAtSeq(node.seq)
    const price = Number(node.tokens)
    // 价格缺席或不是数字，不等于测得的 0：0 是宿主真实报告过的价格。用 null
    // 承载可以把它排除在所有合计之外，`fmt` 会把它显示为破折号。
    const tokens = Number.isFinite(price) ? price : null
    // 宿主没有按路由定价的节点不带影子价。把缺席字段强制成 0 会把每一行都
    // 报告为路由定价且 delta === tokens，那是捏造的信号，不是计量结果。
    const shadow = Number(node.heuristicTokens)
    const priced = Number.isFinite(shadow)
    const comparable = priced && tokens !== null
    const preview = event ? extractPreview(event, toolNames) : null
    const checkpoint = checkpointOf(event, preview, summaries)
    const pruned = prunes.get(node.seq) || null
    const row = {
      seq: node.seq,
      tokens,
      heuristicTokens: priced ? shadow : null,
      priceDelta: comparable ? tokens - shadow : null,
      // 路由适配器只在节点声明了图片定价时重新定价，所以任何非零差值都是
      // 真实信号，不是舍入噪声。
      routePriced: comparable ? tokens !== shadow : null,
      type: event ? event.type : null,
      time: event ? event.time : null,
      surfaceOp: event ? surfaceOpKind(event) : null,
      preview,
      // 聊天窗口用什么身份定位这一条。事件缺失或读不出身份时是 null，面板
      // 因此不渲染定位入口，而不是渲染一个点了没有反应的按钮。
      chat: event ? chatIdentityOf(event) : null,
      inherited: inheritedEventCount !== null && node.seq < inheritedEventCount,
      checkpoint,
      pruned,
      retainedAfterCheckpoint: false
    }
    if (checkpoint) checkpointRows.push({ row, position })
    return row
  })

  // 最近一个检查点之后仍在 surface 上的工具结果，就是这次压缩保留下来的
  // 未应答工具结果。标记它们比只在顶部给一个总数更容易核对。
  let retainedToolResults = null
  if (checkpointRows.length > 0) {
    const latest = checkpointRows[checkpointRows.length - 1]
    const retainedRows = rows.filter((row) =>
      positionBySeq.get(row.seq) > latest.position && row.type === 'tool/result')
    for (const row of retainedRows) row.retainedAfterCheckpoint = true
    const retained = summarizeRows(retainedRows)
    retainedToolResults = { checkpointSeq: latest.row.seq, ...retained }
  }

  const prunedRows = rows.filter((row) => row.pruned !== null)
  const prunedToolResults = prunedRows.length > 0
    ? {
        ...summarizeRows(prunedRows),
        shadowedTokens: sumOptionalFinite(prunedRows.map((row) => row.pruned.shadowedTokens))
      }
    : null
  const compaction = checkpointRows.length > 0 || prunedToolResults !== null
    ? {
        checkpoints: checkpointRows.map(({ row }) => ({ seq: row.seq, tokens: row.tokens, ...row.checkpoint })),
        retainedToolResults,
        prunedToolResults
      }
    : null

  const fork = inheritedEventCount === null
    ? null
    : forkSummary(rows, eventCount, inheritedEventCount)

  // 最重的在前：面板的全部意义就是找出可以卸下的压舱物。没有价格的行排在
  // 最后，比较器不能对 null 做减法——返回 NaN 会让排序顺序未定义。
  const weight = (row) => (row.tokens === null ? -1 : row.tokens)
  rows.sort((a, b) => weight(b) - weight(a) || a.seq - b.seq)
  const pricedRows = rows.reduce((n, row) => n + (row.heuristicTokens === null ? 0 : 1), 0)
  return {
    logRevision: m.logRevision,
    baseline: m.baseline,
    surfaceDeltaTokens: m.surfaceDeltaTokens,
    totalTokens: m.totalTokens,
    surfaceTokens: m.surfaceTokens,
    eventCount,
    nodeCount: m.nodes.length,
    // 从载荷推导，不依赖版本字符串：空 surface 无法区分两种宿主形状，所以
    // 报告 'unknown'。
    shadowPricing: rows.length === 0 ? 'unknown'
      : pricedRows === 0 ? 'absent'
      : pricedRows === rows.length ? 'available'
      : 'partial',
    routePricedCount: rows.reduce((n, row) => n + (row.routePriced ? 1 : 0), 0),
    unpricedCount: rows.length - rows.reduce((n, row) => n + (row.tokens === null ? 0 : 1), 0),
    byType: summarizeTypes(rows),
    fork,
    compaction,
    rows
  }
}

/** 把 compaction/summary 事件按 compactionId 建索引。 */
function compactionSummaryMap(events) {
  const summaries = new Map()
  for (const event of events) {
    if (!event || event.type !== 'compaction/summary') continue
    const id = event.data && event.data.compactionId
    if (typeof id !== 'string' || id === '') continue
    summaries.set(id, event)
  }
  return summaries
}

/**
 * 把每个 `compaction/prune` 与紧随其后的工具结果替换配对。DSH 0.4 把这两个
 * 事件的相邻关系写进了协议：前者的 shadow price 描述后者替换掉的区间。
 */
function pruneMap(events) {
  const pruned = new Map()
  for (let index = 1; index < events.length; index += 1) {
    const previous = events[index - 1]
    const current = events[index]
    if (!previous || previous.type !== 'compaction/prune') continue
    if (!current || current.type !== 'tool/result') continue
    if (!current.surfaceOp || current.surfaceOp.op !== 'replace') continue
    const data = previous.data || {}
    pruned.set(current.seq, {
      shadowedTokens: tokenCount(data.shadowedTokenCount),
      shadowedNodeCount: Array.isArray(data.shadowedSeqs) ? data.shadowedSeqs.length : null
    })
  }
  return pruned
}

function checkpointOf(event, preview, summaries) {
  if (!event || event.type !== 'user/message' || !event.data) return null
  const source = event.data.source
  if (!source || source.kind !== 'compact-checkpoint') return null
  const compactionId = typeof source.compactionId === 'string' ? source.compactionId : null
  const summaryEvent = compactionId === null ? undefined : summaries.get(compactionId)
  const data = summaryEvent && summaryEvent.data ? summaryEvent.data : null
  return {
    compactionId,
    summarySeq: summaryEvent ? summaryEvent.seq : null,
    provider: data && typeof data.provider === 'string' ? data.provider : null,
    model: data && typeof data.model === 'string' ? data.model : null,
    shadowedTokens: data ? tokenCount(data.shadowedTokenCount) : null,
    shadowedNodeCount: data && Array.isArray(data.shadowedSeqs) ? data.shadowedSeqs.length : null,
    omittedNodeCount: data ? (Array.isArray(data.omittedSeqs) ? data.omittedSeqs.length : 0) : null,
    maxTokens: data ? tokenCount(data.maxTokens) : null,
    usage: data ? compactionUsageOf(data.usage) : null,
    toolResultLimits: data ? toolResultLimitsOf(data.toolResultLimits) : null,
    hasRecentMessages: !!(preview && preview.recentMessages === true)
  }
}

function compactionUsageOf(value) {
  if (!value || typeof value !== 'object') return null
  const usage = {}
  for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'totalTokens']) {
    const count = tokenCount(value[key])
    if (count !== null) usage[key] = count
  }
  return Object.keys(usage).length > 0 ? usage : null
}

function toolResultLimitsOf(value) {
  if (!value || typeof value !== 'object') return null
  const limits = {}
  for (const key of ['thresholdChars', 'headChars', 'tailChars']) {
    const count = tokenCount(value[key])
    if (count === null) return null
    limits[key] = count
  }
  return limits
}

function sumFinite(values) {
  return values.reduce((sum, value) => sum + (typeof value === 'number' && Number.isFinite(value) ? value : 0), 0)
}

function sumOptionalFinite(values) {
  let total = 0
  let count = 0
  for (const value of values) {
    if (typeof value !== 'number' || !Number.isFinite(value)) continue
    total += value
    count += 1
  }
  return count > 0 ? total : null
}

function summarizeRows(rows) {
  return {
    count: rows.length,
    tokens: sumFinite(rows.map((row) => row.tokens)),
    unpricedCount: rows.filter((row) => row.tokens === null).length
  }
}

function forkSummary(rows, eventCount, inheritedEventCount) {
  const inherited = summarizeRows(rows.filter((row) => row.inherited))
  const own = summarizeRows(rows.filter((row) => !row.inherited))
  return {
    inheritedEventCount,
    ownEventCount: Math.max(0, eventCount - inheritedEventCount),
    inheritedNodeCount: inherited.count,
    inheritedTokens: inherited.tokens,
    inheritedUnpricedCount: inherited.unpricedCount,
    ownNodeCount: own.count,
    ownTokens: own.tokens,
    ownUnpricedCount: own.unpricedCount
  }
}

/**
 * 可选的投影摘要。只有文档化的数字字段跨越路由；格式错误或不可用的投影
 * 服务退化为 `null`，不影响独立可用的逐消息计量。
 */
export function readProjectionOverview(registry, session, { compaction = null, events = null } = {}) {
  if (!registry || typeof registry.getProjections !== 'function') return null
  try {
    const snapshot = registry.getProjections(session, PROJECTION_KEYS)
    if (!snapshot || 'error' in snapshot) return null
    return withCompactionThreshold(projectionOverview(snapshot.values), compaction, events)
  } catch {
    return null
  }
}

/**
 * 从宿主的已解析压缩配置和当前窗口计算自动压缩阈值。
 *
 * 只有 BasicCompactionEngine 的公开服务形状、`auto: true`、完整数字配置、
 * 已记录的路由窗口，以及匹配当前 request/context 路由的模型策略都成立时才
 * 返回。模型策略存在而当前路由缺失时保持缺席，不把默认策略套到未知模型上。
 */
export function compactionThresholdOf(compaction, pressure, events) {
  if (!compaction || typeof compaction !== 'object') return null
  if (typeof compaction.compactIfNeeded !== 'function' || typeof compaction.compactNow !== 'function') return null
  const config = compaction.config
  if (!config || typeof config !== 'object' || config.auto !== true) return null
  const contextWindow = pressure && pressure.contextWindow
  if (!Number.isInteger(contextWindow) || contextWindow <= 0) return null
  const policies = config.modelPolicies
  if (!Array.isArray(policies)) return null

  let thresholdRatio = config.thresholdRatio
  let headroomTokens = config.headroomTokens
  if (policies.length > 0) {
    const route = latestContextRoute(events)
    if (route === null) return null
    const override = policies.find((policy) =>
      policy && policy.provider === route.provider && policy.model === route.model)
    if (override) {
      if (override.thresholdRatio !== undefined) thresholdRatio = override.thresholdRatio
      if (override.headroomTokens !== undefined) headroomTokens = override.headroomTokens
    }
  }

  if (!(typeof thresholdRatio === 'number' && Number.isFinite(thresholdRatio)
    && thresholdRatio > 0 && thresholdRatio <= 1)) return null
  if (!Number.isInteger(headroomTokens) || headroomTokens < 0) return null
  const pressureBudget = contextWindow - headroomTokens
  if (pressureBudget <= 0) return null
  const tokens = Math.floor(Math.min(contextWindow * thresholdRatio, pressureBudget))
  if (!Number.isInteger(tokens) || tokens <= 0) return null
  return { tokens, ratio: thresholdRatio, headroomTokens }
}

function latestContextRoute(events) {
  if (!Array.isArray(events)) return null
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (!event || event.type !== 'request/context' || !event.data) continue
    const { provider, model } = event.data
    if (typeof provider === 'string' && provider !== ''
      && typeof model === 'string' && model !== '') {
      return { provider, model }
    }
  }
  return null
}

function withCompactionThreshold(overview, compaction, events) {
  if (!overview) return null
  const threshold = compactionThresholdOf(compaction, overview.contextPressure, events)
  return threshold === null ? overview : { ...overview, compactionThreshold: threshold }
}

/**
 * 三个文档化的投影数字；一个都读不到时返回 null。活跃注册表与已存储会话
 * 缓存共用它，两条路径因此使用相同的转换器和相同的缺席规则。
 */
function projectionOverview(values) {
  const source = values && typeof values === 'object' ? values : {}
  const overview = {
    tokenUsage: tokenUsageOf(source.tokenUsage),
    contextPressure: contextPressureOf(source.contextPressure),
    contextBreakdown: contextBreakdownOf(source.contextBreakdown)
  }
  return Object.values(overview).some((value) => value !== null) ? overview : null
}

function tokenCount(value) {
  return Number.isInteger(value) && value >= 0 ? value : null
}

function tokenUsageOf(value) {
  if (!value || typeof value !== 'object') return null
  const keys = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
  const entries = keys.map((key) => [key, tokenCount(value[key])])
  return entries.every(([, count]) => count !== null) ? Object.fromEntries(entries) : null
}

function contextPressureOf(value) {
  if (!value || typeof value !== 'object') return null
  const output = {}
  for (const key of ['pressureTokens', 'projectedTokens', 'contextWindow']) {
    const count = tokenCount(value[key])
    if (count !== null && (key !== 'contextWindow' || count > 0)) output[key] = count
  }
  return Object.keys(output).length ? output : null
}

function contextBreakdownOf(value) {
  if (!value || typeof value !== 'object') return null
  const keys = ['systemTokens', 'toolsTokens', 'messageTokens']
  const entries = keys.map((key) => [key, tokenCount(value[key])])
  return entries.every(([, count]) => count !== null) ? Object.fromEntries(entries) : null
}

/**
 * 计量后 surface 的按类型占比，在宿主侧聚合：规则只写一次，而它依赖的
 * 有值/零值界限只存在于边界这一侧。
 *
 * `total` 是所有带数字的行的合计，占比以它为分母——刻意不用
 * `surfaceTokens`，面板不能悄悄按宿主数字重新归一化。
 */
export function summarizeTypes(rows) {
  const groups = new Map()
  let total = 0
  for (const row of rows) {
    const key = row.type === null ? 'unknown' : row.type
    let group = groups.get(key)
    if (!group) {
      group = { type: row.type, count: 0, tokens: 0 }
      groups.set(key, group)
    }
    group.count += 1
    if (row.tokens !== null) {
      group.tokens += row.tokens
      total += row.tokens
    }
  }
  const types = Array.from(groups.values())
    .map((group) => ({ ...group, share: total > 0 ? group.tokens / total : 0 }))
    .sort((a, b) => b.tokens - a.tokens || b.count - a.count || String(a.type).localeCompare(String(b.type)))
  return { total, types }
}
