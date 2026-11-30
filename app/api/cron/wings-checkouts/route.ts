import { NextRequest, NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { supabase } from '@/lib/supabase'
import { kstToday, planIntervals } from '@/lib/wingsCheckouts'
import { credsFromEnv } from '@/lib/wingsClient'
import { applyPlan, computeCheckouts, loadExistingCheckouts, loadProperties, loadSnapshotDates, planFromResult } from '@/lib/wingsCheckoutsJob'

// 리뷰 작성률 분모 자동 수집 — Vercel Cron(vercel.json, 매주 화요일 04:00 KST)이 부른다.
//   · property(지점×채널)마다 최근 스냅샷 구간 2개를 Wings에서 다시 센다. 지난주 값도 다시 세는 이유:
//     월요일 OTA 수집이 늦게 돌았거나 퇴실 처리가 뒤늦게 정정돼도 다음 주 실행이 바로잡는다.
//   · 끝나지 않은 구간(끝날짜 ≥ 오늘 KST)은 만들지 않는다 — 월요일 퇴실이 다 끝난 뒤인 화요일에 돈다.
//   · 🔴 손 입력 행(source='manual')은 덮어쓰지 않는다. 자동 행은 source='wings'.
//   · Wings는 조회만 한다. 이용객 이름·연락처는 응답에 싣지 않는다.
// 인증: Vercel Cron 이 보내는 Authorization: Bearer <CRON_SECRET>. middleware 는 /api/cron/ 을 로그인 없이 통과시키고
//       여기서 막는다. 수동 점검: ?dry=1 (쓰지 않고 계획만), ?latest=N (구간 수, 기본 2, 최대 8)
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'CRON_SECRET 미설정' }, { status: 500 })
  if (req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const dry = req.nextUrl.searchParams.get('dry') === '1'
  const latest = Math.min(8, Math.max(1, Number(req.nextUrl.searchParams.get('latest')) || 2))
  try {
    const [properties, snaps, existing] = await Promise.all([loadProperties(supabase), loadSnapshotDates(supabase), loadExistingCheckouts(supabase)])
    const intervals = planIntervals(snaps, kstToday(), { latest })
    const res = await computeCheckouts(properties, intervals, b => credsFromEnv(b), { timeoutMs: 15000 })
    const plan = planFromResult(res, existing)
    const written = dry ? 0 : await applyPlan(supabase, plan)
    if (written > 0) revalidateTag('ota', 'max')
    const count = (a: string) => plan.filter(p => p.action === a).length
    return NextResponse.json({
      ok: res.errors.length === 0, dry, written,
      actions: { insert: count('insert'), update: count('update'), same: count('same'), keepManual: count('keep-manual') },
      errors: res.errors,
      meta: res.meta,
      rows: res.intervals.map(r => ({ branch: r.branch, ota: r.ota, weekStart: r.weekStart, from: r.from, to: r.to, checkouts: r.checkouts, excludedYeonbak: r.excluded })),
      outsideOta: res.outside,
    }, { status: res.errors.length && !res.intervals.length ? 502 : 200 })
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 })
  }
}
