import { describe, it, expect } from 'vitest'
import { apply } from '../src/index.ts'

describe('host apply', () => {
  it('is a no-op so the package appears in the host cordis.yml / Loader', () => {
    expect(apply).toBeTypeOf('function')
    expect(() => { apply() }).not.toThrow()
  })
})
