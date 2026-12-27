# 更新日志

Release notes 由对应版本段生成；最新版本在前。
英文版见 [CHANGELOG.en.md](CHANGELOG.en.md)。

## 0.7.0 - 2026-12-27

### 新增

- 当前会话显示压缩检查点与摘要，检查点行标明近期消息或工具调用摘录，并列出被折叠节点数与原 token 数。
- 显示最近检查点之后保留的工具结果，以及经 `compaction/prune` 裁剪的工具结果和替换前 token 数。
- fork 会话分别显示继承与自有事件、surface 节点和 token 数。
- 上下文压力同时显示最近 provider 请求与下次请求预计用量，并显示可用的自动压缩阈值和剩余量。

### 变更

- 最低支持版本提高到 DSH `0.4.0-rc.1`，认证服务注入迁移到 `connection:authentication`。
- 自动压缩阈值只在宿主 `compaction` 服务提供已解析配置、当前路由窗口和匹配策略时显示，不套用插件内置默认值。

### 维护

- 兼容矩阵只验证 `0.4.0-rc.1`，在 Windows 与 Linux 各启动一次真实宿主。
- `dsh-mini-utility-dock` 升至 `0.9.0` 并同步全部共享片段。

## 0.6.0 - 2026-12-27

### 变更

- 最低支持版本提高到 DSH `0.3.0-rc.1`；浏览器请求通过 `Connection.admit` 校验。
- 活跃会话投影由 `getProjections(session, keys)` 读取，已存储行投影由 `getProjectionsFromCache(header, keys)` 读取；面板将数值标为实时、缓存、重新计量或不可用。
- 已存储会话在隔离的 `ArraySessionData` 上通过 `Session.fromData` 恢复，再交给同一个 `ctx.tokenMeter.measure()`。历史日志不进入会话 Store，也不写入存储。

### 维护

- 兼容矩阵覆盖 `0.3.0-rc.1` 与 `0.3.0-rc.5`，在 Windows 和 Linux 各验证一次真实宿主。
- `dsh-mini-utility-dock` 升至 `0.8.2` 并同步全部共享片段；启动器适配 DSH 0.3 的侧边栏抽屉与折叠布局，并补齐菜单键盘导航。

## 0.5.0 - 2026-10-19

### 新增

- 当前会话的每一行带一个定位按钮，点击后聊天窗口滚动到那一条并高亮。按钮只在聊天窗口显示的就是被测会话时出现。
- 定位读取聊天窗口 DOM 上的内部属性，不是公开接口。宿主不再提供这些属性时按钮不出现，点击也只滚动到同一个 turn 内的第一条；面板其余部分不受影响。
- 已存储会话的每一行带一个计量按钮：读取该会话的完整事件日志，按活跃会话的同一口径给出 surface 总量与条目数，取代投影缓存里可能已过期的数字。列出会话不读日志，计量由用户逐行触发，一次一个会话。
- 该计量需要 `ctx.sessionQuery` 与宿主进程内可解析的 `@deepseek-ai/dsh-session`；两者任一缺席时该行不出现入口。损坏的日志在它那一行显示为失败，其余行不受影响，单次请求最多计量 20 个会话。

## 0.4.1 - 2026-10-19

### 维护

- 兼容矩阵覆盖 `0.2.1-rc.2`：Windows 与 Linux 各启动一次真实宿主，断言与既有版本相同的 measurement 契约。本插件读取的宿主服务面在该版本线上未变。
- 平台与兼容性章节写明 DSH Desktop 同样受支持：Desktop 是同一 web 应用的 Electron 外壳，共用 `webServer`、客户端席位、launcher 与 `DSH_HOME`。

## 0.4.0 - 2026-09-30

### 变更

- 面板头部标明数据来自哪个宿主进程（PID 与端口），会话计数同时写明只统计该进程内活着的会话。
- 面板打开期间按启动器图标只作用于启动器，面板保持打开。
- 「宿主」视图在 live 会话之外列出已存储但没有 live agent 的会话，按占盘大小排序，并给出各自缓存里的上下文压力；这一半的日志条数、字节数与 revision 来自 `sessionPersistence.list()`，token 数字来自 `sessionProjectionCache.cachedSnapshot()`，标题来自一次批量日志读取。宿主读不到数据目录时该视图说明这一点，不把它显示成没有已存储会话。

### 维护

- 会话日志与标题改由 `ctx.sessionQuery` 读取（`readSession` / `readTitleSnapshots`），不再调用已废弃的 `Session.eventAt()` 与 `Session.snapshotEvents()`；日志长度与继承前缀仍用 `Session.seq` 与 `Session.inheritedEventCount` 这两个未废弃的同步访问面。

## 0.3.6 - 2026-09-29

### 维护

- 无行为变更：客户端测试改在宿主实际使用的 `react` 18 与 `react-dom/client` 上渲染，DOM 由 `happy-dom` 提供，断言与用例数量不变；`lib/` 与 `test/` 中的说明文字描述当前行为。

## 0.3.5 - 2026-09-29

### 变更

- README 首段写明与内置上下文显示的分工：逐条归因、最重条目与跨 live session 比较由本插件提供。

### 维护

- 兼容性验证覆盖 `0.2.0-rc.1`：Windows 与 Linux 各执行一次真实 boot。

## 0.3.4 - 2026-09-29

### 变更

- `CHANGELOG.md`、`CHANGELOG.en.md`、`RELEASING.md` 移入 `docs/`，仓库根目录保留两份 README、`LICENSE`、`AGENTS.md` 与 `CLAUDE.md`；npm 包内的两份 CHANGELOG 按新路径发布。

### 维护

- `dsh-mini-utility-dock` 依赖升至 0.7.0；`docs:check` 改为读取本仓声明的 `docs.config.mjs`。

## 0.3.3 - 2026-09-28

### 安全

- 主机侧 JSON 应答与会话 id 校验由 `dsh-mini-utility-dock` 的 `dsh-host-http` 片段提供，`cache-control: no-store` 由片段统一设置；含端口、PID 与 session id 的响应体不可被中间缓存保存。
- 浏览器请求授权由片段构造的 `authorizeBrowser(req, res)` 承担，准入判定顺序只保留一处。
- 路由的 500 响应只返回固定 `code`，异常文本写入宿主日志。

### 变更

- 客户端测试改为实际渲染：在 vm 中启动 bundle 并渲染其注册的界面，断言行与面板的行为而非源码文本。

### 维护

- 兼容与发布工作流新增 `pull_request` 触发，矩阵去掉 `@latest` 并补上 Node 20，Linux 与 Windows 格断言同一套 measurement 契约。发布拆为 checks / npm / GitHub release 三个 job，仅创建 release 的 job 持有写权限，且 tag 必须是 `main` 的祖先。
- npm 包加入 `CHANGELOG.md` / `CHANGELOG.en.md` / `LICENSE`；`package.json` 声明 author；两份 README 的徽章行首位为兼容 CI 徽章。
- `dsh-mini-utility-dock` pin 升至 0.6.0，四个嵌入块重新 sync；`http:check` 覆盖第四个块。

## 0.3.2 - 2026-09-25

### 变更

- 侧栏会话行的悬浮卡片新增 `sidebar.session.row.hover` 席位（`id: ballast`）：一行显示该会话已缓存的占用，并给出打开面板、切到该会话的入口；没有缓存时只留入口，悬停本身不请求宿主。
- 面板入口改用 `dsh-mini-utility-dock` 的共享 launcher 片段：页面左下角一个图标，点开是列出各面板入口的菜单。页面级 dock 协议与 `dock:sync` / `dock:check` 退役。
- 最低支持 DSH 版本提高到 `0.1.5-rc.3`；兼容矩阵改为固定检查该基线与 0.1.7 线。
- 声明对宿主的兼容性：`peerDependencies` 与 `engines.dsh` 都要求 `>=0.1.5-rc.3`，peer 标 optional 以免 npm 去装宿主。宿主启动预检据此决定是否禁用本插件。
- 修复热重载后左下角 launcher 图标消失：同步 `dsh-mini-utility-dock` 0.5.1，页面上的认领随 owner 一起释放，重载后图标重新注册，不必刷新整页。

## 0.3.0 - 2026-09-23

### 修复

- meter 绑定服务时校验形状：宿主注入一个缺少 `measure` 的 tokenMeter 时报不可用，而不是每个请求都失败。
- measure 之后的 shaping 收进同一围栏：抛错不再穿透成 500，也不再连带让 host 级视图读不出来。

### 变更

- README 声明的最低 DSH 版本改为 `>=0.1.2-rc.1`，与 CI 实际覆盖的那条线一致。

## 0.2.10 - 2026-09-17

### 变更

- 会话面板整体缩小：宽度 520 → 440，高度上限 680/78vh → 460/62vh。

## 0.2.9 - 2026-09-17

### 变更

- 会话视图的「来源与构成估算」与「按类型的占用比例」改为默认收起的折叠区；总量与占比条仍默认可见。此前两者叠在总量与条目列表之间，把条目列表挤出首屏。
- README 抬头统一为一致徽章行。

## 0.2.8 - 2026-09-16

### 维护

- 共享片段的 CI 校验改为在本仓执行（`loopback:check` / `guard:check`），不再跨仓比对。
- LICENSE 版权署名统一为 `xswt442-cmd`。

## 0.2.7 - 2026-09-14

### 安全

- 修复同源校验的一处绕过：`Host` 头存在但解析不出主机名时（例如写成未加方括号的 IPv6 主机 `::1:3080`，RFC 7230 不允许这种写法），此前会**整段跳过白名单校验**。现在这类请求一律按非回环拒绝。
- IPv4-mapped IPv6 回环（`[::ffff:127.0.0.1]`，以及 URL 解析器规范化后的 `[::ffff:7f00:1]`）在 Host 与 Origin 两条路径上都识别为回环。此前本插件在 Origin 路径上会拒绝它。

### 修复

- 通过 IPv6 回环地址（`::1`）访问时不再被拒绝。
- Origin 的端口改为按请求读取服务器当前端口后比对，不再在守卫创建时固化——服务换端口后不再出现校验错位。

## 0.2.6 - 2026-09-04

### 变更

- 适配 DSH 0.1.2-rc.1 的 Session 读取 API，并保留 0.1.2-alpha.2 的兼容回退。
- 增加 provider usage、context pressure 与 system/tools/messages 构成总览；projection 缺失时安全降级。
- 接入 DSH 全局 locale，面板、Dock 与可访问名称随语言切换。
- 兼容 CI 覆盖 `@deepseek-ai/dsh@0.1.2-rc.1`。

### 修复

- RC1 不再因公开 `session.events` 被移除而丢失标题、事件数和逐条事件元数据。
- RC1 浏览器请求复用 Connection 的签名 cookie 认证；认证拒绝不会回退旧守卫。
- 请求守卫改用 TCP 对端地址判定本地性：非回环来源一律 403。此前伪造 `Host: 127.0.0.1` 即可通过守卫，而 DSH 支持监听 `0.0.0.0`。
- 服务运行在 HTTP 默认端口 80 时，省略端口的同源 Origin（如 `http://127.0.0.1`）不再被误判为跨源。
- 面板刷新整段流程使用同一 generation 戳：列表请求在途时的选择或视图切换不会被过期响应覆盖。
- measure/top 请求失败（DSH 重启、HMR 断连、网络异常）现在落为面板内错误提示，不再产生未处理的 Promise 拒绝。
- 面板刷新按钮的加载态归属当前刷新：关闭再打开面板时，上一轮刷新的迟到响应不会提前把按钮恢复成可用。
- 面板卸载（HMR 或插件停用）后使在途请求失效，不再让它们继续持有该组件的 setState。
- Dock 项 `label` 缺失或为空白时回退为 `id`，不再渲染出 `aria-label="undefined"`。

## 0.2.5 - 2026-09-03

### 变更

- 兼容 CI 覆盖 Windows 与 Ubuntu 的 DSH latest/alpha。

### 修复

- 收紧本地 HTTP 守卫：只接受精确回环主机、匹配当前 Web 端口的 Origin，并正确支持 IPv6 `[::1]`。

## 0.2.4 - 2026-09-02

### 修复

- 兼容 DSH alpha 中事件日志尚未初始化的新建会话，避免会话列表接口返回 500。

## 0.2.3 - 2026-09-02

### 维护

- 新增双语文档漂移检查与版本锁步测试，发布流程改由 changelog 驱动。
- 对齐双语 README、仓库指南、发布说明与 package 元数据。

## 0.2.2 - 2026-09-01

### 新增

- 增加类型聚合、跨会话 Top、快照年龄与 log 修订 memo。
- Mini Utility Dock 图标增加安全过滤。

### 修复

- 只读 API 严格限制为 GET/HEAD；缺失路由价不再伪造价差。
- 延迟测量结果不会覆盖用户后来选择的会话。

## 0.2.1 - 2026-09-01

### 维护

- npm 发布改用 Trusted Publishing；发布检查与 GitHub Release 可独立重试。

## 0.2.0 - 2026-08-31

### 新增

- 首次发布 M1：提供逐消息 token 归因、正文摘要、路由价差与会话选择面板。
