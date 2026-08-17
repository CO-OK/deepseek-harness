# @deepseek-ai/dsh-client-ui-file-mention

English | [中文](README.zh.md)

Web composer `@` file-mention source: registers an `InputTriggerSource` that lists the current session's workspace-root children (files + directories) and inserts a reference chip whose model form is the literal `@<path>` text.

The source closes over the standard `ctx.workspaces` face. Each `candidates(session, { query })` call resolves the workspace root attached to the projected session, fetches one level of children through `ctx.workspaces.listDirectory(root, includeFiles: true)` (the schema extension from [`host.listDirectory accepts includeFiles`](../../../.agents/notes/implemented/feature/2026-08-14-host-listdirectory-includes-files.md)), filters by basename `startsWith(query)`, and returns one `InputTriggerCandidate` per match with the absolute path as `name` and the path relative to the workspace root as `description`. The `loadListing` cache keys on the resolved root, so a session switching workspaces lands on a new fetch and the previous listing is dropped. A session with no attached workspace, or any `listDirectory` failure, resolves to an empty candidate list — the source never throws into the trigger controller.

The pick outcome inserts a `ReferenceInsert` carrying the full path as `ref`, the basename as `label`, and the literal `@<path>` as `clipboardText`. The chip's render path (full path through `codec.serialize`) is intentional over plain-text: lexical keys are paths with `/` separators that the plain-text scan regex would chop at the first `/`, leaving only the basename fragment in the decoration table. A chip-path source carries the full path through the codec instead, and the chip's label renders the basename for at-a-glance readability. The `lexicon` and `subscribeLexicon` hooks are intentionally absent — a chip-path source has nothing to add to the plain-text decoration table, and `undefined` is the documented "not warm" signal that the controller treats as a no-op. Disposal frees the source name from `ctx.inputTriggers` so HMR reload can re-register cleanly, proven by the HMR-safety spec.

The package owns no UI component beyond the chip the input trigger pipeline already renders for `ReferenceInsert` outcomes, no host-side behavior, and no model-facing tool. It is web-only; the host `apply` exists as an empty placeholder so the package appears in the host cordis.yml / Loader, but the runtime contribution ships through `exports["./client"]`.

## Model Experience

### File mention in the user prompt

#### What the model sees

Only the picked candidate reaches the user prompt as literal `@<absolute-path>` text inside the ordinary user message. No dedicated block, host-side resolution, or follow-up read is implied: the model receives the same input shape it already understands from `@subagent` and `@skill`. The chip is purely a composer affordance; the wire form is plain text.

#### Token effect

Conditional and append-only: a picked candidate adds the `@<path>` text to its new user message. Listing, filtering, and chip render add zero model tokens.

#### KV Cache effect

Append-only. This package never edits earlier request tokens and never contributes to system or tool sections.

## Known Limitations and Deferred Work

- **Workspace-root only, no sub-directory traversal.** The menu lists the workspace root's direct children; a `@src/components/Button.tsx` chain is not supported. Traversal (`@` as a path-separator-aware typeahead that descends into directories) is a deferred follow-up.
- **Single-level cache per session.** `loadListing` keeps one fetch per workspace root, invalidated when the resolved root changes. The chip the source inserts is stable across that boundary because `codec.serialize` re-derives the text from `ref` on each render, but a long-lived listing held past a workspace switch is dropped — callers do not get a stale menu.
- **`includeFiles` is per-call.** The schema opt-in lives on every `listDirectory` request, not on the workspace or session. A future client-side flag would let a workspace declare itself file-aware and skip the per-call thread-through, but the per-call shape keeps the protocol optional and backwards-compatible.
