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

A DSH Web context-window attribution plugin. It shows token occupancy and content previews for each entry on the current surface and marks compaction checkpoints, summaries, retained tool results, and fork inheritance. DSH's built-in context display gives a whole-window share; per-entry attribution, the heaviest entries, and comparison across live sessions come from this plugin. It is read-only and does not estimate spend, modify sessions, or trigger compaction.

## Features

- List user messages, assistant messages, and tool results by token occupancy. Text is whitespace-collapsed and truncated, tool results show their tool name, and reasoning blocks and images are counted but not inlined.
- Every row of the current session carries a locate button: clicking it scrolls the chat to that entry and highlights it. The button appears only while the chat is showing the session being measured.
- Locating works through internal DOM attributes of the chat, which are not a public interface. When the host renames them, a click may reach only the first entry of the same turn, or nothing at all; the entries are still listed.
- Show the current route price and, when the host also supplies a heuristic shadow price, mark the difference. A difference indicates that an image may have been repriced as visual tokens; it is not an anomaly or an importance score.
- Show token share aggregated by message type and the heaviest entry in each live session on the current host.
- Show provider usage, next-request context pressure, and the estimated system/tools/messages mix. The mix and the provider-usage anchor use different accounting bases, and the panel does not add them together.
- Show compaction checkpoints, checkpoint summaries, folded node and token counts, summary token counts, and whether a checkpoint includes recent messages or tool-call excerpts.
- Show tool results retained after the latest compaction checkpoint and tool results pruned by `compaction/prune`, including the pre-prune token count.
- For fork sessions, show inherited event, surface-node, and token counts separately from own event, surface-node, and token counts.
- Show both the latest provider-reported request pressure and the projected next-request pressure. The automatic compaction threshold appears only when the host `compaction` service supplies a resolved configuration, current window, and matching route.
- List the sessions on the current host: those live in this process, plus those stored with no live agent. When a session title is missing, the row shows the workspace basename and session ID.
- Stored sessions can be measured on demand from their complete event log, restored in an isolated in-memory session and accounted the same way as live sessions. The panel labels live values, cached projections, and remeasured results separately.
- The panel header names the host process that answered, by PID and port, and the session count covers only that process's sessions.
- Every Sidebar Session row's hover card carries one ballast line; clicking it opens the panel on that session.
- That line shows the occupancy the plugin has already read for the session: its surface total and heaviest entry, or the log length when only the session list has been read.
- Hovering reads nothing from the host, and with nothing cached the line shows no number.
- The panel, this plugin's row in the launcher menu, and accessible labels follow DSH's global language setting. Hosts without that setting use the browser language.

## Install

```powershell
# install from npm and register with the web profile (recommended)
dsh plugin --profile web add dsh-ballast

# download the npm package only
npm install dsh-ballast

# or install from GitHub
dsh plugin --profile web add github:xswt442-cmd/dsh-ballast
```

`npm install` downloads the package only; using the plugin in DSH still requires adding its bundle to a web profile. Restart DSH Web after installation and open `ballast` from the `dsh-mini-utility-dock` launcher at the bottom-left of the work area.

## Usage

The panel has two views:

- **Current session**: inspect occupancy, type, time, and preview for each entry on the current surface. Entries folded away by a compaction `replace` are not shown. Compaction checkpoint rows preview the summary and mark whether recent messages or tool calls are included. Retained and pruned tool results carry separate tags.
- **Compaction and inheritance summary**: expanding the panel details shows the latest checkpoint's folded and summary token counts, retained and pruned tool results, and the fork/own surface split.
- **Pressure and threshold**: the latest provider request, projected next-request usage, window capacity, and percentage appear separately. The automatic compaction threshold comes only from the host's resolved compaction configuration and current route window, with the remaining amount calculated from projected usage.
- **Cross-session top**: on demand, measure each live session on the current host once and sort sessions by their heaviest entry. Read cost grows with the number of live sessions. One failed session does not affect the other results. The same view lists stored sessions that no live agent owns, largest on disk first, with the context pressure the projection cache held for each, labelled as cached. Event count, size, and revision come from the persistence snapshot and the token figures from the projection cache, so they can be as old as that session's last write; the titles come from one batched log read.
- Every stored row carries a measure action: clicking it reads that session's complete event log, measures it in an isolated in-memory session by the same accounting as a live session, and shows its surface total, entry count, and remeasured projections, labelled as remeasured. Listing the sessions reads no log; only the click does, and that read costs an order of magnitude more than listing a row, so it is per-row and one session at a time. A corrupt log fails on its own row and leaves the others alone.

The panel reads from the same-origin, read-only `/dsh-ballast/api` route: `sessions` lists sessions, `measure&sessionId=` measures one session, `top&limit=` returns cross-session results, `cold` returns the stored sessions that no live agent owns, and `cold-measure&sessionIds=` measures those stored sessions on demand (at most 20 per request). The route accepts `GET` and `HEAD`; other methods return `405`. Rows without a parseable token price are marked unpriced and excluded from occupancy bars and token shares.

## Safety and limits

- Measures live sessions on the current host only; sessions on other hosts are not read, and ended sessions are read only through their persistence snapshot, the projection cache, and one batched title read.
- All operations are read-only: no state writes, no message deletion, and no compaction.
- There are no budgets, price tables, content exports, or compaction execution. The compaction threshold reads only the host's actual resolved configuration and never hardcodes defaults.
- On every supported DSH version (`>=0.4.0-rc.1`), the plugin injects authentication through `connection:authentication` and uses `Connection.admit` for Host/Origin checks and the signed browser cookie.
- Missing or invalid browser authentication returns `401/403`.
- A host that does not mount Connection falls back to the local guard, which decides by TCP peer, Fetch Metadata, `Origin`, and loopback `Host`.
- Under the local guard, a process that can reach the DSH Web port is inside the trust boundary.
- A missing token meter, an ended session, and a failed per-session measurement each return an explicit error. An ended session is out of `measure`'s scope and is listed by `cold` instead.
- Measuring a stored session needs `ctx.sessionQuery`, `ctx.sessionData`, and the `Session` and `ArraySessionData` implementations supplied by the host. Without any one of them the row offers no measure action and nothing else changes.
- Stored measurement runs one session at a time and releases that session's log as soon as it is measured. A single request measures at most 20 sessions.
- A host without heuristic shadow prices shows no price difference; basic measurement is still provided.
- The log length and the inherited prefix come from `Session.seq` and `Session.inheritedEventCount`; event content and batched titles go through `ctx.sessionQuery` (`readSession` / `readTitleSnapshots`). Compaction checkpoints, `compaction/summary`, `compaction/prune`, and tool-result replacements are read from the complete log. Live projections and isolated in-memory sessions use `ctx.sessionProjections.getProjections(subject, keys)`; stored rows use `ctx.sessionProjections.getProjectionsFromCache(header, keys)`.
- The isolated Session is constructed by `Session.fromData` over an `ArraySessionData` in-memory copy. It never enters `ctx.sessions` and writes no persistence log.
- Plugin code does not call the deprecated `Session.eventAt()`, `Session.snapshotEvents()`, or `Session.ownEvents()`.

## Platform and compatibility

| Item | Requirement |
| --- | --- |
| DSH | `>=0.4.0-rc.1` |
| Node.js | `>=20` |

DSH Desktop is an Electron shell around the same web application; it shares the `webServer`, the client seats, and the launcher, and its data directory is the same `DSH_HOME`. This plugin behaves on Desktop as it does on `dsh web`. The compatibility matrix pins `0.4.0-rc.1`, with one real host run on Windows and one on Linux.

Supported versions start at `0.4.0-rc.1`. DSH `0.3` and earlier are outside the declared support range.

`0.4.0-rc.1` provides the newer compaction events and fork inheritance boundary. A missing projection hides provider usage, pressure, and the estimated-mix block; per-message token metering is still provided. A `contextPressure` without a `contextWindow` stays empty rather than being inferred from elsewhere. The automatic compaction threshold appears only when `ctx.compaction` exposes a resolved BasicCompactionEngine configuration and the route and window are reliable.

## Development

Verification commands are in `AGENTS.md` at the repository root; release steps are in `docs/RELEASING.md`.

## License

[MIT](./LICENSE)
