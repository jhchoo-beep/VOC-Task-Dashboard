'use client'
// STAY VOC 2.0 수행과제 「후보」 보기 — 지점별 불편 지수 상위 3건과 근거, FO 진행·제외.
// 계산은 lib/v2/candidates.ts, 저장은 /api/task-candidates(제외·되돌리기)와 POST /api/tasks(진행).
// 🔴 화면에는 숫자·이름·계산식 숫자만. 설명 문구를 넣지 않는다(재헌 11/30).
import { Fragment, useState } from 'react'
import type { ReviewText } from '@/lib/v2/data'
import { snapshotOf, type BranchCandidates, type Candidate } from '@/lib/v2/candidates'
import { f1, f2, mLabel, md } from '../parts'

export const candKey = (c: Pick<Candidate, 'branch' | 'phenomenon'>) => `${c.branch}|${c.phenomenon}`

function StatePill({ c }: { c: Candidate }) {
  if (c.state === '진행') return <span className="tk-st doing">진행</span>
  if (c.state === '제외') return <span className="tk-st hold">제외</span>
  return <span className="tk-st todo">대기</span>
}

/** 왼쪽 목록. 전체 지점이면 지점 소제목(지수·리뷰·불편) 아래 3건씩 */
export function CandidateList({ data, showHeads, sel, onPick }: {
  data: BranchCandidates[]; showHeads: boolean; sel: string | null; onPick: (key: string) => void
}) {
  const shown = data.filter(bc => showHeads || bc.items.length)
  if (!shown.some(bc => bc.items.length)) return <div className="empty">후보 없음</div>
  return (
    <>
      {shown.map(bc => (
        <Fragment key={bc.branch}>
          {showHeads && (
            <div className="tk-brsec">
              {bc.branch} <span className="num">{bc.periodLabel}</span>
              <span className="tk-cand-head num">불편 지수 {f1(bc.cell.idx)} · 리뷰 {bc.cell.n} · 불편 {bc.cell.neg}</span>
            </div>
          )}
          {bc.items.map(c => {
            const k = candKey(c)
            return (
              <button key={k} type="button" className={`li tk-row${sel === k ? ' on' : ''}${c.state === '제외' ? ' tk-cand-out' : ''}`}
                aria-current={sel === k ? 'true' : undefined} onClick={() => onPick(k)}>
                <span className="li-meta">
                  <span className="num">{c.rank ?? '·'}</span>
                  <span className="tk-ell">{c.r?.owner || '주체 미정'}{c.state === '제외' && c.decision?.reason ? ` · ${c.decision.reason}` : ''}</span>
                  <span className="r"><StatePill c={c} /></span>
                </span>
                <span style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                  <span className="li-t sm" style={{ flex: 1, minWidth: 0 }}>{c.phenomenon}</span>
                  <span className="tone-know num">+{f1(c.r?.contrib ?? 0)}</span>
                </span>
              </button>
            )
          })}
        </Fragment>
      ))}
    </>
  )
}

/** 가운데 근거 */
export function CandidateDetail({ c, bc, texts }: { c: Candidate; bc: BranchCandidates; texts: Record<string, ReviewText> }) {
  const r = c.r
  const top = Math.max(1, ...c.series.map(s => s.count))
  return (
    <>
      <div className="detail-meta">
        <span>{c.branch} · {bc.periodLabel} · {r?.galaxy ?? '–'} · {r?.owner || '주체 미정'}</span>
        <span className="r">{c.rank ? <><span className="num">{c.rank}</span>위</> : '순위 밖'}</span>
      </div>
      <h2 className="h2">{c.phenomenon}</h2>
      <div className="tk-cand-calc num">
        {r ? <>{r.count}건 ÷ 리뷰 {bc.cell.n}건 × 100 = +{f1(r.contrib)}</> : '이번 기간 0건'}
      </div>
      <div className="stats">
        <div className="stat"><div className="k">불편 건수</div><div className="v num">{r?.count ?? 0}</div><div className="s">리뷰 <span className="num">{r?.reviews ?? 0}</span>건</div></div>
        <div className="stat"><div className="k">불편 지수</div><div className="v num">{f1(bc.cell.idx)}</div><div className="s">없으면 <span className="num">{f1(c.without)}</span></div></div>
        <div className="stat"><div className="k">그 리뷰 평균 점수</div><div className="v num">{f2(r?.avg)}</div><div className="s">목표 <span className="num">9.0</span></div></div>
      </div>

      <div style={{ marginTop: 22 }}>
        <div className="sec-k">달별 건수</div>
        <div className="mbar" aria-hidden="true">
          {c.series.map(s => (
            <div key={s.month} className={`col${bc.months.includes(s.month) ? ' on' : ''}`}>
              <b className="num">{s.count || ''}</b>
              <i style={{ height: `${Math.max(2, Math.round(s.count / top * 64))}px` }} />
            </div>
          ))}
        </div>
        <div className="mbar-x">{c.series.map(s => <span key={s.month}>{mLabel(s.month)}</span>)}</div>
      </div>

      <div style={{ marginTop: 22 }}>
        <div className="sec-k">근거 리뷰 <span className="num">{c.evidence.length}</span></div>
        <div className="boxed">
          {c.evidence.map((e, i) => <Evidence key={`${e.reviewId}-${i}`} e={e} text={texts[e.reviewId]} />)}
        </div>
      </div>
    </>
  )
}

function Evidence({ e, text }: { e: Candidate['evidence'][number]; text?: ReviewText }) {
  const [open, setOpen] = useState(false)
  const body = text?.text ?? ''
  return (
    <div className="rv">
      <div className="rv-meta">
        <span className={`score num${e.score != null && e.score < 9 ? ' low' : ''}`}>{f1(e.score)}</span>
        <span>{e.channel} · {md(e.date)}</span>
      </div>
      {e.quote && <div className="rv-quote">{e.quote}</div>}
      {body && open && <div className="rv-text">{body}</div>}
      {body && <button type="button" className="lnk" onClick={() => setOpen(o => !o)}>{open ? '접기' : '원문'}</button>}
    </div>
  )
}

/** 오른쪽 결정 칸. 임베드는 읽기만 */
export function CandidateSide({ c, bc, embed, onProceed, onOpenTask, onChanged }: {
  c: Candidate; bc: BranchCandidates; embed: boolean
  onProceed: () => void; onOpenTask: (id: string) => void; onChanged: () => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const key = { branch: c.branch, period: c.period, phenomenon: c.phenomenon }
  const call = async (method: 'POST' | 'DELETE', body: Record<string, unknown>) => {
    setBusy(true)
    try {
      const res = await fetch('/api/task-candidates', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { alert(j.error ?? '저장하지 못했습니다. 다시 시도해 주세요.'); return }
      setReason('')
      onChanged()
    } finally { setBusy(false) }
  }
  const d = c.decision
  return (
    <>
      <div className="sec-k">상태</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <StatePill c={c} />
        {d && c.state !== '대기' && <span className="tk-cand-who">{d.decided_by ?? ''} · <span className="num">{md(d.decided_at.slice(0, 10))}</span></span>}
      </div>
      {c.state === '제외' && d?.reason && <div className="tk-note inline">{d.reason}</div>}

      {c.state === '진행' && d?.task_id && (
        <button type="button" className="act" style={{ marginTop: 12 }} onClick={() => onOpenTask(d.task_id!)}>과제 보기</button>
      )}
      {!embed && c.state === '대기' && (
        <div className="tk-cand-acts">
          <button type="button" className="act pri" disabled={busy} onClick={onProceed}>진행</button>
          <input className="tk-in" aria-label="제외 사유" value={reason} maxLength={200} placeholder="제외 사유" onChange={e => setReason(e.target.value)} />
          <button type="button" className="act" disabled={busy}
            onClick={() => call('POST', { ...key, decision: '제외', reason, snapshot: snapshotOf(c, bc) })}>제외</button>
        </div>
      )}
      {!embed && c.state === '제외' && (
        <button type="button" className="act" style={{ marginTop: 12 }} disabled={busy} onClick={() => call('DELETE', key)}>대기로 되돌리기</button>
      )}
    </>
  )
}
