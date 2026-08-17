/**
 * ui-file-mention browser half: source registration (duplicate-name proof)
 * + fiber-teardown removal (HMR safety) against the real
 * InputTriggerService, then the source behavior contract driven directly on
 * the captured source with real ClientSessionContext projections —
 * workspace-root resolution from the workspaces list, candidate fetch via
 * the host's listDirectory (includeFiles: true), query filtering by basename
 * startsWith, pick → chip insert with the literal `@<path>` model form
 * through the codec. Direct driving is deliberate: this spec owns only the
 * source's own contract.
 */
import { Context } from '@deepseek-ai/cordis'
import { stubSettingsScope } from '@deepseek-ai/dsh-client-test-runtime'
import { describe, expect, it } from 'vitest'
import { SlotRegistry, type WorkspaceId, type WorkspaceListState, type WorkspaceView } from '@deepseek-ai/dsh-client-runtime/client'
import type { SessionId } from '@deepseek-ai/dsh-client-connection/client'
import { InputTriggerService } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type {
  ClientSessionContext, InputTriggerPick, InputTriggerSource,
} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { apply as applyLocale, inject as localeInject } from '@deepseek-ai/dsh-client-locale/client'
import { apply, inject } from '../src/client/index.ts'

const sid = (id: string): SessionId => id as SessionId

/** A single host `listDirectory` call: the (path, includeFiles) tuple and the entries to return. */
interface ListingCall {
  path?: string
  includeFiles?: boolean
  entries: { name: string; path: string; hidden: boolean; isFile?: boolean }[]
}

/** Fake root workspaces face: list snapshot, listDirectory recorder. */
function workspacesWith(views: WorkspaceView[], listings: ListingCall[] = []) {
  const snapshot: WorkspaceListState = {
    items: views,
    archivedSessionIds: [],
    state: 'idle',
    phase: 'ready',
    error: null,
    baselinesReady: true,
    recentWorkspaceId: undefined,
  } as unknown as WorkspaceListState
  const subs = new Set<() => void>()
  const calls: { path: string; includeFiles: boolean }[] = []
  return {
    list: {
      getSnapshot: () => snapshot,
      subscribe: (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn) } },
    },
    notify: () => { for (const fn of [...subs]) fn() },
    listenerCount: () => subs.size,
    async listDirectory(
      path?: string,
      includeFiles?: boolean,
    ): Promise<{ entries: readonly { name: string; path: string; hidden: boolean; isFile?: boolean }[] }> {
      calls.push({ path: path ?? '', includeFiles: includeFiles ?? false })
      const next = listings.length > 0 ? listings[0] : { path: path ?? '', entries: [] }
      return { entries: next!.entries }
    },
    calls,
  }
}

const wid = (id: string): WorkspaceId => id as WorkspaceId

async function provideSlotFaces(ctx: Context): Promise<void> {
  await ctx.plugin(SlotRegistry).await()
  ctx.slots.register({
    name: 'root',
    children: {
      'settings.general.item': { kind: 'item', scope: 'session' },
    },
  } as never, () => null)
}

async function bench(views: WorkspaceView[], listings: ListingCall[] = []): Promise<InputTriggerSource> {
  const ctx = new Context()
  let captured: InputTriggerSource | undefined
  const face = workspacesWith(views, listings)
  ctx.provide('inputTriggers', { registerSource: (src: InputTriggerSource) => { captured = src; return () => {} } })
  ctx.provide('workspaces', face)
  ctx.provide('connection', { api: { settings: {} }, isLoopback: false } as never)
  ctx.provide('remote', { $on: () => () => {} } as never)
  ctx.provide('settingsScope', { bind: () => stubSettingsScope().scope } as never)
  await provideSlotFaces(ctx)
  await ctx.plugin({ inject: localeInject, apply: applyLocale }).await()
  await ctx.plugin({ inject: [...inject], apply }).await()
  return captured!
}

const proj = (id: string): ClientSessionContext => ({ sessionId: sid(id) })

const req = (query: string) =>
  ({ query, position: 'inline' as const, signal: new AbortController().signal })

describe('apply', () => {
  it('declares the services it binds', () => {
    expect(inject).toEqual(['inputTriggers', 'workspaces', 'locale'])
  })

  it('registers the "@" file source; disposal frees the name (HMR safety)', async () => {
    const ctx = new Context()
    await ctx.plugin(InputTriggerService).await()
    ctx.provide('sessions', { list: { getSnapshot: () => ({ ids: [], byId: {}, current: undefined }), subscribe: () => () => {} } } as never)
    ctx.provide('workspaces', workspacesWith([]))
    ctx.provide('connection', { api: { settings: {} }, isLoopback: false } as never)
    ctx.provide('remote', { $on: () => () => {} } as never)
    ctx.provide('settingsScope', { bind: () => stubSettingsScope().scope } as never)
    await provideSlotFaces(ctx)
    await ctx.plugin({ inject: localeInject, apply: applyLocale }).await()
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    const inputTriggers = ctx.get('inputTriggers') as InputTriggerService
    const rival = {
      trigger: '@' as const,
      name: 'file',
      candidates: () => Promise.resolve([]),
      onPick: () => undefined,
    }
    expect(() => inputTriggers.registerSource(rival)).toThrow(/already registered/)
    await fiber.dispose()
    expect(() => inputTriggers.registerSource(rival)).not.toThrow()
  })
})

describe('candidates', () => {
  it('lists every workspace child (files + directories) with the host\'s includeFiles flag', async () => {
    const session = sid('s1')
    const views: WorkspaceView[] = [{
      workspaceId: wid('w1'),
      path: '/home/u/proj',
      title: 'proj',
      sessionIds: [session],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }]
    const listings: ListingCall[] = [{
      path: '/home/u/proj',
      entries: [
        { name: 'src', path: '/home/u/proj/src', hidden: false },
        { name: 'README.md', path: '/home/u/proj/README.md', hidden: false, isFile: true },
      ],
    }]
    const source = await bench(views, listings)
    const candidates = await source.candidates(proj('s1'), req(''))
    expect(candidates).toEqual([
      { name: '/home/u/proj/src', description: 'dir · src' },
      { name: '/home/u/proj/README.md', description: 'README.md' },
    ])
  })

  it('filters by basename startsWith (case-sensitive)', async () => {
    const session = sid('s1')
    const views: WorkspaceView[] = [{
      workspaceId: wid('w1'),
      path: '/home/u/proj',
      title: 'proj',
      sessionIds: [session],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }]
    const listings: ListingCall[] = [{
      entries: [
        { name: 'index.ts', path: '/home/u/proj/index.ts', hidden: false, isFile: true },
        { name: 'README.md', path: '/home/u/proj/README.md', hidden: false, isFile: true },
        { name: 'src', path: '/home/u/proj/src', hidden: false },
      ],
    }]
    const source = await bench(views, listings)
    expect(await source.candidates(proj('s1'), req('ind'))).toEqual([
      { name: '/home/u/proj/index.ts', description: 'index.ts' },
    ])
    expect(await source.candidates(proj('s1'), req('RE'))).toEqual([
      { name: '/home/u/proj/README.md', description: 'README.md' },
    ])
  })

  it('is candidate-less for a session with no attached workspace', async () => {
    const source = await bench([])
    expect(await source.candidates(proj('s1'), req(''))).toEqual([])
  })

  it('passes includeFiles=true to the host listing backend', async () => {
    const session = sid('s1')
    const views: WorkspaceView[] = [{
      workspaceId: wid('w1'),
      path: '/home/u/proj',
      title: 'proj',
      sessionIds: [session],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }]
    const face = workspacesWith(views, [{ entries: [] }])
    const ctx = new Context()
    let captured: InputTriggerSource | undefined
    ctx.provide('inputTriggers', { registerSource: (src: InputTriggerSource) => { captured = src; return () => {} } })
    ctx.provide('workspaces', face)
    ctx.provide('connection', { api: { settings: {} }, isLoopback: false } as never)
    ctx.provide('remote', { $on: () => () => {} } as never)
    ctx.provide('settingsScope', { bind: () => stubSettingsScope().scope } as never)
    await provideSlotFaces(ctx)
    await ctx.plugin({ inject: localeInject, apply: applyLocale }).await()
    await ctx.plugin({ inject: [...inject], apply }).await()
    await captured!.candidates(proj('s1'), req(''))
    expect(face.calls).toEqual([{ path: '/home/u/proj', includeFiles: true }])
  })
})

describe('pick → chip insert', () => {
  it('inserts a chip carrying the full path as ref and the basename as label', async () => {
    const source = await bench([])
    const pick: InputTriggerPick = {
      candidate: { name: '/home/u/proj/src/index.ts' },
      session: proj('s1'),
      position: 'inline',
      via: 'menu',
      span: { start: 0, end: 1, draftRev: 0 },
    }
    const outcome = source.onPick(pick)
    expect(outcome).toEqual({
      insert: {
        source: 'file',
        ref: '/home/u/proj/src/index.ts',
        label: 'index.ts',
        clipboardText: '@/home/u/proj/src/index.ts',
      },
    })
  })

  it('codec serializes the path into the literal @<path> model form', async () => {
    const source = await bench([])
    expect(source.codec!.clipboardText('/home/u/proj/README.md'))
      .toBe('@/home/u/proj/README.md')
    await expect(source.codec!.serialize('/home/u/proj/README.md', new AbortController().signal))
      .resolves.toBe('@/home/u/proj/README.md')
  })

  it('has no lexicon hook (chip paths do not feed the plain-text decoration table)', async () => {
    const source = await bench([])
    expect(Object.hasOwn(source, 'lexicon')).toBe(false)
    expect(Object.hasOwn(source, 'subscribeLexicon')).toBe(false)
  })
})

describe('path helpers', () => {
  it('trims a trailing backslash the same as a trailing slash', async () => {
    const source = await bench([])
    const pick: InputTriggerPick = {
      candidate: { name: 'C:\\home\\u\\proj\\src\\index.ts' },
      session: proj('s1'),
      position: 'inline',
      via: 'menu',
      span: { start: 0, end: 1, draftRev: 0 },
    }
    expect(source.onPick(pick)).toEqual({
      insert: {
        source: 'file',
        ref: 'C:\\home\\u\\proj\\src\\index.ts',
        label: 'index.ts',
        clipboardText: '@C:\\home\\u\\proj\\src\\index.ts',
      },
    })
  })

  it('returns the bare filename when the path carries no separator', async () => {
    const source = await bench([])
    const pick: InputTriggerPick = {
      candidate: { name: 'README.md' },
      session: proj('s1'),
      position: 'inline',
      via: 'menu',
      span: { start: 0, end: 1, draftRev: 0 },
    }
    expect(source.onPick(pick)).toEqual({
      insert: {
        source: 'file',
        ref: 'README.md',
        label: 'README.md',
        clipboardText: '@README.md',
      },
    })
  })

  it('falls back to the absolute path when it does not sit under the workspace root', async () => {
    const session = sid('s1')
    const views: WorkspaceView[] = [{
      workspaceId: wid('w1'),
      path: '/home/u/proj',
      title: 'proj',
      sessionIds: [session],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }]
    const listings: ListingCall[] = [{
      entries: [
        { name: 'outside.ts', path: '/elsewhere/outside.ts', hidden: false, isFile: true },
      ],
    }]
    const source = await bench(views, listings)
    expect(await source.candidates(proj('s1'), req(''))).toEqual([
      { name: '/elsewhere/outside.ts', description: '/elsewhere/outside.ts' },
    ])
  })

  it('emits an empty relativeUnder when the entry sits at the root itself', async () => {
    const session = sid('s1')
    const views: WorkspaceView[] = [{
      workspaceId: wid('w1'),
      path: '/home/u/proj',
      title: 'proj',
      sessionIds: [session],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }]
    const listings: ListingCall[] = [{
      entries: [
        { name: 'proj', path: '/home/u/proj', hidden: false, isFile: true },
      ],
    }]
    const source = await bench(views, listings)
    expect(await source.candidates(proj('s1'), req(''))).toEqual([
      { name: '/home/u/proj', description: '' },
    ])
  })

  it('finds the matching workspace even when an earlier view misses the session', async () => {
    const session = sid('s1')
    const views: WorkspaceView[] = [
      {
        workspaceId: wid('w-other'),
        path: '/home/u/other',
        title: 'other',
        sessionIds: [],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        workspaceId: wid('w1'),
        path: '/home/u/proj',
        title: 'proj',
        sessionIds: [session],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ]
    const face = workspacesWith(views, [{ entries: [] }])
    const ctx = new Context()
    let captured: InputTriggerSource | undefined
    ctx.provide('inputTriggers', { registerSource: (src: InputTriggerSource) => { captured = src; return () => {} } })
    ctx.provide('workspaces', face)
    ctx.provide('connection', { api: { settings: {} }, isLoopback: false } as never)
    ctx.provide('remote', { $on: () => () => {} } as never)
    ctx.provide('settingsScope', { bind: () => stubSettingsScope().scope } as never)
    await provideSlotFaces(ctx)
    await ctx.plugin({ inject: localeInject, apply: applyLocale }).await()
    await ctx.plugin({ inject: [...inject], apply }).await()
    await captured!.candidates(proj('s1'), req(''))
    expect(face.calls[0]!.path).toBe('/home/u/proj')
  })

  it('swallows a host listing failure and returns an empty candidate list', async () => {
    const session = sid('s1')
    const views: WorkspaceView[] = [{
      workspaceId: wid('w1'),
      path: '/home/u/proj',
      title: 'proj',
      sessionIds: [session],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }]
    const face: { list: unknown; listDirectory: () => Promise<never> } = {
      list: {
        getSnapshot: () => ({
          items: views, archivedSessionIds: [], state: 'idle', phase: 'ready',
          error: null, baselinesReady: true, recentWorkspaceId: undefined,
        } as unknown as WorkspaceListState),
        subscribe: () => () => {},
      },
      async listDirectory() { throw new Error('boom') },
    }
    const ctx = new Context()
    let captured: InputTriggerSource | undefined
    ctx.provide('inputTriggers', { registerSource: (src: InputTriggerSource) => { captured = src; return () => {} } })
    ctx.provide('workspaces', face as never)
    ctx.provide('connection', { api: { settings: {} }, isLoopback: false } as never)
    ctx.provide('remote', { $on: () => () => {} } as never)
    ctx.provide('settingsScope', { bind: () => stubSettingsScope().scope } as never)
    await provideSlotFaces(ctx)
    await ctx.plugin({ inject: localeInject, apply: applyLocale }).await()
    await ctx.plugin({ inject: [...inject], apply }).await()
    expect(await captured!.candidates(proj('s1'), req(''))).toEqual([])
  })

  it('matches entries whose basename starts with the query (case-sensitive)', async () => {
    const session = sid('s1')
    const views: WorkspaceView[] = [{
      workspaceId: wid('w1'),
      path: '/home/u/proj',
      title: 'proj',
      sessionIds: [session],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }]
    const source = await bench(views, [{
      entries: [
        { name: 'src', path: '/home/u/proj/src', hidden: false },
      ],
    }])
    expect(await source.candidates(proj('s1'), req('S'))).toEqual([])
    expect(await source.candidates(proj('s1'), req('s'))).toEqual([
      { name: '/home/u/proj/src', description: 'dir · src' },
    ])
  })
})
