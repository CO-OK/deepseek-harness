/**
 * Web composer '@' file mention plugin, browser half: registers an
 * `InputTriggerSource` over the current session's workspace root. The menu
 * lists one level of children (files + directories) the host reports via
 * `ctx.workspaces.listDirectory(path, includeFiles: true)`; a pick inserts a
 * reference chip whose model form is the literal `@<path>` text, so the
 * Agent sees a stable, copy-pasteable handle without a special token format.
 *
 * The chip path is intentional over plain-text: the source's lexical keys
 * are paths with `/` separators that the plain-text scan regex would chop
 * at the first `/`, leaving the basename-only fragment in the lexicon. A
 * chip path carries the full path through `codec.serialize` instead, and
 * the chip's label renders the basename for at-a-glance readability. The
 * `lexicon` hook is intentionally omitted: a chip-path source has nothing
 * to add to the plain-text decoration table, and `undefined` is the
 * documented "not warm" signal that the controller treats as a no-op.
 *
 * No sub-directory traversal: the menu shows the workspace root's
 * children only. Traversal (`@src/...` chains) is a deferred follow-up
 * recorded in the matching Agent Note.
 */
import type { ClientContext, WorkspaceView } from '@deepseek-ai/dsh-client-runtime/client'
import type { DirectoryEntry } from '@deepseek-ai/dsh-host-apiproxy/api'
import type {
  ClientSessionContext, InputTriggerCandidate, InputTriggerPick,
  InputTriggerServiceContract, InputTriggerSource, ReferenceCodec,
} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-runtime/client'
import { en, NS, zh, type FileMentionKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** File-mention source dictionary. */
    'file-mention': FileMentionKey
  }
}

/** Required services: trigger service for source registration and workspaces for the listing. */
export const inject = ['inputTriggers', 'workspaces', 'locale']

/** Basename of a host path (forward/back slashes both tolerated). */
function basename(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  const slash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return slash === -1 ? trimmed : trimmed.slice(slash + 1)
}

/** Trim the host realpath prefix from an absolute path when it sits under the workspace root. */
function relativeUnder(absolute: string, root: string): string {
  const a = absolute.replace(/\\/g, '/')
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '')
  if (a === r) return ''
  if (a.startsWith(`${r}/`)) return a.slice(r.length + 1)
  return absolute
}

/** A cached listing per workspace root: invalidated when the workspaces snapshot rolls. */
interface ListingCache {
  readonly root: string
  readonly entries: readonly DirectoryEntry[]
}

/**
 * Resolve and cache the workspace-root listing. The cache key is the root
 * path itself: a session switching workspaces lands on a new root, a new
 * listing fetches, and the previous one is dropped.
 * @param workspaces - injected workspace face.
 * @param session - session projection for the active scope.
 * @returns the workspace children, or undefined when no workspace is attached or the fetch fails.
 */
async function loadListing(
  workspaces: { listDirectory(path?: string, includeFiles?: boolean): Promise<{ entries: readonly DirectoryEntry[] }> },
  session: ClientSessionContext,
): Promise<ListingCache | undefined> {
  const { items } = (workspaces as unknown as { list: { getSnapshot(): { items: readonly WorkspaceView[] } } }).list.getSnapshot()
  const sessionIdValue = session.sessionId as unknown as string
  const root = ((): string | undefined => {
    for (const item of items) {
      if (item.sessionIds.some(id => (id as unknown as string) === sessionIdValue)) return item.path
    }
    return undefined
  })()
  if (root === undefined) return undefined
  try {
    const listing = await workspaces.listDirectory(root, true)
    return { root, entries: listing.entries }
  } catch {
    return undefined
  }
}

/**
 * Filter entries whose basename starts with `query` (case-sensitive). The
 * filter mirrors the existing `@subagent` source's `displayTitle.includes`
 * style: startsWith reads as the natural typeahead for filenames, and the
 * host's `includeFiles: true` listing arrives already name-sorted so the
 * returned order matches the menu's display order.
 */
function filterByQuery(entries: readonly DirectoryEntry[], query: string): DirectoryEntry[] {
  if (query === '') return entries.slice()
  return entries.filter(entry => basename(entry.path).startsWith(query))
}

/** Public shape of the registered source — useful for the HMR-safety spec. */
export interface FileMentionSource extends InputTriggerSource {
  readonly trigger: '@'
  readonly name: 'file'
  readonly codec: ReferenceCodec
}

/**
 * Client plugin body: register the `@file` source against the current
 * session's workspace root. The source owns no UI component beyond the
 * chip the input trigger pipeline already renders for `ReferenceInsert`
 * outcomes.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-file-mention: dictionaries')

  const workspaces = ctx.workspaces as unknown as {
    list: { getSnapshot(): { items: readonly WorkspaceView[] } }
    listDirectory(path?: string, includeFiles?: boolean): Promise<{ entries: readonly DirectoryEntry[] }>
  }

  const fetchListing = (session: ClientSessionContext): Promise<ListingCache | undefined> =>
    loadListing(workspaces, session)

  const codec: ReferenceCodec = {
    clipboardText: ref => `@${ref}`,
    serialize: ref => Promise.resolve(`@${ref}`),
  }

  const source: InputTriggerSource = {
    trigger: '@',
    name: 'file',
    order: 5,
    async candidates(session, { query }) {
      const cache = await fetchListing(session)
      if (cache === undefined) return []
      const matched = filterByQuery(cache.entries, query)
      const out: InputTriggerCandidate[] = matched.map(entry => ({
        name: entry.path,
        description: entry.isFile === true ? relativeUnder(entry.path, cache.root) : `dir · ${relativeUnder(entry.path, cache.root)}`,
      }))
      return out
    },
    onPick({ candidate }: InputTriggerPick) {
      return {
        insert: {
          source: 'file',
          ref: candidate.name,
          label: basename(candidate.name),
          clipboardText: `@${candidate.name}`,
        },
      }
    },
    codec,
  }

  // The `lexicon` hook is intentionally absent: this source inserts chips,
  // not plain-text references, and `undefined` is the documented "not
  // warm" signal that the controller treats as a no-op. Subscribing to the
  // workspaces snapshot lets the controller invalidate candidate fetches
  // implicitly via query changes; the source itself is roll-stable across
  // workspace switches because `fetchListing` reads the live root each call.

  const inputTriggers = ctx.get('inputTriggers') as InputTriggerServiceContract
  ctx.effect(() => inputTriggers.registerSource(source), 'ui-file-mention: @file source')
}
