'use client'
import { useState, type ReactNode } from 'react'

/** 마우스를 올리면 뜻을 알려 주는 말풍선. 숫자 옆에 감싸 쓴다. 보기 전용 임베드에서도 그대로 보인다. */
export default function Tip({ text, children, className }: { text: string; children: ReactNode; className?: string }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    // 오른쪽 끝 기준으로 아래에 띄운다. 화면 밖으로 나가지 않게 가로는 잘라 맞춘다.
    setPos({ x: Math.min(r.right, window.innerWidth - 8), y: r.bottom + 8 })
  }
  return (
    <span
      className={className}
      onMouseEnter={e => show(e.currentTarget)}
      onMouseLeave={() => setPos(null)}
    >
      {children}
      {pos && (
        <span role="tooltip" className="v2-tip" style={{ right: window.innerWidth - pos.x, top: pos.y }}>{text}</span>
      )}
    </span>
  )
}
