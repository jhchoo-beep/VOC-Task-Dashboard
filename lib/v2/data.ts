// STAY VOC 2.0 — 서버 쪽 조회. 계산은 lib/v2/metrics.ts, 여기서는 읽기만 한다.
// 🔴 PostgREST 는 한 응답에 1000행이 상한이라 1000행씩 이어 받고, PK로 정렬해 페이지가 겹치지 않게 한다.
//    페이지는 두 개씩 동시에 받는다(lib/pagedFetch.ts). 결과는 한 페이지씩 받을 때와 같다.
import { supabase } from '../supabase'
import { fetchPages as pageAll } from '../pagedFetch'
import { BRANCHES, type Rev, type Star } from './metrics'
import { buildBranchCandidates, periodKey, seriesMonths, type BranchCandidates, type Decision } from './candidates'

interface RevRow { review_id: string; branch: string; channel: string | null; review_date: string; week_label: string | null; score10: number | string | null; has_text: boolean | null; neg_count: number | null; pos_count: number | null }
interface StarRow { id: string; review_id: string; branch: string; channel: string | null; star_date: string; galaxy: string | null; phenomenon: string; owner: string | null; quote: string | null }

const toRev = (r: RevRow): Rev => ({
  id: r.review_id, branch: r.branch, channel: r.channel ?? '', date: r.review_date, week: r.week_label ?? undefined,
  score: r.score10 == null ? null : Number(r.score10), hasText: !!r.has_text,
  neg: r.neg_count ?? 0, pos: r.pos_count ?? 0,
})
const toStar = (s: StarRow): Star => ({
  id: s.id, reviewId: s.review_id, branch: s.branch, channel: s.channel ?? '', date: s.star_date,
  galaxy: s.galaxy ?? '기타', phenomenon: s.phenomenon, owner: s.owner ?? '', quote: s.quote ?? '',
})

export interface V2Base {
  revs: Rev[]
  stars: Star[]
  analyzedAt: string | null
  error: string | null
}

export async function getV2Base(): Promise<V2Base> {
  try {
    const [revRows, starRows, last] = await Promise.all([
      pageAll<RevRow>((a, b) => supabase.from('voc_review_analysis')
        .select('review_id,branch,channel,review_date,week_label,score10,has_text,neg_count,pos_count').order('review_id').range(a, b)),
      pageAll<StarRow>((a, b) => supabase.from('voc_stars')
        .select('id,review_id,branch,channel,star_date,galaxy,phenomenon,owner,quote').eq('polarity', 'neg').order('id').range(a, b)),
      supabase.from('voc_review_analysis').select('analyzed_at').order('analyzed_at', { ascending: false }).limit(1)
        .then(r => (r.data?.[0]?.analyzed_at as string | undefined) ?? null),
    ])
    return {
      revs: revRows.map(toRev),
      stars: starRows.map(toStar),
      analyzedAt: last,
      error: null,
    }
  } catch (e) {
    console.error('v2 조회 실패', (e as Error).message)
    return { revs: [], stars: [], analyzedAt: null, error: 'VOC 2.0 분석 데이터를 읽지 못했습니다.' }
  }
}

export interface ReviewText { id: string; text: string; original: string | null }

/** 리뷰 원문(한국어 번역 우선). id 가 많으면 100개씩 나눠 읽는다(GET 주소 길이). 나눈 묶음은 동시에 요청한다 */
export async function getReviewTexts(ids: string[]): Promise<Record<string, ReviewText>> {
  const out: Record<string, ReviewText> = {}
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100))
  const results = await Promise.all(chunks.map(chunk => supabase.from('reviews').select('id,content,content_ko').in('id', chunk)))
  for (const { data, error } of results) {
    if (error) { console.error('리뷰 원문 조회 실패', error.message); continue }
    for (const r of data ?? []) {
      const ko = (r.content_ko as string | null)?.trim()
      const orig = (r.content as string | null)?.trim() ?? ''
      out[r.id as string] = { id: r.id as string, text: ko || orig, original: ko && ko !== orig ? orig : null }
    }
  }
  return out
}

export interface TaskBrief { id: string; branch: string; title: string; status: string; task_month: string | null; due_date: string | null; assignee: string | null }

export async function getTaskBriefs(): Promise<TaskBrief[]> {
  const { data, error } = await supabase.from('tasks')
    .select('id,branch,title,status,task_month,due_date,assignee').order('created_at', { ascending: false })
  if (error) { console.error('수행과제 조회 실패', error.message); return [] }
  return (data ?? []) as TaskBrief[]
}

// ─── 수행과제 후보(설계 2026-12-01-v2-task-candidates) ─────────────────
// 불편 지수 탭처럼 전 기간을 읽지 않고, 지점별 「최근 3개월」(고성은 분기) 범위만 읽는다.

export interface CandidateData { byBranch: BranchCandidates[]; texts: Record<string, ReviewText>; error: string | null }

const lastDay = (m: string) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10)

export async function getCandidateData(month: string): Promise<CandidateData> {
  try {
    const all = BRANCHES.flatMap(b => seriesMonths(b, month)).sort()
    const from = `${all[0]}-01`, to = lastDay(all[all.length - 1])
    const periods = [...new Set(BRANCHES.map(b => periodKey(b, month)))]
    const [revRows, starRows, decRes] = await Promise.all([
      pageAll<RevRow>((a, b) => supabase.from('voc_review_analysis')
        .select('review_id,branch,channel,review_date,week_label,score10,has_text,neg_count,pos_count')
        .gte('review_date', from).lte('review_date', to).order('review_id').range(a, b)),
      pageAll<StarRow>((a, b) => supabase.from('voc_stars')
        .select('id,review_id,branch,channel,star_date,galaxy,phenomenon,owner,quote').eq('polarity', 'neg')
        .gte('star_date', from).lte('star_date', to).order('id').range(a, b)),
      supabase.from('task_candidates').select('branch,period,phenomenon,decision,reason,task_id,decided_by,decided_at').in('period', periods),
    ])
    // 표가 아직 없으면(마이그레이션 전) 결정 없이 후보만 보인다
    if (decRes.error) console.warn('task_candidates 조회 실패(결정 없이 표시)', decRes.error.message)
    const revs = revRows.map(toRev)
    const stars = starRows.map(toStar)
    const decisions = (decRes.data ?? []) as Decision[]
    const byBranch = BRANCHES.map(b => buildBranchCandidates(b, month, revs.filter(r => r.branch === b), stars.filter(s => s.branch === b), decisions))
    const ids = [...new Set(byBranch.flatMap(bc => bc.items.flatMap(c => c.evidence.map(e => e.reviewId))))]
    const texts = await getReviewTexts(ids)
    return { byBranch, texts, error: null }
  } catch (e) {
    console.error('수행과제 후보 조회 실패', (e as Error).message)
    return { byBranch: [], texts: {}, error: '후보를 읽지 못했습니다.' }
  }
}
