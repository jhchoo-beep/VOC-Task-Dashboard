// 리뷰 작성률 분모 = OTA 채널별 체크아웃 수를 Wings 「전체 고객 목록」(ir04_0100_V50)에서 센다.
// 이 파일은 Wings에 붙지 않는 순수 계산만 둔다(조회는 lib/wingsClient.ts, 실행은 cron 라우트·소급 스크립트).
//
// 원본 = 2026-10-13 VOC 2.0 빌드 때 검증한 스크립트 세 개. 술어·매핑을 1:1로 옮겼다. 새로 만들지 않는다.
//   신설·동대문  Output/2026-10-12_voc-v2-build/engineering/wings_checkouts.py
//   고성        Output/2026-10-12_voc-v2-build/engineering/wings_checkouts_gs.py (연박 판정 미적용이 기본)
//   제주시티     Output/2026-10-12_voc-v2-build/engineering/wings_checkouts_jjc.mjs
// 연박 판정 정본 = wiki/topics/연박-분할예약.md (익일정비·도급비·세탁비·어메니티 앱과 같은 술어).
// 🔴 연박 술어를 여기서만 고치지 말 것 — 네 앱과 함께 고친다.
//
// 🔴 체크아웃 수는 '채널별'이다. 지점 전체 체크아웃을 전 채널이 나눠 쓰면 허수 작성률이 나온다
//    (실측: 신설 Booking 4/119 = 3.4%, lib/pageData.ts 주석).
// 🔴 이용객 이름은 접두((연박N)·(LSP))만 남긴 채로만 다룬다. 비고(COMT)는 제주시티 조각번호만 뽑고 버린다.

export type WingsBranchKey = 'ssd' | 'ddm' | 'gs' | 'jjc'

export const WINGS_BRANCHES: Record<WingsBranchKey, { name: string; env: string; company: string; bsnsCode: string; propertyNo: string }> = {
  // 조회는 계정이 아니라 본문의 지점 코드를 따른다 — 코드가 틀리면 다른 지점 데이터가 조용히 나온다.
  ssd: { name: '신설', env: 'SSD', company: 'MANGROVE', bsnsCode: '11', propertyNo: '11' },
  ddm: { name: '동대문', env: 'DDM', company: 'MANGROVE', bsnsCode: '21', propertyNo: '21' },
  gs: { name: '고성', env: 'GS', company: 'MANGROVEGS', bsnsCode: '11', propertyNo: '11' },
  jjc: { name: '제주시티', env: 'JJC', company: 'MANGROVEJJ', bsnsCode: '11', propertyNo: '11' },
}

export const BRANCH_KEY_BY_NAME: Record<string, WingsBranchKey> = { 신설: 'ssd', 동대문: 'ddm', 고성: 'gs', 제주시티: 'jjc' }

// ── 판매처(ACCOUNT) → ota_properties.ota_name ─────────────────────────
// 신설·동대문: wings_checkouts.py CHANNEL_OF 그대로(정확히 같은 이름만)
const CHANNEL_SSD_DDM: Record<string, string> = {
  아고다: 'Agoda', 부킹닷컴: 'Booking', 트립닷컴: 'Trip.com', 익스피디아: 'Expedia', 에어비앤비: 'Airbnb',
  야놀자: 'NOL', NOL: 'NOL', 놀유니버스: 'NOL', 여기어때: '여기어때',
}
// 고성: wings_checkouts_gs.py CHANNEL_OF 그대로(고성 활성 채널 = Agoda·Airbnb·NOL)
const CHANNEL_GS: Record<string, string> = { 아고다: 'Agoda', 에어비앤비: 'Airbnb', 야놀자: 'NOL', NOL: 'NOL', 놀유니버스: 'NOL' }
// 제주시티: 판매처가 「트립닷컴(매출)」처럼 붙어 와서 정규식(wings_checkouts_jjc.mjs CHANNEL_RULES 그대로)
const CHANNEL_JJC_RULES: [RegExp, string][] = [
  [/트립닷컴/, 'Trip.com'], [/아고다/, 'Agoda'], [/부킹닷컴/, 'Booking'], [/익스피디아/, 'Expedia'],
  [/에어비앤비/, 'Airbnb'], [/야놀자|놀유니버스|^NOL/i, 'NOL'], [/여기어때/, '여기어때'],
]

export const OUTSIDE_OTA = '(OTA 밖)'

export function channelOf(branch: WingsBranchKey, account: string): string | null {
  const a = norm(account)
  if (branch === 'jjc') return (CHANNEL_JJC_RULES.find(([re]) => re.test(a)) ?? [])[1] ?? null
  const map = branch === 'gs' ? CHANNEL_GS : CHANNEL_SSD_DDM
  return Object.prototype.hasOwnProperty.call(map, a) ? map[a] : null
}

// ── 공통 ──────────────────────────────────────────────────────────────
export function norm(v: unknown): string {
  return v == null ? '' : String(v).trim()
}

/** Wings 날짜(yyyyMMdd 또는 yyyy-MM-dd) → 'YYYY-MM-DD'. 8자리 미만이면 '' */
export function ymd(v: unknown): string {
  const s = norm(v).replace(/-/g, '')
  return s.length >= 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : ''
}

/** 방번호 조인 키 — '0413' = '413' (exit_list.py _room_key) */
export function roomKey(v: unknown): string {
  return norm(v).replace(/^0+(?=.)/, '').toUpperCase()
}

/** 이름에서 접두만 남긴다: "(연박2)홍길동" → "(연박2)*". scripts/wings/wings.mjs prefixOf 와 같다.
 *  신설·동대문 원본 스크립트는 이 가린 이름으로 판정했으므로 같은 입력을 만든다. */
export function namePrefixOf(v: unknown): string {
  const m = String(v ?? '').match(/^\s*(\([^)]*\)\s*)+/)
  return m ? m[0].replace(/\s+/g, '') + '*' : (v ? '*' : '')
}

// ── 연박: 신설·동대문 (exit_list.py is_yeonbak_seam 1:1) ──────────────
const YB_TAG = /\(\s*연박\s*\d+/
const YB_FIRST = /\(\s*연박\s*1(?!\d)/

/** 같은 방에서 퇴실일 = 다음 입실일인 두 행 사이가 '이어짐'(연박 조각 경계)인가. 🔴 조인 키는 이름이 아니라 방. */
export function isYeonbakSeam(outName: string, inName: string): boolean {
  if (!YB_TAG.test(norm(outName))) return false // 무태그 퇴실 = 진짜 턴오버
  if (!YB_TAG.test(norm(inName))) return false  // 재입실 없거나 무태그 = 마지막 퇴실
  return !YB_FIRST.test(norm(inName))
}

// ── 연박: 제주시티 (exit_list.py parse_jjc_yeonbak · jjc_yeonbak_skip 1:1) ──
const JJC_YB = /연박\s*(?:\(\s*\d{5,}\s*\))?\s*v?\s*\(?\s*(\d+)\s*\/\s*(\d+)\s*\)?/

export function parseJjcYeonbak(remark: unknown): [number, number] | null {
  const m = JJC_YB.exec(norm(remark))
  return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : null
}

/** [제외할지, 마커는 있는데 n/N 을 못 읽었는지]. 못 읽으면 제외하지 않는다(안전측). */
export function jjcYeonbakSkip(piece: [number, number] | null, vip: unknown): [boolean, boolean] {
  if (piece) return [piece[0] < piece[1], false]
  return [false, /^[ABab]$/.test(norm(vip))]
}

// ── 행 정규화 ─────────────────────────────────────────────────────────
// 판정에 필요한 칸만 남긴다. 이름은 접두만, 비고는 제주시티 조각번호로만 바꾸고 원문은 버린다.
export interface WingsStayRow {
  status: string        // RSVN_STATUS_CODE (CO·CH·CI…)
  room: string          // ROOM_NO 원값
  namePrefix: string    // INHS_GEST_NAME 접두만
  arrv: string          // YYYY-MM-DD
  dept: string          // YYYY-MM-DD
  account: string       // 판매처
  market: string        // MARKET_CODE
  rsvnKey: string       // RSVN_NO|FOLIO_NO — 같은 예약이 두 조회에 겹쳐 올 때 자기 자신과 짝짓지 않으려고
  jjcPiece: [number, number] | null
  vip: string
}

export function toStayRow(r: Record<string, unknown>, jjcRemarkKeys: string[] = ['COMT']): WingsStayRow {
  return {
    status: norm(r.RSVN_STATUS_CODE).toUpperCase(),
    room: norm(r.ROOM_NO),
    namePrefix: namePrefixOf(r.INHS_GEST_NAME),
    arrv: ymd(r.ARRV_DATE),
    dept: ymd(r.DEPT_DATE),
    account: norm(r.ACCOUNT),
    market: norm(r.MARKET_CODE),
    rsvnKey: `${norm(r.RSVN_NO)}|${norm(r.FOLIO_NO)}`,
    jjcPiece: parseJjcYeonbak(jjcRemarkKeys.map(k => norm(r[k])).join(' ')),
    vip: norm(r.VIP_CODE),
  }
}

// ── 집계 ──────────────────────────────────────────────────────────────
export interface DayCount { rows: number; excluded: number; checkouts: number }

export interface BranchDaily {
  branch: WingsBranchKey
  /** `${channel}|${YYYY-MM-DD}` → 건수. channel 은 ota_name 또는 '(OTA 밖)' */
  daily: Map<string, DayCount>
  rowsCo: number
  excludedYeonbak: number
  jjcUnparsedMarker: number
  /** 연박 제외 후 체크아웃이 남은 행 — 판매처별 누락 보고용(채널·퇴실일·판매처·시장코드만) */
  counted: { channel: string; dept: string; account: string; market: string }[]
}

/**
 * coRows   = 퇴실일이 대상 기간 안인 행(CO·CH 같이 받아도 된다 — CO만 센다, CH 는 원본도 세지 않았다)
 * partners = 연박 이어짐 판정에서 '다음 조각' 후보(신설·동대문만 쓴다). 체크아웃으로 세지 않는다.
 * opts.applySeamGs = 고성에 신설·동대문 술어를 적용할지. 기본 false(원본 스크립트 기본값, 정본에 고성 규칙 없음).
 */
export function countBranchDaily(
  branch: WingsBranchKey, coRows: WingsStayRow[], partners: WingsStayRow[] = [],
  opts: { applySeamGs?: boolean } = {},
): BranchDaily {
  const co = coRows.filter(r => r.status === 'CO')
  const skip = new Set<WingsStayRow>()
  let jjcUnparsedMarker = 0

  const useSeam = branch === 'ssd' || branch === 'ddm' || (branch === 'gs' && !!opts.applySeamGs)
  if (useSeam) {
    const byRoom = new Map<string, WingsStayRow[]>()
    for (const x of [...co, ...partners]) {
      const k = roomKey(x.room)
      if (!k) continue
      if (!byRoom.has(k)) byRoom.set(k, [])
      byRoom.get(k)!.push(x)
    }
    // 같은 예약이 퇴실 조회와 입실 조회에 둘 다 올 수 있다. 원본은 객체 동일성(y is x)으로 자기 자신을 뺐으므로
    // 여기서는 같은 예약 키·같은 입퇴실일인 행도 자기 자신으로 본다.
    const same = (x: WingsStayRow, y: WingsStayRow) =>
      y === x || (x.rsvnKey !== '|' && y.rsvnKey === x.rsvnKey && y.arrv === x.arrv && y.dept === x.dept)
    for (const x of co) {
      if (!x.room || !x.dept) continue
      for (const y of byRoom.get(roomKey(x.room)) ?? []) {
        if (same(x, y) || y.arrv !== x.dept) continue
        if (isYeonbakSeam(x.namePrefix, y.namePrefix)) { skip.add(x); break }
      }
    }
  } else if (branch === 'jjc') {
    for (const x of co) {
      const [s, unparsed] = jjcYeonbakSkip(x.jjcPiece, x.vip)
      if (s) skip.add(x)
      if (unparsed) jjcUnparsedMarker++
    }
  }

  const daily = new Map<string, DayCount>()
  const counted: BranchDaily['counted'] = []
  for (const x of co) {
    if (!x.dept) continue
    const s = skip.has(x)
    const ch = channelOf(branch, x.account) ?? OUTSIDE_OTA
    const key = `${ch}|${x.dept}`
    const v = daily.get(key) ?? { rows: 0, excluded: 0, checkouts: 0 }
    v.rows++; v.excluded += s ? 1 : 0; v.checkouts += s ? 0 : 1
    daily.set(key, v)
    if (!s) counted.push({ channel: ch, dept: x.dept, account: x.account, market: x.market })
  }
  return { branch, daily, rowsCo: co.length, excludedYeonbak: skip.size, jjcUnparsedMarker, counted }
}

/** 채널의 [from, to] 구간 합 */
export function sumInterval(d: BranchDaily, channel: string, from: string, to: string): DayCount {
  const out = { rows: 0, excluded: 0, checkouts: 0 }
  for (const [k, v] of d.daily) {
    const i = k.lastIndexOf('|')
    const ch = k.slice(0, i), day = k.slice(i + 1)
    if (ch !== channel || day < from || day > to) continue
    out.rows += v.rows; out.excluded += v.excluded; out.checkouts += v.checkouts
  }
  return out
}

/** [from, to] 구간에서 OTA 밖(매핑 안 된 판매처) 체크아웃을 판매처별로. otaMarket = MARKET_CODE 가 OTA 인 것(매핑 누락 의심) */
export function outsideByAccount(d: BranchDaily, from: string, to: string): { account: string; checkouts: number; otaMarket: number }[] {
  const m = new Map<string, { checkouts: number; otaMarket: number }>()
  for (const c of d.counted) {
    if (c.channel !== OUTSIDE_OTA || c.dept < from || c.dept > to) continue
    const k = c.account || '(판매처 없음)'
    const v = m.get(k) ?? { checkouts: 0, otaMarket: 0 }
    v.checkouts++; if (c.market.toUpperCase() === 'OTA') v.otaMarket++
    m.set(k, v)
  }
  return [...m.entries()].map(([account, v]) => ({ account, ...v })).sort((a, b) => b.checkouts - a.checkouts)
}

// ── 구간 ──────────────────────────────────────────────────────────────
// 작성률 = 연속한 두 ota_scores 스냅샷(recorded_at)의 review_count 증가분 ÷ ota_channel_checkouts(property_id, week_start).
// lib/pageData.ts 가 week_start = 뒤 스냅샷의 recorded_at 으로 조인한다. 그래서 체크아웃 구간도 스냅샷이 정한다:
//   끝 = 그 스냅샷 날짜, 시작 = 직전 스냅샷 다음 날 (단, 최대 7일 — 수집이 빠진 14일 간격을 한 주 값으로 쓰지 않는다.
//   그런 주는 pageData 의 isWeeklyGap 이 어차피 작성률에서 뺀다).
// 스냅샷이 월요일이면 화~월 7일 = V1 OTA 상세 주 라벨 규약(project_ota_week_label_convention)과 원본 스크립트 week_label 과 같다.
export interface CheckoutInterval { propertyId: number; weekStart: string; from: string; to: string }

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function kstToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 10)
}

/**
 * snapshotDates = property 별 ota_scores.recorded_at (중복 무관)
 * todayKst      = 이 날짜와 같거나 뒤에 끝나는 구간은 아직 퇴실이 다 끝나지 않았으므로 만들지 않는다
 * latest        = property 별 최근 N개 구간만(크론). 없으면 전부(소급)
 */
export function planIntervals(
  snapshotDates: Map<number, string[]>, todayKst: string, opts: { latest?: number; fromWeek?: string; toWeek?: string } = {},
): CheckoutInterval[] {
  const out: CheckoutInterval[] = []
  for (const [pid, raw] of snapshotDates) {
    const dates = [...new Set(raw)].sort()
    let list: CheckoutInterval[] = []
    for (let i = 1; i < dates.length; i++) {
      const to = dates[i]
      if (to >= todayKst) continue
      const prevNext = addDays(dates[i - 1], 1)
      const weekFloor = addDays(to, -6)
      list.push({ propertyId: pid, weekStart: to, from: prevNext > weekFloor ? prevNext : weekFloor, to })
    }
    if (opts.fromWeek) list = list.filter(x => x.weekStart >= opts.fromWeek!)
    if (opts.toWeek) list = list.filter(x => x.weekStart <= opts.toWeek!)
    if (opts.latest) list = list.slice(-opts.latest)
    out.push(...list)
  }
  return out.sort((a, b) => a.propertyId - b.propertyId || a.weekStart.localeCompare(b.weekStart))
}

// ── 쓰기 계획 ─────────────────────────────────────────────────────────
// 🔴 손으로 넣은 행(source='manual')은 절대 덮어쓰지 않는다. 자동 행(source='wings')은 다시 계산해 갱신한다
//    (퇴실 처리가 늦게 들어오거나 정정되는 경우를 다음 실행이 반영한다).
export type CheckoutSource = 'manual' | 'wings'
export interface ExistingCheckout { property_id: number; week_start: string; checkout_count: number; source?: string | null }
export interface ComputedCheckout { property_id: number; week_start: string; checkout_count: number }
export type CheckoutAction = 'insert' | 'update' | 'same' | 'keep-manual'
export interface CheckoutPlanRow extends ComputedCheckout { action: CheckoutAction; existing: number | null; existingSource: CheckoutSource | null }

/** source 칸이 없던 시절(마이그레이션 전)의 행·null 은 손 입력으로 본다 — 모르면 보호 쪽으로. */
export function sourceOf(row: ExistingCheckout | undefined): CheckoutSource | null {
  if (!row) return null
  return row.source === 'wings' ? 'wings' : 'manual'
}

export function planCheckoutWrites(computed: ComputedCheckout[], existing: ExistingCheckout[]): CheckoutPlanRow[] {
  const ex = new Map(existing.map(r => [`${r.property_id}|${r.week_start}`, r]))
  return computed.map(c => {
    const e = ex.get(`${c.property_id}|${c.week_start}`)
    const src = sourceOf(e)
    const action: CheckoutAction = !e ? 'insert' : src === 'manual' ? 'keep-manual' : e.checkout_count === c.checkout_count ? 'same' : 'update'
    return { ...c, action, existing: e ? e.checkout_count : null, existingSource: src }
  })
}

/** 7일 단위로 자른다 — 신설은 한 달 범위 조회 시 Wings 가 resultCd 91 을 돌려준다(2026-10-13 확인). */
export function dayChunks(from: string, to: string, days = 7): [string, string][] {
  const out: [string, string][] = []
  let cur = from
  while (cur <= to) {
    const end = addDays(cur, days - 1) < to ? addDays(cur, days - 1) : to
    out.push([cur, end])
    cur = addDays(end, 1)
  }
  return out
}
