import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'
import { NextRequest, NextResponse, after } from 'next/server'
import { revalidateTag } from 'next/cache'
import { notifyNewTask, isV2SlackMuted } from '@/lib/slack'
import { candidateBranchMismatch, decidedByOf, parseCandidateBody } from '@/lib/v2/candidateApi'

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json()
  const {
    branch, task_month, title, severity, churn_trigger,
    problem_definition, solution, category, assignee, due_date,
    priority_score, link_url, link_label, review_content, linked_review_ids, origin, candidate,
  } = body

  if (!title?.trim() || !branch) {
    return NextResponse.json({ error: '필수 필드 누락' }, { status: 400 })
  }

  // 2.0 후보에서 「진행」: 과제와 후보 행을 이 요청에서 함께 저장한다(설계 2026-12-01-v2-task-candidates).
  // 이미 진행 중(과제가 살아 있음)이면 과제를 만들지 않는다 — 두 사람이 동시에 누를 때 중복 방지.
  const cand = candidate == null ? null : parseCandidateBody(candidate)
  if (cand && !cand.ok) return NextResponse.json({ error: cand.error }, { status: 400 })
  if (cand?.ok && candidateBranchMismatch(cand.v, branch)) return NextResponse.json({ error: '후보와 과제의 지점이 다릅니다. 지점을 바꾸지 말고 저장해 주세요.' }, { status: 400 })
  if (cand?.ok) {
    const { data: row, error: rowErr } = await supabase.from('task_candidates').select('decision,task_id')
      .eq('branch', cand.v.branch).eq('period', cand.v.period).eq('phenomenon', cand.v.phenomenon).maybeSingle()
    if (rowErr) return NextResponse.json({ error: rowErr.message }, { status: 500 })
    if (row?.decision === '진행' && row.task_id) return NextResponse.json({ error: '이미 진행 중인 후보입니다.', task_id: row.task_id }, { status: 409 })
  }

  const { data, error } = await supabase.from('tasks').insert({
    branch, task_month, title,
    severity: severity ?? 'High',
    churn_trigger: churn_trigger ?? [],
    problem_definition: problem_definition ?? null,
    solution: solution ?? null,
    category: category ?? [],
    assignee: assignee ?? null,
    due_date: due_date || null,
    priority_score: priority_score ?? 0,
    link_url: link_url ?? null,
    link_label: link_label ?? null,
    review_content: review_content ?? null,
    linked_review_ids: linked_review_ids ?? [],
  }).select().single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  if (cand?.ok) {
    // 후보 행을 「비어 있을 때만」 잡는다. 위 확인과 이 사이에 다른 사람이 먼저 진행·제외했으면 0행 → 방금 만든 과제를 지우고 409.
    // insert 가 겹치면 unique 위반(23505) → 과제가 지워진 진행 행(task_id 비어 있음)일 때만 update 로 잡는다.
    // update 의 조건은 Postgres 가 행 잠금 뒤 다시 확인하므로 동시에 두 요청이 와도 하나만 잡힌다.
    const fields = {
      decision: '진행', reason: null, task_id: data.id, snapshot: cand.v.snapshot,
      decided_by: decidedByOf(session), decided_at: new Date().toISOString(),
    }
    const keys = { branch: cand.v.branch, period: cand.v.period, phenomenon: cand.v.phenomenon }
    let claimed = false
    let cErr: string | null = null
    const ins = await supabase.from('task_candidates').insert({ ...keys, ...fields }).select('id')
    if (!ins.error) claimed = true
    else if (ins.error.code === '23505') {
      const upd = await supabase.from('task_candidates').update(fields)
        .eq('branch', keys.branch).eq('period', keys.period).eq('phenomenon', keys.phenomenon)
        .eq('decision', '진행').is('task_id', null).select('id')
      if (upd.error) cErr = upd.error.message
      else claimed = (upd.data ?? []).length > 0
    } else cErr = ins.error.message
    if (!claimed) {
      // 후보가 대기로 남은 채 과제만 생기면 다시 눌러 중복 등록된다 → 방금 만든 과제를 지운다
      const del = await supabase.from('tasks').delete().eq('id', data.id)
      if (del.error) console.error('[task-candidates] 후보 저장 실패 뒤 과제 되돌리기 실패', data.id, del.error.message)
      return cErr
        ? NextResponse.json({ error: `후보 저장 실패: ${cErr}${del.error ? ' (과제가 남았을 수 있습니다)' : ''}` }, { status: 500 })
        : NextResponse.json({ error: '다른 사람이 먼저 이 후보를 정했습니다. 화면을 새로 고쳐 주세요.' }, { status: 409 })
    }
  }

  revalidateTag('tasks', 'max')

  // 슬랙 알림: 응답 반환 후 실행(after) — 신규 수행과제 등록을 해당 지점 스쿼드 채널에 통보.
  // 실패해도 과제 저장 응답에는 영향 없음.
  // 발송된 메시지의 ts를 저장해 둔다 — 이후 진행사항 댓글 알림이 이 스레드의 답글로 붙는다.
  if (!isV2SlackMuted(origin)) after(async () => {
    try {
      const threadTs = await notifyNewTask({
        branch: data.branch,
        taskId: data.id,
        taskTitle: data.title,
        taskMonth: data.task_month ?? '',
        severity: data.severity ?? '',
        assignee: data.assignee,
        dueDate: data.due_date,
        churnTrigger: data.churn_trigger,
      })
      if (threadTs) {
        const { error: tsError } = await supabase
          .from('tasks').update({ slack_thread_ts: threadTs }).eq('id', data.id)
        if (tsError) console.error('[slack] 스레드 ts 저장 실패:', tsError.message)
      }
    } catch (e) {
      console.error('[slack] 신규 과제 알림 처리 실패:', e)
    }
  })

  return NextResponse.json(data)
}

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const month  = searchParams.get('month')
  const branch = searchParams.get('branch')

  let q = supabase.from('tasks').select('*')
  if (month)  q = q.eq('task_month', month)
  if (branch) q = q.eq('branch', branch)
  q = q.order('severity').order('priority_score', { ascending: false })

  const { data, error } = await q
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}
