# dsh-ballast

[中文](./README.md) | [English](./README.en.md)

[![ci](https://github.com/xswt442-cmd/dsh-ballast/actions/workflows/compat.yml/badge.svg?branch=main)](https://github.com/xswt442-cmd/dsh-ballast/actions/workflows/compat.yml)
[![DSH](https://img.shields.io/static/v1?label=DSH&message=plugin&color=4D6BFE)](https://github.com/deepseek-ai/deepseek-harness)
[![npm](https://img.shields.io/npm/v/dsh-ballast?label=npm&color=4d6bfe)](https://www.npmjs.com/package/dsh-ballast)
[![release](https://img.shields.io/github/v/release/xswt442-cmd/dsh-ballast?label=release&color=16a3a3)](https://github.com/xswt442-cmd/dsh-ballast/releases)
[![DSH](https://img.shields.io/static/v1?label=DSH&message=%3E%3D0.4.0-rc.1&color=4D6BFE)](https://github.com/deepseek-ai/deepseek-harness)
[![node](https://img.shields.io/static/v1?label=node&message=%3E%3D20&color=339933&logo=node.js&logoColor=white)](https://nodejs.org)
[![downloads](https://img.shields.io/npm/d18m/dsh-ballast?label=downloads&logo=npm&color=cb3837)](https://www.npmjs.com/package/dsh-ballast)
[![license](https://img.shields.io/badge/license-MIT-22c55e.svg)](./LICENSE)

DSH Web 上下文窗口归因插件。它按消息条目显示当前 surface 的 token 占用和正文摘要，并标出压缩检查点、摘要、保留工具结果与 fork 继承量。DSH 内置的上下文显示给出整段占比；逐条归因、最重条目与跨 live session 比较由本插件提供。插件只读，不估算费用、不修改会话，也不触发 compaction。

## 功能

- 按 token 占用列出用户消息、助手消息和工具结果。正文折叠空白后截断，工具结果显示工具名，推理块和图像只计数不内联原文。
- 当前会话的每一行带一个定位按钮：点击后聊天窗口滚动到那一条并高亮。按钮只在聊天窗口显示的就是被测会话时出现。
- 定位靠聊天窗口 DOM 上的内部属性完成，不是公开接口。宿主换掉这些属性时，点击可能只落在同一个 turn 内的第一条，也可能没有反应；条目照常列出。
- 显示当前路由价格，host 同时提供 heuristic 影子价时标出价差。价差表示图像可能经过视觉 token 重定价，不表示异常或内容重要性。
- 显示按消息类型聚合的 token 占比，以及当前 host 上各 live session 中最重的条目。
- 显示 provider usage、下一次请求的窗口压力，以及 system/tools/messages 的估算构成。估算构成与 provider usage 锚点口径不同，面板不把两者相加。
- 显示压缩检查点、检查点摘要、被折叠的节点数与原 token 数、摘要 token 数，以及检查点中是否包含近期消息或工具调用摘录。
- 显示最近一次压缩检查点之后保留的工具结果，以及被 `compaction/prune` 裁剪的工具结果和原 token 数。
- 分叉会话分别显示继承事件数、继承 surface 节点数与 token 数，以及自有事件数、自有 surface 节点数与 token 数。
- 上下文压力同时显示最近一次 provider 请求和下一次请求的预计用量。自动压缩阈值只在宿主 `compaction` 服务提供已解析配置、当前窗口与匹配路由时显示，否则保持缺席。
- 列出当前 host 的会话：进程内活着的，以及已存储但没有 live agent 的。会话标题缺失时显示工作区目录名与 session ID。
- 已存储会话可以按需计量：完整事件日志在隔离的内存会话中恢复，并使用与活跃会话同一口径的计量；面板把活跃值、缓存投影与重新计量结果分别标为实时、缓存与重新计量。
- 面板头部标出应答的宿主进程（PID 与端口），会话计数只统计该进程内的会话。
- 侧栏每个会话行的悬浮卡片有一行入口，点击后打开该会话的面板。
- 该行显示插件已取到的该会话占用：surface 总量与最重条目，只取到会话列表时显示日志条数。
- 悬停不向宿主请求数据，没有缓存时该行不显示数字。
- 面板、启动器菜单里本插件那一行以及可访问名称跟随 DSH 的全局语言设置。host 未提供该设置时使用浏览器语言。

## 安装

```powershell
# 从 npm 安装并注册到 web profile（推荐）
dsh plugin --profile web add dsh-ballast

# 仅下载 npm package
npm install dsh-ballast

# 或从 GitHub 安装
dsh plugin --profile web add github:xswt442-cmd/dsh-ballast
```

`npm install` 只下载 package，在 DSH 中使用仍需把 bundle 加入 web profile。安装后重启 DSH Web，从页面左下的 `dsh-mini-utility-dock` launcher 打开 `ballast`。

## 使用

面板提供两个视图：

- **当前会话**：按条目查看当前 surface 的占用、类型、时间和摘要。已被 compaction `replace` 折叠的旧 `append` 条目不显示。压缩检查点行显示摘要正文，并标明是否包含近期消息或工具调用摘录。保留的工具结果和裁剪后的工具结果分别带标签。
- **压缩与继承摘要**：展开面板的明细区后，可以看到最近检查点的折叠量、摘要 token 数、保留工具结果、裁剪工具结果，以及 fork 继承和自有的 surface 占用。
- **压力与阈值**：最近一次 provider 请求、下一次请求预计用量、窗口容量与占比分别呈现。自动压缩阈值只来自宿主已解析的压缩配置和当前路由窗口，剩余量按预计用量计算。
- **跨会话 Top**：按需为当前 host 的每个 live session 计量一次，并按最重条目排序。读取成本随 live session 数量增加，单个会话计量失败不影响其他会话的结果。
- **没有 live agent 的存档会话**：同一视图按占盘大小列出这些会话，并给出投影缓存里的上下文压力，来源标为缓存。日志条数、字节数与 revision 来自持久化快照，token 数字来自投影缓存，可能停留在该会话最后一次写入时的值，标题则来自一次批量日志读取。
- 已存储的每一行有一个计量按钮：点击后读取该会话的完整事件日志，在隔离的内存会话中按活跃会话的同一口径计量，并显示 surface 总量、条目数与重新计量的投影，来源标为重新计量。
- 列出会话本身不读日志，只有点击才读盘，成本比列出一行高一个量级。所以由用户逐行触发，一次只测一个会话。
- 日志损坏时只在它那一行显示为失败，其余行不受影响。

面板通过同源只读接口 `/dsh-ballast/api` 获取数据：`sessions` 列出会话，`measure&sessionId=` 计量一个会话，`top&limit=` 返回跨会话结果，`cold` 返回已存储但没有 live agent 的会话，`cold-measure&sessionIds=` 按需计量这些已存储会话（一次最多 20 个）。接口只接受 `GET` 和 `HEAD`，其他方法返回 `405`。未提供可解析 token 价格的条目显示为未计价，不参与占用条或 token 占比。

## 安全与边界

- 只计量当前 host 的 live session，不读取其他 host 的会话；已结束会话只读持久化快照、投影缓存与一次批量标题读取。
- 所有操作只读，不写状态、不删除消息，也不触发 compaction。
- 不提供预算、费用表、正文导出或压缩执行。压缩阈值只读取宿主实际解析配置，不写死默认值。
- 受支持的全部 DSH 版本（`>=0.4.0-rc.1`）通过 `connection:authentication` 注入认证服务，并通过 `Connection.admit` 复用 Host/Origin 校验与浏览器签名 cookie。
- 缺少或错误的浏览器认证返回 `401/403`。
- 未挂载 Connection 的宿主回退到本地守卫，按 TCP 对端、Fetch Metadata、`Origin` 和 loopback `Host` 判定。
- 本地守卫模式下，能连接 DSH Web 端口的本机进程在信任边界内。
- token meter 未注入、会话已结束或单次计量失败时返回明确错误。已结束会话不在 `measure` 的范围内，由 `cold` 列出。
- 已存储会话的真实计量需要 `ctx.sessionQuery`、`ctx.sessionData`，以及宿主提供的 `Session` 与 `ArraySessionData` 实现。任一缺席时该行不出现计量入口，其余功能不受影响。
- 已存储会话的计量按顺序一次一个会话，读完立即释放该会话的日志。单次请求最多计量 20 个会话。
- host 缺少 heuristic 影子价时不显示价差，基础计量仍然提供。
- 日志长度与继承前缀取 `Session.seq` 与 `Session.inheritedEventCount`；事件内容与批量标题走 `ctx.sessionQuery`（`readSession` / `readTitleSnapshots`）。压缩检查点、`compaction/summary`、`compaction/prune` 和工具结果替换均从完整日志读取。活跃投影与隔离内存会话走 `ctx.sessionProjections.getProjections(subject, keys)`，已存储行的投影走 `ctx.sessionProjections.getProjectionsFromCache(header, keys)`。
- 隔离 Session 由 `Session.fromData` 从 `ArraySessionData` 的内存副本构造，不进入 `ctx.sessions`，也不写入持久化日志。
- 插件代码不调用已废弃的 `Session.eventAt()`、`Session.snapshotEvents()` 与 `Session.ownEvents()`。

## 平台与兼容性

| 项目 | 要求 |
| --- | --- |
| DSH | `>=0.4.0-rc.1` |
| Node.js | `>=20` |

DSH Desktop 是同一 Web 应用的 Electron 外壳，使用同一 `webServer`、客户端席位与 launcher，数据目录同为 `DSH_HOME`；本插件在 Desktop 上与 `dsh web` 行为一致。兼容矩阵固定验证 `0.4.0-rc.1`：Windows 与 Linux 各启动一次真实宿主。

受支持范围从 `0.4.0-rc.1` 起；`0.3` 及更早版本不在声明支持范围内。

`0.4.0-rc.1` 使用新版压缩事件与 fork 继承切点。projection 缺失时不显示 provider usage、压力与构成估算，逐条 token 计量仍然提供。`contextPressure` 缺少 `contextWindow` 时留空，不从别处推断。自动压缩阈值只在 `ctx.compaction` 提供 BasicCompactionEngine 的已解析配置且路由与窗口可靠时显示。

## 开发

验证命令见仓库根目录的 `AGENTS.md`，发布步骤见 `docs/RELEASING.md`。

## License

[MIT](./LICENSE)
