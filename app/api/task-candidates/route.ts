// 수행과제 후보의 FO 선택 저장(제외·되돌리기). 진행은 POST /api/tasks 가 과제와 함께 한 요청에서 저장한다.
// 진행 중인 후보를 대기·제외로 바꾸면(dropTask: true) 이어진 수행과제를 지운다(FK on delete set null 로 task_id 가 비워짐).
// 설계: docs/superpowers/specs/2026-12-01-v2-task-candidates-design.md
import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'
import { NextRequest, NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { decidedByOf, parseCandidateBody, releaseAction } from '@/lib/v2/candidateApi'

async function current(branch: string, period: string, phenomenon: string) {
  const { data, error } = await supabase.from('task_candidates').select('id,decision,task_id')
    .eq('branch', branch).eq('period', period).eq('phenomenon', phenomenon).maybeSingle()
  if (error) throw new Error(error.message)
  return data as { id: string; decision: string; task_id: string | null } | null
}

/** 진행 중이면 이어진 과제를 지운다. 동의가 없으면 409 응답을 돌려준다 */
async function release(row: { decision: string; task_id: string | null } | null, dropTask: boolean): Promise<NextResponse | null> {
  const a = releaseAction(row, dropTask)
  if (a.kind === 'blocked') return NextResponse.json({ error: '진행 중인 후보입니다. 연결된 수행과제를 지워야 바꿀 수 있습니다.' }, { status: 409 })
  if (a.kind === 'drop') {
    const { error } = await supabase.from('tasks').delete().eq('id', a.taskId)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    revalidateTag('tasks', 'max')
  }
  return null
}

// 제외로 저장(사유 한 줄, 비워도 됨)
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  const p = parseCandidateBody(body)
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 })
  const reason = typeof body?.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 200) : null
  try {
    let row = await current(p.v.branch, p.v.period, p.v.phenomenon)
    const stop = await release(row, body?.dropTask === true)
    if (stop) return stop
    if (row?.task_id) row = await current(p.v.branch, p.v.period, p.v.phenomenon)
    const fields = { decision: '제외', reason, task_id: null, snapshot: p.v.snapshot, decided_by: decidedByOf(session), decided_at: new Date().toISOString() }
    if (!row) {
      const ins = await supabase.from('task_candidates').insert({ branch: p.v.branch, period: p.v.period, phenomenon: p.v.phenomenon, ...fields })
      if (!ins.error) return NextResponse.json({ ok: true })
      if (ins.error.code !== '23505') return NextResponse.json({ error: ins.error.message }, { status: 500 })
    }
    // 이미 행이 있으면 과제가 이어지지 않은 행(제외·과제가 지워진 진행)만 바꾼다 — 그 사이 진행으로 잡힌 행은 덮지 않는다
    const upd = await supabase.from('task_candidates').update(fields)
      .eq('branch', p.v.branch).eq('period', p.v.period).eq('phenomenon', p.v.phenomenon).is('task_id', null).select('id')
    if (upd.error) return NextResponse.json({ error: upd.error.message }, { status: 500 })
    if (!(upd.data ?? []).length) return NextResponse.json({ error: '다른 사람이 먼저 진행했습니다. 화면을 새로 고쳐 주세요.' }, { status: 409 })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}

// 제외·진행 → 대기(그 행 하나만 지운다). 진행 중인 행은 dropTask 가 있으면 과제를 지우고 풀린다
export async function DELETE(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => null)
  const p = parseCandidateBody(body)
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 })
  try {
    const row = await current(p.v.branch, p.v.period, p.v.phenomenon)
    if (!row) return NextResponse.json({ ok: true })
    const stop = await release(row, body?.dropTask === true)
    if (stop) return stop
    const { error } = await supabase.from('task_candidates').delete().eq('id', row.id).is('task_id', null)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
