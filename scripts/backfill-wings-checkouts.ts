/**
 * 리뷰 작성률 분모(ota_channel_checkouts)를 과거 주까지 Wings에서 소급해 채운다. 🔴 이 PC(국내 IP)에서만.
 *
 *   npx tsx scripts/backfill-wings-checkouts.ts --out <폴더>                 dry-run(기본) — 표만 뽑고 쓰지 않는다
 *   npx tsx scripts/backfill-wings-checkouts.ts --out <폴더> --apply         자동 행(source='wings')만 쓴다
 *   옵션: --from-week 2026-03-23 --to-week 2026-11-23 (week_start 범위) · --env <wings.env 경로>
 *         --compare-legacy (연박 후보를 원본 스크립트 방식으로 — 원본 대조용, 쓰기와 같이 쓰지 말 것)
 *
 * 범위: 작성률 화면이 다루는 첫 주(채널 두 번째 스냅샷)부터, 오늘(KST) 전에 끝난 마지막 스냅샷까지.
 * 🔴 손 입력 행(source='manual', 또는 마이그레이션 전이라 source 가 없는 행)은 절대 덮어쓰지 않는다 —
 *    dry-run 표에 Wings 값과 나란히 보여 주기만 한다.
 * 🔴 --apply 전에 docs/superpowers/migrations/2026-11-30-ota-checkouts-source.sql 이 적용돼 있어야 한다.
 *
 * 접속 정보(파일에 적지 말고 실행할 때 넣는다):
 *   NEXT_PUBLIC_SUPABASE_URL=… NEXT_PUBLIC_SUPABASE_ANON_KEY=… npx tsx scripts/backfill-wings-checkouts.ts …
 *   Wings 계정 = secrets/wings.env (기본 C:\Users\MGRV\.claude\secrets\wings.env). 값을 출력·저장하지 않는다.
 * 출력: <out>/backfill.json (구간별 값·계획) · <out>/backfill.md (지점×채널×주 표, 손 입력 비교, OTA 밖 판매처)
 *       이용객 이름·연락처·비고는 어떤 출력에도 없다.
 */
import { createClient } from '@supabase/supabase-js'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { kstToday, planIntervals, type WingsBranchKey } from '../lib/wingsCheckouts'
import { credsFromEnv } from '../lib/wingsClient'
import { applyPlan, computeCheckouts, loadExistingCheckouts, loadProperties, loadSnapshotDates, planFromResult } from '../lib/wingsCheckoutsJob'

const argv = process.argv.slice(2)
const opt = (n: string, d?: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d)
const OUT = opt('--out') ?? ''
const APPLY = argv.includes('--apply')
const LEGACY = argv.includes('--compare-legacy')
if (!OUT) { console.error('--out <폴더> 필요'); process.exit(2) }
if (APPLY && LEGACY) { console.error('--compare-legacy 는 대조용이다. --apply 와 같이 쓰지 않는다'); process.exit(2) }

function loadWingsEnv(file: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const l of readFileSync(file, 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2].trim() }
  return env
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY 를 실행할 때 넣어 주세요')
  const db = createClient(url, key)
  const wenv = loadWingsEnv(opt('--env', 'C:\\Users\\MGRV\\.claude\\secrets\\wings.env')!)

  const [properties, snaps, existing] = await Promise.all([loadProperties(db), loadSnapshotDates(db), loadExistingCheckouts(db)])
  const intervals = planIntervals(snaps, kstToday(), { fromWeek: opt('--from-week'), toWeek: opt('--to-week') })
  console.log(`구간 ${intervals.length}개 (property ${new Set(intervals.map(i => i.propertyId)).size}개) · ${intervals[0]?.weekStart} ~ ${intervals.reduce((m, x) => x.weekStart > m ? x.weekStart : m, '')}`)

  const res = await computeCheckouts(properties, intervals, (b: WingsBranchKey) => credsFromEnv(b, wenv), {
    partnerMode: LEGACY ? 'legacy' : 'arrival', timeoutMs: 60000,
  })
  for (const e of res.errors) console.error(`[실패] ${e.branch}: ${e.error}`)
  const plan = planFromResult(res, existing)

  mkdirSync(OUT, { recursive: true })
  writeFileSync(path.join(OUT, 'backfill.json'), JSON.stringify({ generatedAt: new Date().toISOString(), partnerMode: LEGACY ? 'legacy' : 'arrival', meta: res.meta, errors: res.errors, intervals: res.intervals, plan, outside: res.outside }, null, 1))
  writeFileSync(path.join(OUT, 'backfill.md'), renderMd(res, plan, existing))

  const count = (a: string) => plan.filter(p => p.action === a).length
  console.log(`계획: insert ${count('insert')} · update ${count('update')} · same ${count('same')} · 손 입력 보존 ${count('keep-manual')}`)
  for (const m of res.meta) console.log(`${m.branch} ${m.from}~${m.to}: CO ${m.rowsCo}행, 연박 제외 ${m.excludedYeonbak}${m.jjcUnparsedMarker ? `, 조각번호 해독 실패 ${m.jjcUnparsedMarker}` : ''}`)
  if (APPLY) {
    if (res.errors.length) console.error('실패한 지점이 있어도 성공한 지점은 쓴다')
    const n = await applyPlan(db, plan)
    console.log(`쓰기 완료: ${n}행 (source='wings')`)
  } else {
    console.log(`dry-run — 쓰지 않았다. 표: ${path.join(OUT, 'backfill.md')}`)
  }
}

function renderMd(res: Awaited<ReturnType<typeof computeCheckouts>>, plan: ReturnType<typeof planFromResult>, existing: { property_id: number; week_start: string; checkout_count: number; source?: string | null }[]) {
  const L: string[] = []
  L.push(`# Wings 채널별 체크아웃 소급 (dry-run)`, '', `생성 ${new Date().toISOString()} · 연박 후보 방식 ${LEGACY ? 'legacy(원본과 동일)' : 'arrival'}`, '')
  L.push('표 칸 = Wings 값. `147→150` 은 손 입력 147 이 있어 보존(덮어쓰지 않음), Wings 로 세면 150 이라는 뜻.', '')
  const planBy = new Map(plan.map(p => [`${p.property_id}|${p.week_start}`, p]))
  const branches = [...new Set(res.intervals.map(r => r.branch))]
  for (const br of branches) {
    const rows = res.intervals.filter(r => r.branch === br)
    const otas = [...new Set(rows.map(r => r.ota))].sort()
    const weeks = [...new Set(rows.map(r => r.weekStart))].sort()
    L.push(`## ${br}`, '', `| week_start | 구간 | ${otas.join(' | ')} | OTA 밖 |`, `|---|---|${otas.map(() => '---:').join('|')}|---:|`)
    for (const w of weeks) {
      const any = rows.find(r => r.weekStart === w)!
      const cells = otas.map(o => {
        const r = rows.find(x => x.ota === o && x.weekStart === w)
        if (!r) return ''
        const p = planBy.get(`${r.propertyId}|${w}`)
        return p?.action === 'keep-manual' ? `${p.existing}→${r.checkouts}` : String(r.checkouts)
      })
      const out = res.outside.find(o => o.branch === br && o.weekStart === w)
      L.push(`| ${w} | ${any.from.slice(5)}~${any.to.slice(5)} | ${cells.join(' | ')} | ${out ? out.accounts.reduce((s, a) => s + a.checkouts, 0) : ''} |`)
    }
    // OTA 밖 판매처 합계(전 기간)
    const acc = new Map<string, { c: number; ota: number }>()
    for (const o of res.outside.filter(o => o.branch === br)) for (const a of o.accounts) {
      const v = acc.get(a.account) ?? { c: 0, ota: 0 }; v.c += a.checkouts; v.ota += a.otaMarket; acc.set(a.account, v)
    }
    L.push('', `OTA 밖 판매처(전 기간 체크아웃, 연박 제외 후): ` + [...acc.entries()].sort((a, b) => b[1].c - a[1].c).map(([k, v]) => `${k} ${v.c}${v.ota ? ` (시장코드 OTA ${v.ota} — 매핑 누락 의심)` : ''}`).join(' / '), '')
  }
  const manual = existing.filter(e => e.source !== 'wings')
  if (manual.length) {
    L.push('## 기존 손 입력 행 대조', '', '| property | week_start | 손 입력 | Wings | 차이 |', '|---|---|---:|---:|---:|')
    for (const m of manual) {
      const r = res.intervals.find(x => x.propertyId === m.property_id && x.weekStart === m.week_start)
      L.push(`| ${m.property_id}${r ? ` ${r.branch} ${r.ota}` : ''} | ${m.week_start} | ${m.checkout_count} | ${r ? r.checkouts : '(스냅샷 날짜 아님 — 작성률에 안 쓰임)'} | ${r ? r.checkouts - m.checkout_count : ''} |`)
    }
    L.push('')
  }
  if (res.errors.length) L.push('## 실패', '', ...res.errors.map(e => `- ${e.branch}: ${e.error}`), '')
  return L.join('\n')
}

main().catch(e => { console.error(String(e?.message ?? e)); process.exit(1) })
