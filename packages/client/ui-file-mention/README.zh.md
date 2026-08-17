# @deepseek-ai/dsh-client-ui-file-mention

[English](README.md) | 中文

Web composer `@` 文件提及触发器: 注册一个 `InputTriggerSource`,列出当前 session 关联工作区根的一层子项(文件 + 目录),选中后插入一个引用 chip,其落给模型的文本形式是字面的 `@<path>`。

该 source 闭包 `ctx.workspaces` 标准 face。每次 `candidates(session, { query })` 调用都会解析投影 session 关联的工作区根,经 `ctx.workspaces.listDirectory(root, includeFiles: true)`(来自 [`host.listDirectory 接受 includeFiles`](../../../.agents/notes/implemented/feature/2026-08-14-host-listdirectory-includes-files.md) 的 schema 扩展)取一层子项,按 basename `startsWith(query)` 过滤,为每个匹配返回一个 `InputTriggerCandidate`,`name` 是绝对路径,`description` 是相对工作区根的相对路径。`loadListing` 以解析得到的根为缓存键,session 切换工作区时会落到新的根上,旧 listing 被丢弃。未关联工作区的 session、或 `listDirectory` 失败时,都解析为空候选列表 —— source 不会向触发器控制器抛出异常。

选中结果插入一个 `ReferenceInsert`,`ref` 是全路径,`label` 是 basename,`clipboardText` 是字面的 `@<path>`。走 chip 路径(经 `codec.serialize` 携带全路径)是经过权衡的选择:作为词表键的路径含 `/` 分隔符,纯文本扫描正则会在第一个 `/` 处切断,只剩 basename 片段进装饰表;chip-path source 改经 codec 携带全路径,而 chip 的 label 渲染 basename 保持一眼可读。`lexicon` 与 `subscribeLexicon` 钩子故意缺省 —— chip-path source 对纯文本装饰表没有可贡献的内容,`undefined` 是文档化的 "not warm" 信号,控制器据此视为 no-op。卸载时从 `ctx.inputTriggers` 释放 source 名称,使 HMR 重载可以干净地重新注册,由 HMR-safety 测试用例证明。

本包不拥有除 chip 以外的任何 UI 组件(`ReferenceInsert` 路径已由输入触发器管道渲染),不持有 host 侧行为,也不暴露面向模型的工具。仅 web 端;host `apply` 以空占位符存在,仅使该包在 host cordis.yml / Loader 中可见,运行时贡献通过 `exports["./client"]` 投递。

## Model Experience

### 用户 prompt 中的文件提及

#### 模型看到的

被选中的候选以字面 `@<absolute-path>` 文本进入普通 user message。没有专属块、host 侧解析或隐含的读取:模型收到的输入形态与 `@subagent` / `@skill` 完全一致。chip 仅是 composer 层的体验,落到线上是纯文本。

#### Token 影响

条件性且仅追加:每选中一个候选会向新 user message 增加 `@<path>` 文本。列表、过滤、chip 渲染不增加任何模型 token。

#### KV Cache 影响

仅追加。本包从不修改先前请求的 token,也从不参与 system 或 tool 段落。

## Known Limitations and Deferred Work

- **仅工作区根一层,不支持子目录遍历。** 菜单只列工作区根的直接子项,`@src/components/Button.tsx` 这类链式补全不支持。遍历(`@` 作为路径分隔符感知的 typeahead 进入子目录)是后续工作。
- **每 session 单层缓存。** `loadListing` 对每个工作区根保留一次拉取,根变更时失效。源插入的 chip 跨越该边界仍稳定,因为 `codec.serialize` 在每次渲染都从 `ref` 重新派生文本;但跨工作区切换时,源持有的旧 listing 直接被丢弃 —— 调用方拿不到过期的菜单。
- **`includeFiles` 是每次调用级。** schema opt-in 落在每个 `listDirectory` 请求上,而非工作区或 session。未来若让工作区声明自身 file-aware,即可跳过每次调用的透传,不过当前按调用透传的形态让协议保持 optional 和向后兼容。