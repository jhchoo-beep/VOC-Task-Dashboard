// STAY VOC 2.0 수행과제 후보 — 순수 계산 모듈(화면 없음, DB 호출 없음).
// 후보 = 지점·기간(고성은 분기)별 불편 지수 상위 3건, 자리 고정. FO 선택(task_candidates)만 저장하고 후보는 매번 계산한다.
// 숫자는 불편 지수 탭에서 그 지점을 골랐을 때와 같다(rankComplaints·cellOf·indexWithout 를 그대로 쓴다).
// 설계: docs/superpowers/specs/2026-12-01-v2-task-candidates-design.md
// 🔴 vitest 가 '@/' 별칭을 못 풀어 이 파일은 상대 경로 import 만 쓴다.
import {
  QUARTERLY, cellOf, inScope, indexWithout, monthOf, monthsOfQuarter, periodLabel, periodMonths, quarterOf, rankComplaints,
  type Cell, type Rank, type Rev, type Scope, type Star,
} from './metrics'

export const TOP_N = 3

export type DecisionKind = '진행' | '제외'
export interface Decision {
  branch: string
  period: string
  phenomenon: string
  decision: DecisionKind
  reason: string | null
  task_id: string | null
  decided_by: string | null
  decided_at: string
}
export type CandidateState = '대기' | '진행' | '제외'

export interface Evidence { reviewId: string; channel: string; score: number | null; date: string; quote: string }

export interface Candidate {
  branch: string
  period: string
  phenomenon: string
  rank: number | null          // null = 상위 3 밖(이미 고른 후보)
  r: Rank | null               // 이 기간 숫자. 고른 뒤 리뷰가 빠져 0건이면 null
  state: CandidateState
  decision: Decision | null
  series: { month: string; count: number }[]
  without: number | null       // 이 불편이 없을 때 지점 불편 지수
  evidence: Evidence[]
}

export interface BranchCandidates {
  branch: string
  period: string
  periodLabel: string
  month: string                // 후보를 본 달(과제를 이 달로 등록)
  months: string[]             // 순위를 계산한 달들
  cell: Cell
  items: Candidate[]           // 후보 = 상위 3건
  decided: Candidate[]         // 상위 3 밖인데 이미 고른 것(트리거별 줄에 점수·진행 여부를 붙이는 데만 쓴다)
}

export const periodKey = (branch: string, month: string) => (QUARTERLY.has(branch) ? quarterOf(month) : month)

function shiftMonth(month: string, d: number): string {
  const t = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + d, 1))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`
}

/** 「최근 3개월 건수」의 달들(오래된 순). 고성은 분기 안 3개월 */
export const seriesMonths = (branch: string, month: string) =>
  (QUARTERLY.has(branch) ? monthsOfQuarter(quarterOf(month)) : [shiftMonth(month, -2), shiftMonth(month, -1), month])

/** 진행이어도 이어진 과제가 지워졌으면(task_id 비어 있음) 대기 */
export function stateOf(d: Decision | null): CandidateState {
  if (!d) return '대기'
  if (d.decision === '진행') return d.task_id ? '진행' : '대기'
  return '제외'
}

export const branchLabel = (branch: string) => (branch === '제주시티' ? '제주' : branch)

/**
 * 한 지점의 후보. revs·stars 는 그 지점의 seriesMonths 범위(이상)로 받은 값이어도 된다 — 안에서 다시 거른다.
 * decisions 는 아무 기간·지점이 섞여 와도 된다.
 */
export function buildBranchCandidates(branch: string, month: string, revs: Rev[], stars: Star[], decisions: Decision[]): BranchCandidates {
  const scope = branch as Scope
  const pm = periodMonths(scope, month)
  const period = periodKey(branch, month)
  const pRevs = inScope(revs, scope, pm)
  const pStars = inScope(stars, scope, pm)
  const cell = cellOf(pRevs)
  const ranks = rankComplaints(pRevs, pStars)
  const mine = decisions.filter(d => d.branch === branch && d.period === period)
  const byPh = new Map(mine.map(d => [d.phenomenon, d]))
  const sm = seriesMonths(branch, month)
  const sStars = inScope(stars, scope, sm)
  const revById = new Map(pRevs.map(r => [r.id, r]))

  const make = (phenomenon: string, rank: number | null): Candidate => {
    const r = ranks.find(x => x.phenomenon === phenomenon) ?? null
    const d = byPh.get(phenomenon) ?? null
    return {
      branch, period, phenomenon, rank, r, state: stateOf(d), decision: d,
      series: sm.map(m => ({ month: m, count: sStars.filter(s => s.phenomenon === phenomenon && monthOf(s.date) === m).length })),
      without: r ? indexWithout(cell, r.count) : null,
      evidence: pStars.filter(s => s.phenomenon === phenomenon)
        .map(s => ({ reviewId: s.reviewId, channel: s.channel, score: revById.get(s.reviewId)?.score ?? null, date: s.date, quote: s.quote }))
        .sort((a, b) => (a.score ?? 99) - (b.score ?? 99) || a.date.localeCompare(b.date)),
    }
  }

  // 후보는 상위 3건만. 상위 3 밖에서 이미 진행 중인 과제는 트리거별 보기에서 본다(재헌 12/1)
  const items = ranks.slice(0, TOP_N).map((r, i) => make(r.phenomenon, i + 1))
  const top = new Set(items.map(c => c.phenomenon))
  const decided = mine.filter(d => !top.has(d.phenomenon)).map(d => make(d.phenomenon, null))
  return { branch, period, periodLabel: periodLabel(scope, month), month, months: pm, cell, items, decided }
}

const f1 = (x: number) => x.toFixed(1)
const mLabel = (m: string) => `${+m.slice(5, 7)}월`

/** 진행을 고를 때 등록 창에 채울 값(Global Constraints 의 제목·트리거·순위값 규칙) */
export function taskPrefill(c: Candidate, bc: BranchCandidates) {
  const lb = branchLabel(c.branch)
  const r = c.r
  const lines: string[] = []
  if (r) {
    lines.push(`${c.rank ? `${c.rank}위` : '순위 밖'} · ${r.count}건 · 그 리뷰 평균 ${r.avg ?? '-'}`)
    lines.push(`${r.count}건 ÷ 리뷰 ${bc.cell.n}건 × 100 = +${f1(r.contrib)}`)
    if (bc.cell.idx != null) lines.push(`불편 지수 ${f1(bc.cell.idx)} → 없으면 ${c.without != null ? f1(c.without) : '-'}`)
  }
  lines.push(c.series.map(s => `${mLabel(s.month)} ${s.count}`).join(' · '))
  return {
    branch: c.branch,
    // 고성도 본 달로 등록한다. 분기 마지막 달(미래 달)로 넣으면 수행과제 탭 기본 달이 그 달로 바뀌어 다른 지점 후보가 비어 보인다
    task_month: bc.month,
    title: `[${lb}] 수행과제 — ${c.phenomenon}`,
    churn_trigger: [`[${lb}] 불편 지수 — ${c.phenomenon}`],
    problem_definition: lines.join('\n'),
    review_content: c.evidence.map(e => `[${e.channel} ${e.score != null ? e.score.toFixed(1) : '-'}] ${e.quote}`).join(' / '),
    linked_review_ids: [...new Set(c.evidence.map(e => e.reviewId))],
    priority_score: r ? r.count - (r.avg ?? 0) / 100 : 0,
  }
}
export type TaskPrefill = ReturnType<typeof taskPrefill>

/** 고르는 순간의 숫자(task_candidates.snapshot) */
export function snapshotOf(c: Candidate, bc: BranchCandidates): Record<string, unknown> {
  return {
    rank: c.rank, count: c.r?.count ?? 0, avg: c.r?.avg ?? null, contrib: c.r?.contrib ?? 0,
    index: bc.cell.idx, n_reviews: bc.cell.n, review_ids: [...new Set(c.evidence.map(e => e.reviewId))],
  }
}
