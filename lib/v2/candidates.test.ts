import { describe, it, expect } from 'vitest'
import { buildBranchCandidates, periodKey, seriesMonths, stateOf, taskPrefill, type Decision } from './candidates'
import { inScope, rankComplaints, type Rev, type Star } from './metrics'

let seq = 0
const rev = (branch: string, date: string, score: number | null, neg = 1): Rev =>
  ({ id: `r${++seq}`, branch, channel: 'Trip.com', date, score, hasText: true, neg, pos: 0 })
const star = (r: Rev, phenomenon: string, quote = '인용'): Star =>
  ({ id: `s${++seq}`, reviewId: r.id, branch: r.branch, channel: r.channel, date: r.date, galaxy: '청결', phenomenon, owner: 'CM', quote })
const dec = (o: Partial<Decision>): Decision =>
  ({ branch: '신설', period: '2026-11', phenomenon: 'x', decision: '진행', reason: null, task_id: 't1', decided_by: null, decided_at: '2026-12-01T00:00:00Z', ...o })

/** 신설 11월: A 3건, B 2건(평균 낮음), C 2건, D 1건, E 1건 */
function novSinseol() {
  const revs: Rev[] = []
  const stars: Star[] = []
  const add = (ph: string, score: number, date = '2026-11-10') => { const r = rev('신설', date, score); revs.push(r); stars.push(star(r, ph)) }
  add('A', 9); add('A', 8); add('A', 7)
  add('B', 5); add('B', 6)
  add('C', 9); add('C', 9)
  add('D', 8); add('E', 8)
  return { revs, stars }
}

describe('periodKey / seriesMonths', () => {
  it('고성은 분기 키, 나머지는 달', () => {
    expect(periodKey('고성', '2026-11')).toBe('2026-Q4')
    expect(periodKey('신설', '2026-11')).toBe('2026-11')
  })
  it('달 지점은 고른 달과 앞 2개월, 고성은 분기 3개월', () => {
    expect(seriesMonths('신설', '2026-11')).toEqual(['2026-09', '2026-10', '2026-11'])
    expect(seriesMonths('신설', '2026-01')).toEqual(['2025-11', '2025-12', '2026-01'])
    expect(seriesMonths('고성', '2026-11')).toEqual(['2026-10', '2026-11', '2026-12'])
  })
})

describe('buildBranchCandidates', () => {
  it('top3 matches rankComplaints', () => {
    const { revs, stars } = novSinseol()
    const bc = buildBranchCandidates('신설', '2026-11', revs, stars, [])
    const ranks = rankComplaints(inScope(revs, '신설', ['2026-11']), inScope(stars, '신설', ['2026-11']))
    expect(bc.items.map(c => c.r)).toEqual(ranks.slice(0, 3))
    expect(bc.items.map(c => c.rank)).toEqual([1, 2, 3])
    expect(bc.items.map(c => c.r?.phenomenon)).toEqual(['A', 'B', 'C'])
    expect(bc.items.every(c => c.state === '대기')).toBe(true)
    expect(bc.period).toBe('2026-11')
  })
  it('excluded keeps its slot', () => {
    const { revs, stars } = novSinseol()
    const bc = buildBranchCandidates('신설', '2026-11', revs, stars, [dec({ phenomenon: 'B', decision: '제외', task_id: null, reason: '하드웨어' })])
    expect(bc.items).toHaveLength(3)
    expect(bc.items[1].state).toBe('제외')
    expect(bc.items[1].decision?.reason).toBe('하드웨어')
  })
  it('후보는 상위 3건만 — 상위 3 밖에서 이미 진행 중인 것은 붙이지 않는다(재헌 12/1)', () => {
    const { revs, stars } = novSinseol()
    const bc = buildBranchCandidates('신설', '2026-11', revs, stars, [dec({ phenomenon: 'D' })])
    expect(bc.items.map(c => c.phenomenon)).toEqual(['A', 'B', 'C'])
    expect(bc.decided.map(c => c.phenomenon)).toEqual(['D'])
    expect(bc.decided[0]).toMatchObject({ rank: null, state: '진행' })
  })
  it('다른 기간·다른 지점 결정은 무시한다', () => {
    const { revs, stars } = novSinseol()
    const bc = buildBranchCandidates('신설', '2026-11', revs, stars, [dec({ phenomenon: 'D', period: '2026-10' }), dec({ phenomenon: 'E', branch: '동대문' })])
    expect(bc.items).toHaveLength(3)
  })
  it('orphan 진행 is pending', () => {
    expect(stateOf(dec({ task_id: null }))).toBe('대기')
    expect(stateOf(dec({}))).toBe('진행')
    expect(stateOf(null)).toBe('대기')
  })
  it('fewer than 3', () => {
    const r1 = rev('고성', '2026-11-02', 8), r2 = rev('고성', '2026-10-02', 9)
    const bc = buildBranchCandidates('고성', '2026-11', [r1, r2], [star(r1, 'P'), star(r2, 'Q')], [])
    expect(bc.items).toHaveLength(2)
    expect(bc.period).toBe('2026-Q4')
    expect(bc.cell.n).toBe(2)
  })
  it('no reviews', () => {
    const bc = buildBranchCandidates('제주시티', '2026-11', [], [], [])
    expect(bc.items).toHaveLength(0)
    expect(bc.cell.idx).toBeNull()
  })
  it('series counts per month', () => {
    const { revs, stars } = novSinseol()
    const add = (date: string) => { const r = rev('신설', date, 9); revs.push(r); stars.push(star(r, 'A')) }
    add('2026-09-03'); add('2026-10-03'); add('2026-10-05')
    const bc = buildBranchCandidates('신설', '2026-11', revs, stars, [])
    expect(bc.items[0].series.map(s => s.count)).toEqual([1, 2, 3])
    expect(bc.cell.n).toBe(9) // 순위·지수는 11월만
  })
  it('without = 이 불편이 없을 때 지수', () => {
    const { revs, stars } = novSinseol()
    const bc = buildBranchCandidates('신설', '2026-11', revs, stars, [])
    expect(bc.cell.idx).toBe(100) // 9건 ÷ 9 × 100
    expect(bc.items[0].without).toBe(66.7) // (9 − 3) ÷ 9 × 100
  })
})

describe('taskPrefill', () => {
  function clean7() {
    const revs: Rev[] = []
    const stars: Star[] = []
    const scores = [4, 6.5, 7.2, 7.5, 7.6, 9, 9.02]
    scores.forEach((s, i) => { const r = rev('신설', `2026-11-${String(i + 2).padStart(2, '0')}`, s); revs.push(r); stars.push(star(r, '투숙 중 객실 청소 미제공', `인용${i}`)) })
    for (let i = 0; i < 76; i++) revs.push(rev('신설', '2026-11-20', 10, 0))
    return { revs, stars }
  }
  it('신설 청소 7건 / 리뷰 83', () => {
    const { revs, stars } = clean7()
    const bc = buildBranchCandidates('신설', '2026-11', revs, stars, [])
    const p = taskPrefill(bc.items[0], bc)
    expect(p.title).toBe('[신설] 수행과제 — 투숙 중 객실 청소 미제공')
    expect(p.churn_trigger).toEqual(['[신설] 불편 지수 — 투숙 중 객실 청소 미제공'])
    expect(p.task_month).toBe('2026-11')
    expect(p.priority_score).toBeCloseTo(7 - 0.0726, 4)
    expect(p.problem_definition).toContain('7건 ÷ 리뷰 83건 × 100 = +8.4')
    expect(p.linked_review_ids).toHaveLength(7)
    expect(p.review_content).toContain('[Trip.com 4.0] 인용0')
  })
  it('고성도 후보를 본 달로 등록(분기 마지막 달로 넘기면 기본 화면이 미래 달로 바뀜), 제주시티는 [제주]', () => {
    const g = rev('고성', '2026-10-05', 8), j = rev('제주시티', '2026-11-05', 7)
    const bg = buildBranchCandidates('고성', '2026-11', [g], [star(g, 'P')], [])
    expect(taskPrefill(bg.items[0], bg).task_month).toBe('2026-11')
    const bj = buildBranchCandidates('제주시티', '2026-11', [j], [star(j, '주차비 별도 부과')], [])
    expect(taskPrefill(bj.items[0], bj).title).toBe('[제주] 수행과제 — 주차비 별도 부과')
  })
})
