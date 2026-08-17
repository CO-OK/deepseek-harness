# Agent Note: Web composer `@` 文件提及 source

Status: implemented

[English](2026-08-17-web-composer-at-file-mention.md) | 中文

## Problem

Web composer 的 `@` 触发管道(`packages/client/ui-input-trigger/`)目前注册了 `@<pluginId>` 和 `@<subagent-label>` 两种 plain-text 引用。用户想用工作区里的某个文件锚定当前 turn 时,仍只能拖拽或单独打开 WorkspacePicker,这对"读这个文件然后改它"这一日常路径破坏了输入流。一个新的客户端特性想要让 composer 同一流程也支持列出工作区根的文件和目录,复用 directory-picker-browse 能力已经通过 `includeFiles` schema flag 扩展到的 `host.listDirectory` 后端([`host.listDirectory 接受 includeFiles`](2026-08-14-host-listdirectory-includes-files.md))。

## Decision

新建客户端插件 `packages/client/ui-file-mention/`,向 `ctx.inputTriggers` 注册一个 `InputTriggerSource`。该 source 闭包 `ctx.workspaces`(标准客户端 face),通过把 `sessionId` 与 `workspaces.list.getSnapshot().items[].sessionIds` 做匹配来读取活跃 session 关联的工作区根。每次 `candidates(session, { query })` 调用都会解析该根,经 `ctx.workspaces.listDirectory(root, includeFiles: true)` 取一层子项,过滤 basename `startsWith(query)`(大小写敏感,镜像 `@subagent` 的 `displayTitle.includes` 风格 —— `startsWith` 是文件名 typeahead 的自然形式),为每个匹配返回一项 `InputTriggerCandidate`,`name` 为 `entry.path`,`description` 为 `relativeUnder(entry.path, root)`。结果缓存以解析得到的根为键,session 切换工作区时落到新的一次拉取,旧 listing 被丢弃。未关联工作区的 session、或 `listDirectory` 失败时,解析为空候选列表 —— source 不会向触发器控制器抛错。

选中结果插入一个 `ReferenceInsert` chip,`ref: candidate.name`(全路径),`label: basename(candidate.name)`,`clipboardText: @<candidate.name>`。chip 路径这种落模型形式是经过权衡的:词表键是含 `/` 分隔符的路径,纯文本扫描正则会在第一个 `/` 处切断,只剩 basename 片段进入词表;chip-path source 改经 `codec.serialize` 携带全路径,而 chip 的 label 渲染 basename 保持一眼可读。`lexicon` 与 `subscribeLexicon` 钩子故意缺省 —— chip-path source 对纯文本装饰表没有可贡献的内容,`undefined` 是文档化的 "not warm" 信号,控制器据此视为 no-op。

卸载时从 `ctx.inputTriggers` 释放 source 名称,使 HMR 重载可以干净地重新注册。HMR-safety 测试用例通过真实 `InputTriggerService` 引导 Cordis 上下文,先注册同名 rival source 验证重复名抛错,然后释放 fiber 验证 rival 现在可以无错注册。locale 伴生通过 `LocaleNamespaceMap` 声明合并注册 `file-mention` 字典命名空间(`menu.empty`、`menu.loading`、`menu.error`、`menu.placeholder`),后续消费者可经 `ctx.locale` 读取。

本包不拥有除 chip 以外的任何 UI 组件(chip 由触发器管道为 `ReferenceInsert` 结果渲染)。host `apply` 是空占位符,仅使该包在 `cordis.yml` / Loader 中可见,运行时贡献通过 `exports["./client"]` 投递。`packages/bundle/web-app/cordis.patch.yml` 把这个插件 id 与 `ui-subagent` 并列注册。

## Alternatives considered

**纯文本 `@<path>` 引用(`@subagent` 路线)。** 拒绝:纯文本扫描器会在第一个 `/` 处切断路径,只剩 basename 进入词表。仅 basename 装饰对文件引用是错的,因为两个不同目录下都叫 `README.md` 的文件会发生别名冲突;全路径才是模型真正依赖的标识符,必须经 chip 逐字携带。chip-path 经 `codec.serialize` 是唯一能撑住的形式。

**从 `@src/...` 链向下遍历子目录。** 暂缓。当前的 source 只列工作区根一层;链式子目录 typeahead(`@src/components/Button.tsx`)是未来增强。暂缓是为了保留 listing 后端已经在单层提供的 bounded-insert + raceAbort 保证,使首版能直接落地,不需要定制目录遍历器。

**直接复用 `host.listDirectory`,不经过 `ctx.workspaces`。** 拒绝:客户端 workspace face 已经把 `includeFiles` flag 从 schema 透传到线上,而绕过 `ctx.workspaces` 直接调 `host.listDirectory` 会绕过客户端的 `WorkspaceListState` 快照、未来控制器要依赖的 `subscriptions` 失效机制、以及 `TestWorkspaces` 为快照测试提供的录制表面。走 `ctx.workspaces` 让该 source 保持为普通客户端插件。

**由 source 自己管理 `subscribeLexicon` 监听 `ctx.workspaces`。** 拒绝:lexicon 钩子给的是纯文本装饰表,而 chip-path source 不向该表贡献。订阅只会用来失效候选缓存,而候选缓存就在 `candidates()` 自身的 `query` 变更循环里 —— 当 query 字符串变化时重拉,已经能让控制器拿到最新结果,不需要单独的订阅。

## Consequences

- `ctx.inputTriggers` 现暴露一个 `name: 'file'`、`order: 5` 的 `@` source。触发控制器的候选管道会与 `@subagent` 和 `@<pluginId>` 引用并列拾起它。
- 每次菜单打开,该 source 都会以 `includeFiles: true` 调一次 `ctx.workspaces.listDirectory`。调用是 per-candidate、per-key-change 粒度;工作区根的拉取受 listing 后端既有 `maxEntries` 上限约束。
- 插件新增 `file-mention` locale 命名空间。消费 chip 渲染的现有 reference-chip 管道渲染器不需要知道这个 source。
- 插件要求注入 `inputTriggers`、`workspaces`、`locale`。`slots` 在 package.json 的 `dsh.client.inject` 中声明(peer dependency 约定),但 `apply` 实际不消费它;locale 插件会传递性拉入。
- 卸载由 HMR-safety 测试用例证明;本包不发任何 Cordis 事件,不持有跨插件可变状态,因此 `invariant.ts` 伴生是空安装器,带 `No runtime invariant:` 说明。

## Known limitations and deferred work

- **仅工作区根一层,不支持子目录遍历。** 不支持 `@src/components/Button.tsx` 这类链。遍历感知的 `@` 是计划中的后续工作,会复用同一 listing 后端,采用按 token 下降而非单次 `listDirectory` 调用。
- **每 session 单层缓存。** 跨工作区切换时持有的旧 listing 直接被丢弃 —— 缓存键就是解析后的根,新根强制一次新拉取。调用方拿不到过期的菜单,但同样也拿不到根切换之间的去抖失效。
- **per-call 的 `includeFiles` flag。** opt-in 落在每个 `listDirectory` 请求上。工作区级声明能预断言 file-aware,使客户端跳过每次调用的透传;不过按调用透传的形态让线上协议保持 optional 和向后兼容 —— 未来 bump 可以折进 workspace 描述符而不破坏旧 host。
- **不过滤隐藏文件。** browse 后端给每项 `DirectoryEntry` 都带的 `hidden` 标志未被 source 消费。首版把工作区根视为平面列表;尊重 `hidden` 是未来细化,等用户报告出他们默认希望 mute 哪些子集。