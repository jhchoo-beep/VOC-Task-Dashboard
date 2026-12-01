// 수행과제 후보의 FO 선택 저장(제외·되돌리기). 진행은 POST /api/tasks 가 과제와 함께 한 요청에서 저장한다.
// 설계: docs/superpowers/specs/2026-12-01-v2-task-candidates-design.md
import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'
import { NextRequest, NextResponse } from 'next/server'
import { decidedByOf, parseCandidateBody } from '@/lib/v2/candidateApi'

async function current(branch: string, period: string, phenomenon: string) {
  const { data, error } = await supabase.from('task_candidates').select('id,decision,task_id')
    .eq('branch', branch).eq('period', period).eq('phenomenon', phenomenon).maybeSingle()
  if (error) throw new Error(error.message)
  return data as { id: string; decision: string; task_id: string | null } | null
}

const liveProceed = (row: { decision: string; task_id: string | null } | null) => !!row && row.decision === '진행' && !!row.task_id

// 제외로 저장(사유 한 줄, 비워도 됨)
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  const p = parseCandidateBody(body)
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 })
  const reason = typeof body?.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 200) : null
  try {
    const row = await current(p.v.branch, p.v.period, p.v.phenomenon)
    if (liveProceed(row)) return NextResponse.json({ error: '이미 진행 중인 후보입니다. 과제를 지우면 되돌릴 수 있습니다.' }, { status: 409 })
    const { error } = await supabase.from('task_candidates').upsert({
      branch: p.v.branch, period: p.v.period, phenomenon: p.v.phenomenon,
      decision: '제외', reason, task_id: null, snapshot: p.v.snapshot,
      decided_by: decidedByOf(session), decided_at: new Date().toISOString(),
    }, { onConflict: 'branch,period,phenomenon' })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}

// 제외 → 대기(그 행 하나만 지운다). 진행 중인 행은 과제를 지워야 풀린다
export async function DELETE(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const p = parseCandidateBody(await req.json().catch(() => null))
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 })
  try {
    const row = await current(p.v.branch, p.v.period, p.v.phenomenon)
    if (!row) return NextResponse.json({ ok: true })
    if (liveProceed(row)) return NextResponse.json({ error: '진행 중인 후보는 과제를 지워야 되돌릴 수 있습니다.' }, { status: 409 })
    const { error } = await supabase.from('task_candidates').delete().eq('id', row.id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
