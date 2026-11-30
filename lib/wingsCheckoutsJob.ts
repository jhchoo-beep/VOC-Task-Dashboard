// Wings 채널별 체크아웃 → ota_channel_checkouts. 크론 라우트(app/api/cron/wings-checkouts)와
// 소급 스크립트(scripts/backfill-wings-checkouts.ts)가 같은 흐름을 쓴다.
//   1) ota_scores 스냅샷 날짜로 property(지점×채널)별 구간을 정한다(planIntervals)
//   2) 지점마다 Wings에 한 번 로그인해 구간 전체의 퇴실(+연박 판정용 입실)을 받는다
//   3) 채널별로 센다(countBranchDaily) → 4) 손 입력 행은 건드리지 않고 자동 행만 쓴다(planCheckoutWrites)
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  BRANCH_KEY_BY_NAME, OUTSIDE_OTA, WINGS_BRANCHES, countBranchDaily, outsideByAccount, planCheckoutWrites, sumInterval, toStayRow,
  type CheckoutInterval, type CheckoutPlanRow, type ExistingCheckout, type WingsBranchKey,
} from './wingsCheckouts'
import { fetchArrivals, fetchDepartures, fetchInhouseLegacy, openWingsSession, type WingsCreds } from './wingsClient'

export interface PropertyRow { property_id: number; branch: string; ota_name: string }

export interface IntervalResult extends CheckoutInterval {
  branch: string; ota: string
  checkouts: number; rows: number; excluded: number
}
export interface BranchOutside { branch: string; weekStart: string; from: string; to: string; accounts: { account: string; checkouts: number; otaMarket: number }[] }
export interface BranchMeta { branch: string; from: string; to: string; rowsCo: number; excludedYeonbak: number; jjcUnparsedMarker: number }

export interface ComputeResult { intervals: IntervalResult[]; outside: BranchOutside[]; meta: BranchMeta[]; errors: { branch: string; error: string }[] }

/**
 * partnerMode
 *   'arrival' (기본) — 연박 '다음 조각' 후보 = 구간 안에 입실한 CI·CO 행(조회는 CH 도 받지만 짝 후보에서는 뺀다 — CH 의미가 정본에 없어 원본과 같은 쪽으로 둔다). 한 주씩 끊어 셀 때 주 끝에서
 *                       다음 조각이 이미 퇴실(CO)한 경우도 잡는다.
 *   'legacy'          — 원본 wings_checkouts.py 와 똑같이: 끝날짜 기준 45일 안에 입실한 CI 행만. 원본 대조용.
 */
export async function computeCheckouts(
  properties: PropertyRow[], intervals: CheckoutInterval[], credsFor: (b: WingsBranchKey) => WingsCreds,
  opts: { partnerMode?: 'arrival' | 'legacy'; applySeamGs?: boolean; timeoutMs?: number } = {},
): Promise<ComputeResult> {
  const propById = new Map(properties.map(p => [p.property_id, p]))
  const byBranch = new Map<WingsBranchKey, CheckoutInterval[]>()
  for (const iv of intervals) {
    const p = propById.get(iv.propertyId); if (!p) continue
    const key = BRANCH_KEY_BY_NAME[p.branch]; if (!key) continue
    if (!byBranch.has(key)) byBranch.set(key, [])
    byBranch.get(key)!.push(iv)
  }

  const result: ComputeResult = { intervals: [], outside: [], meta: [], errors: [] }
  // 지점끼리는 서로 다른 계정·세션이라 병렬로 돈다(크론 시간 제한 안에 4지점을 끝내려고)
  await Promise.all([...byBranch.entries()].map(async ([key, ivs]) => {
    const name = WINGS_BRANCHES[key].name
    try {
      const from = ivs.reduce((m, x) => (x.from < m ? x.from : m), ivs[0].from)
      const to = ivs.reduce((m, x) => (x.to > m ? x.to : m), ivs[0].to)
      const s = await openWingsSession(key, credsFor(key), { timeoutMs: opts.timeoutMs })
      const dep = (await fetchDepartures(s, key, from, to)).map(r => toStayRow(r))
      const seamBranch = key === 'ssd' || key === 'ddm' || (key === 'gs' && opts.applySeamGs)
      let partners: ReturnType<typeof toStayRow>[] = []
      if (seamBranch) {
        const rawP = opts.partnerMode === 'legacy'
          ? await fetchInhouseLegacy(s, key, addDaysLocal(to, -45), to)
          : await fetchArrivals(s, key, from, to)
        partners = rawP.map(r => toStayRow(r)).filter(r => opts.partnerMode === 'legacy' ? true : r.status === 'CI' || r.status === 'CO')
      }
      const d = countBranchDaily(key, dep, partners, { applySeamGs: opts.applySeamGs })
      result.meta.push({ branch: name, from, to, rowsCo: d.rowsCo, excludedYeonbak: d.excludedYeonbak, jjcUnparsedMarker: d.jjcUnparsedMarker })
      const weeks = new Map<string, CheckoutInterval>()
      for (const iv of ivs) {
        const p = propById.get(iv.propertyId)!
        const c = sumInterval(d, p.ota_name, iv.from, iv.to)
        result.intervals.push({ ...iv, branch: name, ota: p.ota_name, checkouts: c.checkouts, rows: c.rows, excluded: c.excluded })
        weeks.set(`${iv.from}|${iv.to}`, iv)
      }
      for (const iv of weeks.values()) {
        result.outside.push({ branch: name, weekStart: iv.weekStart, from: iv.from, to: iv.to, accounts: outsideByAccount(d, iv.from, iv.to) })
      }
    } catch (e: any) {
      // 한 지점이 실패해도 나머지 지점은 쓴다. 비밀번호·이용객 정보는 오류 문구에 없다(wingsClient 가 싣지 않는다).
      result.errors.push({ branch: name, error: String(e?.message ?? e) })
    }
  }))
  result.intervals.sort((a, b) => a.branch.localeCompare(b.branch) || a.ota.localeCompare(b.ota) || a.weekStart.localeCompare(b.weekStart))
  result.outside.sort((a, b) => a.branch.localeCompare(b.branch) || a.weekStart.localeCompare(b.weekStart))
  return result
}

function addDaysLocal(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10)
}

export { OUTSIDE_OTA }

// ── DB ────────────────────────────────────────────────────────────────
async function selectAll<T>(db: SupabaseClient, table: string, cols: string, build: (q: any) => any = q => q): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(db.from(table).select(cols)).range(from, from + 999)
    if (error) throw new Error(`${table} 조회 실패: ${error.message}`)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

export async function loadProperties(db: SupabaseClient): Promise<PropertyRow[]> {
  return selectAll<PropertyRow>(db, 'ota_properties', 'property_id,branch,ota_name', q => q.eq('active', true).order('property_id'))
}

export async function loadSnapshotDates(db: SupabaseClient): Promise<Map<number, string[]>> {
  const rows = await selectAll<{ property_id: number; recorded_at: string }>(db, 'ota_scores', 'property_id,recorded_at', q => q.order('id'))
  const m = new Map<number, string[]>()
  for (const r of rows) { if (!m.has(r.property_id)) m.set(r.property_id, []); m.get(r.property_id)!.push(r.recorded_at) }
  return m
}

/** source 칸이 아직 없어도(마이그레이션 전) 읽히도록 '*' 로 읽는다 — 없으면 전부 손 입력으로 본다(sourceOf). */
export async function loadExistingCheckouts(db: SupabaseClient): Promise<ExistingCheckout[]> {
  return selectAll<ExistingCheckout>(db, 'ota_channel_checkouts', '*', q => q.order('id'))
}

export function planFromResult(res: ComputeResult, existing: ExistingCheckout[]): CheckoutPlanRow[] {
  return planCheckoutWrites(res.intervals.map(r => ({ property_id: r.propertyId, week_start: r.weekStart, checkout_count: r.checkouts })), existing)
}

/** insert·update 행만 source='wings' 로 쓴다. keep-manual·same 은 건드리지 않는다.
 *  🔴 계획을 세운 뒤 쓰기 전 사이에 누가 손으로 같은 주를 넣어도 덮지 않도록 쓰는 쪽에서 다시 거른다:
 *     새 행 = 충돌하면 건너뛰는 insert / 갱신 = source='wings' 인 행만 update. */
export async function applyPlan(db: SupabaseClient, plan: CheckoutPlanRow[]): Promise<number> {
  const now = new Date().toISOString()
  const toRow = (p: CheckoutPlanRow) => ({ property_id: p.property_id, week_start: p.week_start, checkout_count: p.checkout_count, source: 'wings', updated_at: now })
  const inserts = plan.filter(p => p.action === 'insert').map(toRow)
  const updates = plan.filter(p => p.action === 'update')
  for (let i = 0; i < inserts.length; i += 500) {
    const { error } = await db.from('ota_channel_checkouts').upsert(inserts.slice(i, i + 500), { onConflict: 'property_id,week_start', ignoreDuplicates: true })
    if (error) throw new Error(`ota_channel_checkouts 쓰기 실패: ${error.message}`)
  }
  for (const u of updates) {
    const { error } = await db.from('ota_channel_checkouts')
      .update({ checkout_count: u.checkout_count, updated_at: now })
      .eq('property_id', u.property_id).eq('week_start', u.week_start).eq('source', 'wings')
    if (error) throw new Error(`ota_channel_checkouts 갱신 실패: ${error.message}`)
  }
  return inserts.length + updates.length
}
