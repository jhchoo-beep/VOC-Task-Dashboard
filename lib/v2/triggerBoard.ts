// STAY VOC 2.0 수행과제 「트리거별」 목록 = 과제 트리거 묶음 + 불편 지수 후보(설계 2026-12-01, 재헌 12/1 개편).
// 불편 지수 트리거(`[지점] 불편 지수 — X`) 줄에는 후보 숫자·진행 여부를 붙이고, 과제가 아직 없는 상위 3 후보도 줄로 넣는다.
// 🔴 vitest 가 '@/' 별칭을 못 풀어 이 파일은 상대 경로 import 만 쓴다.
import type { BranchCandidates, Candidate } from './candidates'
import { BRANCHES } from './metrics'
import type { Task, TriggerGroup } from './tasks'

export const phenomenonOf = (trigger: string) => trigger.match(/^\[[^\]]+\] 불편 지수 — (.+)$/)?.[1]?.trim() ?? null

export interface BoardCand { c: Candidate; bc: BranchCandidates }
export interface BoardRow<T> { key: string; group: TriggerGroup<T> | null; cand: BoardCand | null }
export interface BoardSection<T> { branch: string; rows: BoardRow<T>[] }

const brIdx = (b: string) => { const i = (BRANCHES as readonly string[]).indexOf(b); return i < 0 ? 99 : i }

/**
 * 지점별 줄 목록. 줄 순서: 후보 순위(1~3) → 상위 3 밖이지만 고른 불편(기여분 큰 순) → 그 밖 트리거(groupByTrigger 순서).
 * bare=false(상태 필터·검색 중)이면 과제 없는 후보 줄은 넣지 않는다.
 */
export function boardSections<T extends Task>(groups: TriggerGroup<T>[], byBranch: BranchCandidates[], o: { bare: boolean }): BoardSection<T>[] {
  const idx = new Map<string, BoardCand>()
  for (const bc of byBranch) for (const c of [...bc.items, ...bc.decided]) idx.set(`${bc.branch}|${c.phenomenon}`, { c, bc })
  const used = new Set<string>()
  const secs = new Map<string, BoardRow<T>[]>()
  const push = (b: string, r: BoardRow<T>) => secs.set(b, [...(secs.get(b) ?? []), r])

  for (const g of groups) {
    const brs = [...new Set(g.tasks.map(t => t.branch).filter(Boolean) as string[])].sort((a, b) => brIdx(a) - brIdx(b))
    const b = brs.join('·') || '지점 없음'
    const ph = brs.length === 1 ? phenomenonOf(g.trigger) : null
    const k = ph ? `${b}|${ph}` : null
    const cand = k ? idx.get(k) ?? null : null
    if (cand && k) used.add(k)
    push(b, { key: cand && k ? k : g.trigger, group: g, cand })
  }
  if (o.bare) for (const bc of byBranch) for (const c of bc.items) {
    const k = `${bc.branch}|${c.phenomenon}`
    if (!used.has(k)) push(bc.branch, { key: k, group: null, cand: { c, bc } })
  }

  const order = (r: BoardRow<T>) => (r.cand ? (r.cand.c.rank ?? 10) : 100)
  return [...secs.entries()]
    .map(([branch, rows]) => ({
      branch,
      rows: rows.map((r, i) => ({ r, i }))
        .sort((a, b) => order(a.r) - order(b.r)
          || (a.r.cand && b.r.cand && a.r.cand.c.rank == null ? (b.r.cand.c.r?.contrib ?? 0) - (a.r.cand.c.r?.contrib ?? 0) : 0)
          || a.i - b.i)
        .map(x => x.r),
    }))
    .sort((a, b) => brIdx(a.branch.split('·')[0]) - brIdx(b.branch.split('·')[0]) || a.branch.split('·').length - b.branch.split('·').length)
}
