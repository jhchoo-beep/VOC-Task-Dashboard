// 2.0 탭을 누른 순간 바로 보여 주는 빈 틀(각 탭의 loading.tsx 가 쓴다).
// 서버가 그 탭 데이터를 다 읽을 때까지 이전 화면에 멈춰 있지 않고, 메뉴 표시와 화면 틀이 먼저 바뀌게 한다.
// 데이터는 담지 않는다. 값은 그 탭이 열릴 때마다 서버에서 새로 읽는다(캐시 아님 — lib/pageData.ts 상단 주석).
// console = 관제 콘솔형(리뷰 원문, OTA 점수, 불편 지수, 수행과제), report = 보고서형(홈, 리포트, 분석).

const CSS = `
.v2 .skel { display: block; border-radius: 8px; background: var(--panel); animation: v2-skel 1.2s ease-in-out .15s infinite both; }
.v2 .skel.card-s { border-radius: 22px; height: 210px; }
.v2 .skel-fade { animation: v2-skel-in .2s ease-out .12s both; }
@keyframes v2-skel { 0%, 100% { opacity: 1 } 50% { opacity: .55 } }
@keyframes v2-skel-in { from { opacity: 0 } to { opacity: 1 } }
@media (prefers-reduced-motion: reduce) { .v2 .skel, .v2 .skel-fade { animation: none; } }
`

function Bar({ w, h = 14 }: { w: number | string; h?: number }) {
  return <span className="skel" style={{ width: w, height: h }} />
}

export default function TabLoading({ kind }: { kind: 'console' | 'report' }) {
  if (kind === 'report') {
    return (
      <main className="v2-home" data-v2-loading aria-busy="true" aria-label="불러오는 중">
        <style>{CSS}</style>
        <div className="v2-home-head skel-fade">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Bar w={220} h={16} />
            <Bar w={180} h={44} />
          </div>
          <Bar w={300} h={34} />
        </div>
        <div className="v2-grid4 skel-fade">
          {Array.from({ length: 8 }, (_, i) => <span key={i} className="skel card-s" />)}
        </div>
      </main>
    )
  }
  return (
    <main className="v2-console" data-v2-loading aria-busy="true" aria-label="불러오는 중">
      <style>{CSS}</style>
      <div className="v2-bar skel-fade"><Bar w={160} /><Bar w={260} h={30} /></div>
      <div className="v2-kpis skel-fade">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="v2-kpi" style={{ gap: 8 }}><Bar w={90} h={12} /><Bar w={120} h={28} /></div>
        ))}
      </div>
      <div className="v2-panes skel-fade">
        <div className="v2-pane list" style={{ padding: 18, gap: 14 }}>
          {Array.from({ length: 7 }, (_, i) => <Bar key={i} w="100%" h={44} />)}
        </div>
        <div className="v2-pane main" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Bar w="60%" h={22} /><Bar w="100%" h={120} /><Bar w="100%" h={120} />
        </div>
        <div className="v2-pane side"><Bar w="70%" h={18} /><Bar w="100%" h={90} /></div>
      </div>
    </main>
  )
}
