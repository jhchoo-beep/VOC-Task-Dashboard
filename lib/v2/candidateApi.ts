// 수행과제 후보 저장 API 의 요청 검증(순수). 라우트: app/api/task-candidates, app/api/tasks(POST candidate)
// 🔴 vitest 가 '@/' 별칭을 못 풀어 이 파일은 상대 경로 import 만 쓴다.
import { BRANCHES } from './metrics'

export interface CandidateKey { branch: string; period: string; phenomenon: string; snapshot: Record<string, unknown> }

const PERIOD = /^\d{4}-(0[1-9]|1[0-2]|Q[1-4])$/

export function parseCandidateBody(b: unknown): { ok: true; v: CandidateKey } | { ok: false; error: string } {
  if (!b || typeof b !== 'object') return { ok: false, error: '후보 값 없음' }
  const o = b as Record<string, unknown>
  const branch = typeof o.branch === 'string' ? o.branch : ''
  const period = typeof o.period === 'string' ? o.period : ''
  const phenomenon = typeof o.phenomenon === 'string' ? o.phenomenon.trim() : ''
  if (!(BRANCHES as readonly string[]).includes(branch)) return { ok: false, error: '지점이 올바르지 않습니다' }
  if (!PERIOD.test(period)) return { ok: false, error: '기간이 올바르지 않습니다' }
  if (!phenomenon) return { ok: false, error: '불편 이름이 없습니다' }
  const snapshot = o.snapshot && typeof o.snapshot === 'object' ? (o.snapshot as Record<string, unknown>) : {}
  return { ok: true, v: { branch, period, phenomenon, snapshot } }
}

/** 결정한 사람 = 세션 이름, 없으면 이메일 앞부분 */
export function decidedByOf(session: { user?: { name?: string | null; email?: string | null } } | null): string | null {
  const u = session?.user
  if (u?.name?.trim()) return u.name.trim()
  if (u?.email) return u.email.split('@')[0] || null
  return null
}

/** 등록 창에서 지점을 바꿨으면 후보와 과제 지점이 어긋난다 → 저장 거절 */
export const candidateBranchMismatch = (cand: { branch: string }, taskBranch: string) => cand.branch !== taskBranch

/** 대기·제외로 바꿀 때 진행 중(과제가 이어진) 후보 처리. dropTask = 이어진 과제를 지워도 된다는 FO 확인 */
export function releaseAction(row: { decision: string; task_id: string | null } | null, dropTask: boolean):
  { kind: 'none' } | { kind: 'blocked' } | { kind: 'drop'; taskId: string } {
  if (!row || row.decision !== '진행' || !row.task_id) return { kind: 'none' }
  return dropTask ? { kind: 'drop', taskId: row.task_id } : { kind: 'blocked' }
}
