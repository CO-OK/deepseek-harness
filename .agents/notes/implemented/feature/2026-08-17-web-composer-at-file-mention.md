# Agent Note: Web composer `@` file mention source

Status: implemented

English | [中文](2026-08-17-web-composer-at-file-mention.zh.md)

## Problem

The web composer's `@` trigger pipeline (`packages/client/ui-input-trigger/`) already registers `@<pluginId>` and `@<subagent-label>` references, both plain-text. Users who want to anchor a turn to a workspace file still have to drag-drop or open a separate WorkspacePicker, which breaks flow for the everyday case of "read this file, then edit it." A new client feature wanted the same composer flow to offer the workspace root's files and directories, sharing the existing `host.listDirectory` backend that the directory-picker-browse capability already extends to also return files via the `includeFiles` schema flag ([`host.listDirectory accepts includeFiles`](2026-08-14-host-listdirectory-includes-files.md)).

## Decision

A new client plugin `packages/client/ui-file-mention/` registers an `InputTriggerSource` against `ctx.inputTriggers`. The source closes over `ctx.workspaces` (the standard client face) and reads the active session's workspace root by matching `sessionId` against `workspaces.list.getSnapshot().items[].sessionIds`. Each `candidates(session, { query })` call resolves that root, fetches one level of children via `ctx.workspaces.listDirectory(root, includeFiles: true)`, filters entries whose basename `startsWith(query)` (case-sensitive, mirroring `@subagent`'s `displayTitle.includes` style — `startsWith` is the natural typeahead for filenames), and returns one `InputTriggerCandidate` per match with `name: entry.path` and `description: relativeUnder(entry.path, root)`. The result cache keys on the resolved root, so a session switching workspaces lands on a new fetch and the previous listing is dropped. A session with no attached workspace, or any `listDirectory` failure, resolves to an empty candidate list — the source never throws into the trigger controller.

The pick outcome inserts a `ReferenceInsert` chip carrying `ref: candidate.name` (the full path), `label: basename(candidate.name)`, and `clipboardText: @<candidate.name>`. The chip-path model form is deliberate: lexical keys are paths with `/` separators that the plain-text scan regex would chop at the first `/`, leaving only the basename fragment in the lexicon. A chip-path source carries the full path through `codec.serialize` instead, and the chip's label renders the basename for at-a-glance readability. The `lexicon` and `subscribeLexicon` hooks are intentionally absent — a chip-path source has nothing to add to the plain-text decoration table, and `undefined` is the documented "not warm" signal that the controller treats as a no-op.

Disposal frees the source name from `ctx.inputTriggers` so HMR reload can re-register cleanly, proven by the HMR-safety spec which boots the real `InputTriggerService` over a Cordis context, registers a rival source with the same name to assert the duplicate-throw, then disposes the fiber and asserts the rival now registers without throwing. The locale companion registers a `file-mention` dictionary namespace (`menu.empty`, `menu.loading`, `menu.error`, `menu.placeholder`) keyed off `LocaleNamespaceMap` declaration merging so future consumers can read it through `ctx.locale`.

The package owns no UI component beyond the chip the trigger pipeline already renders for `ReferenceInsert` outcomes. The host `apply` is an empty placeholder so the package appears in `cordis.yml` / Loader, and the runtime contribution ships through `exports["./client"]`. `packages/bundle/web-app/cordis.patch.yml` registers the plugin id alongside `ui-subagent`.

## Alternatives considered

**Plain-text `@<path>` reference (the `@subagent` route).** Rejected: the plain-text scanner would chop the path at the first `/`, leaving only the basename in the lexicon. A basename-only decoration is wrong for file references because two files named `README.md` in different directories would alias; the full path is the model's load-bearing identifier and must be carried verbatim through the chip. The chip-path route via `codec.serialize` is the only one that survives.

**Traverse subdirectories from `@src/...` chains.** Deferred. The current source lists one level of the workspace root only; chained sub-directory typeahead (`@src/components/Button.tsx`) is a future enhancement. The deferred decision preserves the bounded-insert + raceAbort guarantee that the listing backend already enforces for one level, and lets the first ship land without a custom directory walker.

**Reuse `host.listDirectory` directly, not through `ctx.workspaces`.** Rejected: the client workspace face already threads the `includeFiles` flag from the schema through to the wire, and re-calling `host.listDirectory` would bypass the client-side `WorkspaceListState` snapshot, the `subscriptions` invalidation that future controllers will rely on, and the test-recording surface that `TestWorkspaces` provides for snapshot tests. Going through `ctx.workspaces` keeps the source a normal client plugin.

**Source-managed `subscribeLexicon` against `ctx.workspaces`.** Rejected: the lexicon hook feeds the plain-text decoration table, which a chip-path source does not contribute to. Subscribing would only exist to invalidate a candidate cache, and the candidate cache lives behind `candidates()`'s own `query` change cycle — re-fetching when the query string changes already gives the controller up-to-date results without a separate subscription.

## Consequences

- `ctx.inputTriggers` now exposes a `@` source with `name: 'file'` and `order: 5`. The trigger controller's candidate pipeline picks this up alongside `@subagent` and `@<pluginId>` references.
- `ctx.workspaces.listDirectory` is now called with `includeFiles: true` from this source on every menu open. The call is per-candidate, per-key-change; the workspace-root fetch is bounded by the listing backend's existing `maxEntries` cap.
- The plugin adds a `file-mention` locale namespace. UI renderers that consume the chip render through the existing reference-chip pipeline do not need to know about this source.
- The plugin requires `inputTriggers`, `workspaces`, `locale` injections. `slots` is declared in the package.json `dsh.client.inject` list (peer dependency convention) but is not consumed by `apply`; the locale plugin transitively pulls it in.
- Disposal is proven by the HMR-safety spec; the package emits no Cordis events and owns no cross-plugin mutable state, hence an empty `invariant.ts` companion with `No runtime invariant:` reasoning.

## Known limitations and deferred work

- **Workspace-root only, no sub-directory traversal.** A `@src/components/Button.tsx` chain is not supported. Traversal-aware `@` is the planned follow-up and would re-use the same listing backend with a per-token descend rather than a single `listDirectory` call.
- **Single-level cache per session.** A long-lived listing held past a workspace switch is dropped — the cache key is the resolved root, and the new root forces a fresh fetch. Callers do not get a stale menu, but they also do not get a debounced invalidation between root switches.
- **Per-call `includeFiles` flag.** The opt-in lives on every `listDirectory` request. A workspace-level declaration that pre-asserts file-awareness would let the client skip the per-call thread-through, but the per-call shape keeps the wire protocol optional and backwards-compatible — a future bump can fold it into the workspace descriptor without breaking older hosts.
- **No filter for hidden files.** The browse backend's `hidden` flag on each `DirectoryEntry` is not consulted by the source. The first ship treats the workspace root as a flat list; honouring `hidden` is a future refinement once users report which subset they want muted by default.
