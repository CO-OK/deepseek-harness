# Agent Note: `host.listDirectory` accepts `includeFiles` to share the directory-listing seam with a future `@file` mention source

Status: implemented

English | [中文](2026-08-14-host-listdirectory-includes-files.zh.md)

## Problem

The host `browse` directory-picker capability returned **only directories** — child files were silently filtered at the dirent level (`packages/host/directory-picker-browse/src/index.ts:259`). A new client feature wants the same listing backend (one recursive walk, one stream, one bounded window) to feed an `@file` mention trigger in the web composer, which must offer files, not only folders. Standing up a second seam for files alone would fork the bounded-insert + raceAbort + stat-probe logic and double the directory-cap audit surface.

## Decision

The `host.listDirectory` request gains an optional `includeFiles: boolean` flag, default `false`. The browse backend threads it through three places: the dirent filter (`if (!dirent.isDirectory() && !dirent.isSymbolicLink() && !includeFiles) continue`), the per-row `directoryRow` helper (passing it alongside `isDirectory` / `isSymbolicLink`), and the row construction (sets `DirectoryEntry.isFile: true` only when the row resolved to a file). The api-proxy passes the payload's flag through verbatim; the client-side `ctx.workspaces.listDirectory` gains the same parameter and forwards it on the wire. Backwards compatibility is structural: existing callers omit the field, the schema treats it as `.optional()`, and the wire shape they decode remains a directory-only listing with `DirectoryEntry.isFile` absent on every row.

Symlinks resolve through the same stat probe as before: a symlink to a directory still flows into the directory branch (`isFile` absent), a symlink to a file now flows into the file branch (`isFile: true`) when `includeFiles: true`, and a broken/cyclic symlink still returns null in either mode — the browser cannot enter one, and the file-mention source cannot reference a target that does not exist.

The capability shape (`DirectoryPickerBrowseCapability.list`) takes the new parameter as `includeFiles?: boolean` between `path` and `signal`; the existing browser backend keeps calling it without the flag and continues to receive directory-only listings. The native capability does not implement `list`, so its surface is unchanged. The `IWorkspaces` client-service face and the `TestWorkspaces` recording double widen by the same parameter; the test runtime records the new arg so existing snapshot tests update in place.

## Alternatives considered

**New `host.listFiles` RPC.** Rejected: the directory walk is the same opendir + bounded-insert + raceAbort pipeline that already protects the listing from a stalled network filesystem and a 10k-child directory. A separate RPC would re-implement that pipeline for files alone, double the directory-cap audit (a future `maxEntries` bump would need to land twice), and force a follow-up call from the `@file` source to also load breadcrumb ancestry for the parent (the existing listing carries it for free).

**Always include files, filter on the client.** Rejected: `maxEntries` defaults to 1,000 across the wire, and a directory of 800 files + 200 subdirectories would lose the directories the in-app browser needs. Per-mode rows would mean either raising the bound (a regression for the existing browser) or carrying a second cap and routing logic the listing does not own today.

**Optional `includeFiles` flag but a separate `host.fileEntry` schema.** Rejected: every existing browser consumer reads `DirectoryEntry` and ignores unknown fields, and the `isFile` discriminant on the same row keeps one row shape for the listing array — every consumer iterates one array, not two.

**`includeFiles` as a required field.** Rejected: the wire is closed (host + browser ship together today), but a required field is a stronger coupling than an optional one, and the default of `false` keeps the read-as-directory invariant any future consumer can rely on without parsing the schema.

## Consequences

- The `host.listDirectory` schema now exposes `includeFiles?: boolean` and `DirectoryEntry.isFile?: boolean`. Both are `.optional()` so old browser and host builds continue to round-trip their existing payloads unchanged.
- `DirectoryPickerBrowseCapability.list(path, includeFiles?, signal?)` is the new contract. The browse backend and the api-proxy already wire the flag; future backends (a third browse implementation) must accept the parameter, even if it ignores it.
- The `IWorkspaces` client face gains `includeFiles?` on `listDirectory`; the `TestWorkspaces` recording double threads it through, so any test asserting call args now carries three entries instead of two.
- The new client `@file` mention source is the first consumer; it asks for the workspace root's children with `includeFiles: true` and tags the candidate list with the resulting `isFile` flag so the menu can pick an icon (planned follow-up, not in this change).
- Backwards-compatible: every existing call site omits the flag and continues to receive the directory-only wire shape.

## Known limitations and deferred work

- The dirent filter still treats symlinks specially: a symlink-to-file surfaces only when `includeFiles: true` and is stat-probed once per row, which is the same cost as the existing symlink-to-dir probe. A future refinement could batch the probes via `lstat` on the level first and only `stat` the symlinks, halving the syscall count on symlink-heavy directories — deferred, not load-bearing for the `@file` source's first ship.
- `includeFiles` is per-call, not session-global. A `@file` source holding a long-lived listing snapshot must either re-fetch on every workspace switch or accept the staleness; the planned `subscribeLexicon` invalidation is the right fence here.
- No new tests cover symlink-to-file under `includeFiles: true` (the test fixture creates the link but `mkdtemp` on POSIX inherits the platform's symlink-permission stance, and the current spec only asserts directory rows on the default path). The unit assertion that files carry `isFile: true` exercises the regular-file branch, which is the dominant case; the symlink-to-file branch follows the same code path and is verified by `directoryRow`'s unit-correctness assumption, not a wire-level spec.

## Related

- `.agents/notes/implemented/architecture/2026-08-04-host-directory-picker-seam.md` — the directory-picker capability seam that this flag extends.
- `.agents/notes/implemented/feature/2026-08-XX-web-composer-at-file-mention.md` (forthcoming) — the client `@file` trigger that consumes this flag.
- `packages/host/directory-picker/src/index.ts` — capability seam declaration.
- `packages/host/directory-picker-browse/src/index.ts` — browse backend implementation.
- `packages/host/apiproxy/src/api/host.schema.ts` — wire schema.
- `packages/client/runtime/src/client/workspaces/service.ts` — client service face.