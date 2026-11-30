import { describe, expect, it } from 'vitest'
import { PAGE, fetchPages } from './pagedFetch'

// 가짜 표: n 행. build 가 받은 범위만 돌려준다(PostgREST range 처럼)
function table(n: number, failAt?: number) {
  const calls: number[] = []
  const build = (from: number, to: number) => {
    calls.push(from)
    if (failAt != null && from === failAt) return Promise.resolve({ data: null, error: { message: 'boom' } })
    const rows = Array.from({ length: Math.max(0, Math.min(to, n - 1) - from + 1) }, (_, i) => from + i)
    return Promise.resolve({ data: rows, error: null })
  }
  return { build, calls }
}

describe('fetchPages', () => {
  it.each([0, 1, 999, 1000, 1001, 1241, 2000, 2999, 3001, 12933])('%i행 표를 빠짐없이, 순서대로, 한 번씩 읽는다', async n => {
    const t = table(n)
    const rows = await fetchPages(t.build)
    expect(rows).toEqual(Array.from({ length: n }, (_, i) => i))
  })

  it('페이지를 두 개씩 동시에 요청해 1241행을 한 번의 왕복으로 읽는다', async () => {
    const t = table(1241)
    await fetchPages(t.build)
    expect(t.calls).toEqual([0, PAGE])
  })

  it('width 1 이면 예전처럼 한 페이지씩 읽는다', async () => {
    const t = table(1241)
    await fetchPages(t.build, { width: 1 })
    expect(t.calls).toEqual([0, PAGE])
    const rows = await fetchPages(table(999).build, { width: 1 })
    expect(rows.length).toBe(999)
  })

  it('필요한 페이지에서 오류가 나면 던진다', async () => {
    await expect(fetchPages(table(1500, PAGE).build, { onError: m => new Error(`x: ${m}`) })).rejects.toThrow('x: boom')
  })
})
