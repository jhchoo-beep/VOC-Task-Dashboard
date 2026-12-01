'use client'
// STAY VOC 2.0 수행과제 트리거별 줄의 불편 지수 점수·진행 여부 드롭다운과, 과제 없는 후보의 근거 화면.
// 계산은 lib/v2/candidates.ts·triggerBoard.ts, 저장은 /api/task-candidates(제외·대기)와 POST /api/tasks(진행).
// 🔴 화면에는 숫자·이름·계산식 숫자만. 설명 문구를 넣지 않는다(재헌 11/30).
import { useState } from 'react'
import Tip from '../Tip'
import type { ReviewText } from '@/lib/v2/data'
import { snapshotOf, type BranchCandidates, type Candidate } from '@/lib/v2/candidates'
import { f1, f2, mLabel, md } from '../parts'

export const candKey = (c: Pick<Candidate, 'branch' | 'phenomenon'>) => `${c.branch}|${c.phenomenon}`


/** 가운데 근거 */
export function CandidateDetail({ c, bc, texts }: { c: Candidate; bc: BranchCandidates; texts: Record<string, ReviewText> }) {
  const r = c.r
  const top = Math.max(1, ...c.series.map(s => s.count))
  return (
    <>
      <div className="detail-meta">
        <span>{c.branch} · {bc.periodLabel}</span>
        {c.rank ? <span className="r"><span className="num">{c.rank}</span>위</span> : null}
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

/** 줄 오른쪽 위: 불편 지수를 얼마나 올리는지. 마우스를 올리면 근거 */
export function ScoreTip({ c, bc }: { c: Candidate; bc: BranchCandidates }) {
  const r = c.r
  const text = r ? `불편 ${r.count}건 ÷ 리뷰 ${bc.cell.n}건 × 100${c.rank ? ` · ${c.rank}위` : ''}` : '이번 기간 0건'
  return <Tip text={text} className="tk-score"><span className="num">+{f1(r?.contrib ?? 0)}</span></Tip>
}

/** 진행 여부 드롭다운. 진행은 등록 창을 열고(저장해야 진행), 제외·대기는 바로 저장. 진행 중에서 바꾸면 확인 후 이어진 과제를 지운다 */
export function DecisionSelect({ c, bc, embed, onProceed, onChanged }: {
  c: Candidate; bc: BranchCandidates; embed: boolean; onProceed: () => void; onChanged: () => void
}) {
  const [busy, setBusy] = useState(false)
  const cls = `tk-dec s-${c.state}`
  if (embed) return <span className={cls}>{c.state}</span>
  const key = { branch: c.branch, period: c.period, phenomenon: c.phenomenon }
  const call = async (method: 'POST' | 'DELETE', body: Record<string, unknown>) => {
    setBusy(true)
    try {
      const res = await fetch('/api/task-candidates', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { alert(j.error ?? '저장하지 못했습니다. 다시 시도해 주세요.'); return }
      onChanged()
    } finally { setBusy(false) }
  }
  const change = (v: string) => {
    if (v === c.state) return
    if (v === '진행') { onProceed(); return }
    const dropTask = c.state === '진행'
    if (dropTask && !confirm(`「${v}」로 바꾸면 연결된 수행과제(진행 사항 포함)가 삭제됩니다. 바꿀까요?`)) return
    if (v === '제외') void call('POST', { ...key, decision: '제외', reason: '', snapshot: snapshotOf(c, bc), dropTask })
    else void call('DELETE', { ...key, dropTask })
  }
  return (
    <select className={cls} aria-label={`${c.phenomenon} 진행 여부`} value={c.state} disabled={busy}
      onClick={e => e.stopPropagation()} onChange={e => change(e.target.value)}>
      <option value="대기">대기</option>
      <option value="진행">진행</option>
      <option value="제외">제외</option>
    </select>
  )
}
