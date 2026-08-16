# Agent Note: `host.listDirectory` 接受 `includeFiles` 以与未来的 `@file` 引用源共享目录列表 seam

Status: implemented

[English](2026-08-14-host-listdirectory-includes-files.md) | 中文

## 问题

Host 的 `browse` 目录选择器能力**只返回目录** —— 子文件在 dirent 层就被静默过滤掉了（`packages/host/directory-picker-browse/src/index.ts:259`）。一个新的客户端功能想要复用同一个列表后端（一次递归遍历、一次流式输出、一个有界窗口）来驱动 Web 输入区的 `@文件` 引用触发器，该触发器必须列出文件而非仅文件夹。单独为文件搭建第二条 seam 会把 `boundedInsert` + `raceAbort` + `stat` 探测的逻辑分叉，并把目录上限的审计面翻倍。

## 决策

`host.listDirectory` 请求增加一个可选的 `includeFiles: boolean` 标志，默认为 `false`。Browse 后端把它贯穿三个地方：dirent 过滤（`if (!dirent.isDirectory() && !dirent.isSymbolicLink() && !includeFiles) continue`）、每行的 `directoryRow` 辅助函数（与 `isDirectory` / `isSymbolicLink` 一同传入）、行的构造（只有当该行解析为文件时才设置 `DirectoryEntry.isFile: true`）。API 代理逐字透传 payload 中的标志；客户端的 `ctx.workspaces.listDirectory` 增加同样的参数并在 wire 上转发。向后兼容性是结构性的：现有调用方省略该字段，schema 把它视为 `.optional()`，它们解码的 wire 形状仍是仅目录的列表，每行的 `DirectoryEntry.isFile` 都缺失。

符号链接走与之前相同的 stat 探测：指向目录的符号链接仍进入目录分支（`isFile` 缺失），指向文件的符号链接在 `includeFiles: true` 时进入文件分支（`isFile: true`），断裂/环状符号链接在任意模式下都返回 null —— 浏览器进不去一个断链，文件引用源也无法引用一个不存在的目标。

能力形状（`DirectoryPickerBrowseCapability.list`）的新参数 `includeFiles?: boolean` 位于 `path` 和 `signal` 之间；现有浏览器后端继续在不带此标志的情况下调用，仍会收到仅目录的列表。Native 能力不实现 `list`，所以其表面不变。`IWorkspaces` 客户端服务面与 `TestWorkspaces` 录制 double 都按同一参数拓宽；测试运行时录制新参数，使现有快照测试就地更新。

## 考虑过的替代方案

**新增 `host.listFiles` RPC。** 拒绝：目录遍历就是同一套 opendir + bounded-insert + raceAbort 流水线，已经保护列表免受停滞的网络文件系统和万级子目录影响。单独的 RPC 会为仅文件重新实现这套流水线，使目录上限审计翻倍（未来若要调高 `maxEntries` 必须落地两次），并要求 `@文件` 源再发一次调用来加载父目录的面包屑（现有列表已经免费附带这些）。

**始终包含文件、在客户端过滤。** 拒绝：`maxEntries` 在 wire 上默认为 1,000，一个含 800 文件 + 200 子目录的目录会让浏览器所需的目录行丢失。按模式分行要么提升上限（对现有浏览器是回归），要么引入第二个上限和路由逻辑 —— 而这并非今天列表所承担的责任。

**可选的 `includeFiles` 标志，但用独立的 `host.fileEntry` schema。** 拒绝：每个现有浏览器消费者读 `DirectoryEntry` 并忽略未知字段，`isFile` 判别字段落在同一行上让列表数组保持单一形状 —— 每个消费者只迭代一个数组，而不是两个。

**把 `includeFiles` 设为必填字段。** 拒绝：wire 是闭合的（今天 host 与浏览器一起发布），但必填字段的耦合比可选字段更强，而 `false` 的默认值让任何未来消费者无需解析 schema 即可依赖「读作目录」的不变式。

## 影响

- `host.listDirectory` schema 现在暴露 `includeFiles?: boolean` 和 `DirectoryEntry.isFile?: boolean`。两者都是 `.optional()`，因此旧浏览器和 host 构建继续按原样往返各自的 payload。
- `DirectoryPickerBrowseCapability.list(path, includeFiles?, signal?)` 是新契约。Browse 后端和 API 代理已经接好该标志；未来的后端（第三个 browse 实现）必须接受该参数，即使它会忽略。
- `IWorkspaces` 客户端面在 `listDirectory` 上获得 `includeFiles?`；`TestWorkspaces` 录制 double 把它也贯穿过去，因此任何断言调用参数的测试现在携带三项而不是两项。
- 新的客户端 `@文件` 引用源是首个消费者；它以 `includeFiles: true` 请求工作区根的子节点，并用结果中的 `isFile` 标志标记候选列表，以便菜单挑选图标（计划中的后续工作，不在本次改动中）。
- 向后兼容：每个现有调用点省略该标志，并继续接收仅目录的 wire 形状。

## 已知限制与待办

- dirent 过滤器仍然对符号链接特殊处理：指向文件的符号链接仅在 `includeFiles: true` 时浮现，且每行被 stat 探测一次，与现有指向目录的符号链接探测成本相同。未来可以先用 `lstat` 批量探测一层，再用 `stat` 仅探测符号链接，将符号链接密集目录的 syscall 数减半 —— 已延后，并非 `@文件` 源首发的承载项。
- `includeFiles` 是按调用粒度的，不是会话全局的。持有长期列表快照的 `@文件` 源必须在每次切换工作区时重新拉取或接受过期；计划中的 `subscribeLexicon` 失效通知才是这里的正确围栏。
- 没有新测试覆盖 `includeFiles: true` 下的指向文件的符号链接（测试夹具创建了该链接，但 POSIX 上的 `mkdtemp` 沿用平台的符号链接权限立场，而当前 spec 仅在默认路径上断言目录行）。断言文件携带 `isFile: true` 的单元断言演练了常规文件分支（主要用例）；指向文件的符号链接分支走的是同一代码路径，其正确性由 `directoryRow` 的单元正确性假设保证，而非 wire 级 spec。

## 相关

- `.agents/notes/implemented/architecture/2026-08-04-host-directory-picker-seam.md` —— 本标志扩展的目录选择器能力 seam。
- `.agents/notes/implemented/feature/2026-08-XX-web-composer-at-file-mention.md`（即将）—— 消费此标志的客户端 `@文件` 触发器。
- `packages/host/directory-picker/src/index.ts` —— 能力 seam 声明。
- `packages/host/directory-picker-browse/src/index.ts` —— Browse 后端实现。
- `packages/host/apiproxy/src/api/host.schema.ts` —— Wire schema。
- `packages/client/runtime/src/client/workspaces/service.ts` —— 客户端服务面。