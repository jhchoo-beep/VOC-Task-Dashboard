import { describe, it, expect } from 'vitest'
import { candidateBranchMismatch, decidedByOf, parseCandidateBody, releaseAction } from './candidateApi'

describe('parseCandidateBody', () => {
  const ok = { branch: '신설', period: '2026-11', phenomenon: '객실 좁음', snapshot: { count: 5 } }
  it('올바른 값', () => {
    expect(parseCandidateBody(ok)).toEqual({ ok: true, v: ok })
    expect(parseCandidateBody({ ...ok, branch: '고성', period: '2026-Q4' }).ok).toBe(true)
    expect(parseCandidateBody({ ...ok, snapshot: undefined })).toEqual({ ok: true, v: { ...ok, snapshot: {} } })
  })
  it('지점·기간·불편이 틀리면 거절', () => {
    expect(parseCandidateBody({ ...ok, branch: '강남' }).ok).toBe(false)
    expect(parseCandidateBody({ ...ok, period: '2026-13x' }).ok).toBe(false)
    expect(parseCandidateBody({ ...ok, period: '2026-Q5' }).ok).toBe(false)
    expect(parseCandidateBody({ ...ok, phenomenon: '  ' }).ok).toBe(false)
    expect(parseCandidateBody(null).ok).toBe(false)
  })
})

describe('decidedByOf', () => {
  it('이름 → 이메일 앞부분 → null', () => {
    expect(decidedByOf({ user: { name: '추재헌', email: 'a@b.c' } })).toBe('추재헌')
    expect(decidedByOf({ user: { name: null, email: 'jh.choo@mgrv.company' } })).toBe('jh.choo')
    expect(decidedByOf({ user: {} })).toBeNull()
    expect(decidedByOf(null)).toBeNull()
  })
})

describe('candidateBranchMismatch', () => {
  it('등록 창에서 지점을 바꾸면 후보와 과제 지점이 어긋난다', () => {
    expect(candidateBranchMismatch({ branch: '신설' }, '동대문')).toBe(true)
    expect(candidateBranchMismatch({ branch: '신설' }, '신설')).toBe(false)
  })
})

describe('releaseAction', () => {
  it('진행 중인 후보는 과제 삭제 동의(dropTask)가 있어야 대기·제외로 바꾼다', () => {
    const live = { decision: '진행', task_id: 't1' }
    expect(releaseAction(live, false)).toEqual({ kind: 'blocked' })
    expect(releaseAction(live, true)).toEqual({ kind: 'drop', taskId: 't1' })
  })
  it('과제가 이어지지 않은 행·행 없음은 그대로 진행', () => {
    expect(releaseAction(null, true)).toEqual({ kind: 'none' })
    expect(releaseAction({ decision: '제외', task_id: null }, false)).toEqual({ kind: 'none' })
    expect(releaseAction({ decision: '진행', task_id: null }, false)).toEqual({ kind: 'none' })
  })
})
