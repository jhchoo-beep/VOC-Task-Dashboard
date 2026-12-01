import { describe, it, expect } from 'vitest'
import { boardSections, phenomenonOf } from './triggerBoard'
import { buildBranchCandidates, type Decision } from './candidates'
import { groupByTrigger, type Task } from './tasks'
import type { Rev, Star } from './metrics'

let seq = 0
const rev = (branch: string, score: number): Rev => ({ id: `r${++seq}`, branch, channel: 'Agoda', date: '2026-11-10', score, hasText: true, neg: 1, pos: 0 })
const star = (r: Rev, ph: string): Star => ({ id: `s${++seq}`, reviewId: r.id, branch: r.branch, channel: r.channel, date: r.date, galaxy: 'x', phenomenon: ph, owner: '', quote: 'q' })
const task = (id: string, o: Partial<Task>): Task => ({
  id, branch: '신설', task_month: '2026-11', title: id, severity: 'High', churn_trigger: [], problem_definition: null, solution: null,
  review_content: null, category: [], assignee: null, due_date: null, status: '시작전', linked_review_ids: [], link_url: null, link_label: null,
  priority_score: 0, ...o,
})
const dec = (o: Partial<Decision>): Decision => ({ branch: '신설', period: '2026-11', phenomenon: 'x', decision: '진행', reason: null, task_id: 't', decided_by: null, decided_at: '2026-12-01T00:00:00Z', ...o })

function data(decisions: Decision[]) {
  const revs: Rev[] = [], stars: Star[] = []
  const add = (ph: string, n: number) => { for (let i = 0; i < n; i++) { const r = rev('신설', 8); revs.push(r); stars.push(star(r, ph)) } }
  add('청소', 4); add('좁음', 3); add('젖음', 2); add('설명', 1)
  return buildBranchCandidates('신설', '2026-11', revs, stars, decisions)
}

describe('phenomenonOf', () => {
  it('불편 지수 트리거에서 불편 이름', () => {
    expect(phenomenonOf('[신설] 불편 지수 — 객실 좁음')).toBe('객실 좁음')
    expect(phenomenonOf('[신설] 변심 트리거 — 무엇')).toBeNull()
  })
})

describe('boardSections', () => {
  const tClean = task('t1', { churn_trigger: ['[신설] 불편 지수 — 청소'] })
  const tDesc = task('t2', { churn_trigger: ['[신설] 불편 지수 — 설명'] })
  const tOld = task('t3', { churn_trigger: ['[신설] 변심 트리거 — 옛것'] })
  const bc = data([dec({ phenomenon: '청소', task_id: 't1' }), dec({ phenomenon: '설명', task_id: 't2' }), dec({ phenomenon: '좁음', decision: '제외', task_id: null })])

  it('상위 3 후보는 과제가 없어도 줄로 나오고, 순위 → 상위 밖 진행 → 옛 트리거 순', () => {
    const secs = boardSections(groupByTrigger([tOld, tDesc, tClean]), [bc], { bare: true })
    expect(secs).toHaveLength(1)
    expect(secs[0].branch).toBe('신설')
    expect(secs[0].rows.map(r => r.key)).toEqual(['신설|청소', '신설|좁음', '신설|젖음', '신설|설명', '[신설] 변심 트리거 — 옛것'])
    const [clean, narrow, wet, desc, old] = secs[0].rows
    expect(clean.group?.tasks.map(t => t.id)).toEqual(['t1'])
    expect(clean.cand?.c.state).toBe('진행')
    expect(narrow.group).toBeNull()
    expect(narrow.cand?.c.state).toBe('제외')
    expect(wet.cand?.c.state).toBe('대기')
    expect(desc.cand?.c.rank).toBeNull()
    expect(desc.cand?.c.r?.contrib).toBe(10) // 1건 ÷ 10 × 100
    expect(old.cand).toBeNull()
  })
  it('상태 필터·검색 중이면 과제 없는 후보 줄은 뺀다', () => {
    const secs = boardSections(groupByTrigger([tClean]), [bc], { bare: false })
    expect(secs[0].rows.map(r => r.key)).toEqual(['신설|청소'])
  })
  it('과제도 후보도 없는 지점은 소제목을 만들지 않는다', () => {
    expect(boardSections([], [buildBranchCandidates('고성', '2026-11', [], [], [])], { bare: true })).toEqual([])
  })
})
