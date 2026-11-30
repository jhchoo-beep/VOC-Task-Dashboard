// Wings(산하 PMS) 조회 전용 클라이언트 — 서버(크론 라우트)와 이 PC의 소급 스크립트가 같이 쓴다.
// 로그인 순서는 CM 운영 보드 api/_wingscore.js(2026-08-12 검증, Vercel icn1에서 매일 로그인 성공)와
// scripts/wings/wings.mjs 와 같다. 🔴 로그인 전에 SAMLRequest를 IdP에 먼저 심어야 한다(순서 어기면 "Please access ACS Url").
//
// 🔴 읽기 전용. 주소 끝이 search·select 로 시작하는 .do 만 부르고 저장·변경·엑셀 주소는 코드에서 막는다.
// 🔴 계정은 환경변수 WINGS_<SSD|DDM|GS|JJC>_ID / _PW (회사 ID는 WINGS_<..>_COMPANY 가 있으면 그것, 없으면 기본값).
//    비밀번호를 로그·오류 메시지에 싣지 않는다.
// 🔴 응답 행에는 이용객 이름·연락처가 들어 있다. 이 모듈은 행을 그대로 돌려주되 파일·로그로 남기지 않는다 —
//    호출자는 곧바로 lib/wingsCheckouts.toStayRow 로 필요한 칸만 남긴다.
import { WINGS_BRANCHES, dayChunks, type WingsBranchKey } from './wingsCheckouts'

const PMS = 'https://pms.sanhait.com', IDP = 'https://idp.sanhait.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36'

const attr = (t: string, n: string) => (t.match(new RegExp(n + '\\s*=\\s*"([^"]*)"', 'i')) || t.match(new RegExp(n + "\\s*=\\s*'([^']*)'", 'i')) || [])[1]
const unesc = (s: string | undefined) => (s || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
function parseForm(html: string) {
  const ft = (html.match(/<form[^>]*>/i) || [])[0]; if (!ft) return null
  const inputs: Record<string, string> = {}
  for (const m of html.matchAll(/<input[^>]*>/gi)) { const nm = attr(m[0], 'name'); if (nm) inputs[nm] = unesc(attr(m[0], 'value') ?? '') }
  return { action: unesc(attr(ft, 'action') || ''), method: (attr(ft, 'method') || 'post').toUpperCase(), inputs }
}
const isLoginPage = (h: string) => /USER\s*ID/i.test(h) || /COMPANY\s*ID/i.test(h) || /identity\/login\.do/i.test(h)

export function assertReadOnly(bizPath: string) {
  const last = String(bizPath).split('?')[0].split('/').pop()!.replace(/\.do$/, '')
  if (!/^(search|select)/i.test(last) || /(update|save|insert|delete|regist|cancel|modify|exec|upload|send|create|remove|apply|confirm|approve|excel)/i.test(last)) {
    throw new Error('wings: 조회 전용 — 차단한 주소 ' + last)
  }
}

export interface WingsCreds { company: string; userid: string; userpw: string }

export function credsFromEnv(branch: WingsBranchKey, env: Record<string, string | undefined> = process.env): WingsCreds {
  const b = WINGS_BRANCHES[branch]
  const userid = env[`WINGS_${b.env}_ID`], userpw = env[`WINGS_${b.env}_PW`]
  if (!userid || !userpw) throw new Error(`wings: ${b.name} 계정(env WINGS_${b.env}_ID/PW) 미설정`)
  return { company: env[`WINGS_${b.env}_COMPANY`] || b.company, userid, userpw }
}

export interface WingsSession {
  query: (viewId: string, bizPath: string, body: string) => Promise<any>
}

export async function openWingsSession(branch: WingsBranchKey, creds: WingsCreds, opts: { timeoutMs?: number } = {}): Promise<WingsSession> {
  const b = WINGS_BRANCHES[branch]
  const timeoutMs = opts.timeoutMs ?? 20000
  const jar = new Map<string, Map<string, string>>()
  const save = (host: string, res: Response) => {
    const l = (res.headers as any).getSetCookie ? (res.headers as any).getSetCookie() as string[] : []
    if (!jar.has(host)) jar.set(host, new Map())
    for (const c of l) { const p = c.split(';')[0]; const i = p.indexOf('='); if (i > 0) jar.get(host)!.set(p.slice(0, i).trim(), p.slice(i + 1).trim()) }
  }
  const cookie = (h: string) => [...(jar.get(h) || new Map())].map(([k, v]) => `${k}=${v}`).join('; ')
  const raw = async (url: string, init: RequestInit = {}) => {
    const u = new URL(url)
    const headers = { 'user-agent': UA, cookie: cookie(u.hostname), ...((init.headers as Record<string, string>) || {}) }
    const res = await fetch(url, { ...init, headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
    save(u.hostname, res)
    return res
  }
  const abs = (base: string, a: string) => a.startsWith('http') ? a : new URL(a, base).href

  let loggedIn = false, clientIp = '', url = `${PMS}/pms/index.do`, method = 'GET'
  let body: string | null = null
  for (let hops = 0; hops < 20; hops++) {
    const res = await raw(url, method === 'GET' ? {} : { method, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body ?? undefined })
    const loc = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && loc) {
      const m = String(loc).match(/clientIp=(\d+\.\d+\.\d+\.\d+)/); if (m) clientIp = m[1]
      url = abs(url, loc); method = 'GET'; body = null; continue
    }
    if (!(res.headers.get('content-type') || '').includes('html')) break
    const html = await res.text()
    if (!loggedIn && isLoginPage(html)) {
      const m = url.match(/clientIp=(\d+\.\d+\.\d+\.\d+)/) || html.match(/clientIp['"=:\s]*?(\d+\.\d+\.\d+\.\d+)/); if (m) clientIp = m[1]
      const lr = await raw(`${IDP}/identity/login.do`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8', 'x-requested-with': 'XMLHttpRequest' },
        body: new URLSearchParams({ MENU_GROUP: 'FO', company: creds.company, username: creds.userid, userpw: creds.userpw, acsUrl: `${PMS}/pms/samlsso.do`, issuer: 'pms.sanhait.com/pms', clientIp, WINGS_VERSION: '3.0', LANG_TYPE: '', TEMP_USER_ID: '', addr: '', redirectUrl: '', localIp: '', ipInfo: '', ipList: '', FORCE_CHNG_YN: '' }).toString(),
      })
      let ok = false
      try { ok = (await lr.json()).result === true } catch { ok = false }
      if (!ok) throw new Error(`wings: ${b.name} 로그인 실패(계정·비밀번호·OTP 확인)`)
      loggedIn = true; url = `${PMS}/pms/samlsso.do${clientIp ? `?clientIp=${clientIp}` : ''}`; method = 'GET'; body = null; continue
    }
    const f = parseForm(html)
    // 🔴 자동 제출은 SAML 중계 폼만 — 비밀번호 강제 변경·중복 로그인 끊기·공지 확인 같은 확인 폼은 누르지 않는다(조회 전용)
    const isSaml = f && ('SAMLResponse' in f.inputs || 'SAMLRequest' in f.inputs || /samlsso|saml/i.test(f.action))
    if (f && isSaml && f.action && Object.keys(f.inputs).length) { url = abs(url, f.action); method = f.method; body = new URLSearchParams(f.inputs).toString(); continue }
    break
  }
  if (!loggedIn) throw new Error(`wings: ${b.name} 로그인 화면에 도달하지 못함`)

  // 화면 진입(메뉴 문맥)을 거친 세션이어야 조회가 응답한다
  const entered = new Map<string, Promise<string>>()
  const enter = (viewId: string) => {
    if (!entered.has(viewId)) entered.set(viewId, raw(`${PMS}/pms/view/${viewId}.do?menuId=&menuGroup=FO&bsnsCode=${b.bsnsCode}&propertyNo=${b.propertyNo}&tabopen=Y`).then(r => r.text()))
    return entered.get(viewId)!
  }
  const query = async (viewId: string, bizPath: string, form: string) => {
    assertReadOnly(bizPath)
    await enter(viewId)
    const r = await raw(`${PMS}/pms/biz/${bizPath}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8', 'x-requested-with': 'XMLHttpRequest', referer: `${PMS}/pms/view/${viewId}.do` }, body: form })
    const txt = await r.text()
    try { return JSON.parse(txt) } catch { throw new Error(`wings: 조회 응답이 JSON 아님(${r.status}) — 세션·권한·화면ID 확인`) }
  }
  return { query }
}

// ── 전체 고객 목록(ir04_0100_V50) 본문 — scripts/wings/wings.mjs rsvnBody 와 같다(개인+단체멤버 F,M) ──
function kendoBody(fields: [string, string | string[] | null][], extra: [string, string][] = [], take = 100000) {
  const parts: [string, string][] = []; let i = 0
  for (const [f, v] of fields) {
    parts.push([`filter[filters][${i}][field]`, f])
    if (Array.isArray(v)) v.forEach(x => parts.push([`filter[filters][${i}][value][]`, x]))
    else if (v !== null) parts.push([`filter[filters][${i}][value]`, v])
    i++
  }
  return new URLSearchParams([['take', String(take)], ['skip', '0'], ['page', '1'], ['pageSize', String(take)], ['filter[filterLength]', String(i)], ...extra, ...parts]).toString()
}
// 화면 체크박스는 퇴실을 'CO,CH' 한 값으로 싣는다(2026-08-12 실캡처)
const coch = (st: string[]) => { const o = st.filter(s => s !== 'CO' && s !== 'CH'); if (st.includes('CO') || st.includes('CH')) o.push(st.filter(s => s === 'CO' || s === 'CH').join(',')); return o }

export function rsvnBody(branch: WingsBranchKey, { arrv = ['', ''], dept = ['', ''], status = 'RR,CI,CO,CH' }: { arrv?: [string, string]; dept?: [string, string]; status?: string } = {}) {
  const b = WINGS_BRANCHES[branch]
  const st = status.split(',').filter(Boolean)
  const F: [string, string | string[] | null][] = [['BSNS_CODE', b.bsnsCode], ['PROPERTY_NO', b.propertyNo], ['GUEST_NAME', ''], ['RSVN_FOLIO_NO', ''], ['ROOM_NO', ''], ['SEARCH_KEY', ''],
    ['ARRV_DATE_F', arrv[0]], ['ARRV_DATE_T', arrv[1]], ['STAY_DATE_F', ''], ['STAY_DATE_T', ''], ['DEPT_DATE_F', dept[0]], ['DEPT_DATE_T', dept[1]],
    ['RSVN_DATE_F', ''], ['RSVN_DATE_T', ''], ['ROOMMATE_NAME', ''], ['CONN_RSVN_NO', ''], ['GLOBAL_RSVN_NO', ''], ['CAR_NO', ''], ['ROOM_BLOCK_NAME', ''], ['ROOM_BLOCK_NO', ''],
    ['CORP_CUSTM_NAME', ''], ['CORP_CUSTM_NO', ''], ['USER_NAME', ''], ['RSVN_BY', ''], ['CHECKED_IN_BY', ''], ['CHECKED_OUT_BY', ''],
    ['ROOM_TYPE_CODE', ''], ['ROOM_TYPE_CODE_ARRAY', null], ['MARKET_CODE', ''], ['MARKET_CODE_ARRAY', null], ['SOURCE_CODE', ''], ['SOURCE_CODE_ARRAY', null],
    ['RATE_CODE', ''], ['RATE_CODE_ARRAY', null], ['PACKAGE_NO', ''], ['PACKAGE_NO_ARRAY', null], ['PRMT_EMP_ID', ''], ['PRMT_EMP_ID_ARRAY', null],
    ['NAT_CODE', ''], ['NAT_CODE_ARRAY', null], ['VIP_CODE', ''], ['VIP_CODE_ARRAY', null], ['SEARCH_CONDITION', ''], ['SEARCH_CONDITION_ARRAY', null],
    ['RSVN_CNFM_YN', ''], ['VISIT_COUNT_DAY_YN', 'N'], ['RSVN_CNFM_BY', ''], ['RSVN_CNFM_DATE_F', ''], ['RSVN_CNFM_DATE_T', ''],
    ['IND_GROUP_CODE', 'F,M'], ['IND_GROUP_CODE_ARRAY', ['F', 'M']],
    ['RSVN_STATUS_CODE', ',' + st.join(',')], ['RSVN_STATUS_CODE_ARRAY', coch(st)],
    ['TYPE_CODE', 'RR'], ['TYPE_CODE_ARRAY', ['RR']], ['DISPLAY_OPTION', 'TTL'], ['DAILY_YN', 'N'], ['PP_BSNS_CODE', b.bsnsCode]]
  return kendoBody(F, [['filter[PAGE_ID]', 'IR04_0100_V50'], ['filter[AUTH_PASS_YN]', 'N']])
}

const compact = (iso: string) => iso.replace(/-/g, '')

/** 한 번 조회. resultCd 오류·페이징 잘림(행 수 ≠ total)은 조용히 넘기지 않고 멈춘다(원본 스크립트와 같다). */
async function rsvnOnce(s: WingsSession, branch: WingsBranchKey, body: string, label: string): Promise<Record<string, unknown>[]> {
  const j = await s.query('ir04_0100_V50', 'ir04_0100_V50/searchListGlobalRsvn.do', body)
  const name = WINGS_BRANCHES[branch].name
  if (j && typeof j === 'object' && !Array.isArray(j) && !['', '0', '00', undefined, null].includes(j.resultCd)) {
    throw new Error(`wings: ${name} ${label} resultCd ${j.resultCd}`)
  }
  const rows = Array.isArray(j) ? j : (j.rows || j.data)
  if (!Array.isArray(rows)) throw new Error(`wings: ${name} ${label} 응답에 rows 없음`)
  const total = Array.isArray(j) ? rows.length : j.total
  if (total !== undefined && total !== null && total !== '' && Number(total) !== rows.length) {
    throw new Error(`wings: ${name} ${label} 행 수 불일치(페이징 의심) 받은 ${rows.length} / 전체 ${total}`)
  }
  return rows
}

/** 퇴실일 from~to, 상태 CO·CH. 7일 단위로 나눠 부른다(신설 resultCd 91 회피, 원본 스크립트와 같다). */
export async function fetchDepartures(s: WingsSession, branch: WingsBranchKey, from: string, to: string) {
  const out: Record<string, unknown>[] = []
  for (const [a, b] of dayChunks(from, to)) out.push(...await rsvnOnce(s, branch, rsvnBody(branch, { dept: [compact(a), compact(b)], status: 'CO,CH' }), `퇴실 ${a}~${b}`))
  return out
}

/** 입실일 from~to, 상태 CI·CO·CH — 연박 이어짐 판정의 '다음 조각' 후보. 체크아웃으로 세지 않는다. */
export async function fetchArrivals(s: WingsSession, branch: WingsBranchKey, from: string, to: string) {
  const out: Record<string, unknown>[] = []
  for (const [a, b] of dayChunks(from, to)) out.push(...await rsvnOnce(s, branch, rsvnBody(branch, { arrv: [compact(a), compact(b)], status: 'CI,CO,CH' }), `입실 ${a}~${b}`))
  return out
}

/** 원본 스크립트(wings_checkouts.py fetch_inhouse_partners)와 같은 후보: 입실일 from~to, 상태 CI만. 대조용. */
export async function fetchInhouseLegacy(s: WingsSession, branch: WingsBranchKey, from: string, to: string) {
  return rsvnOnce(s, branch, rsvnBody(branch, { arrv: [compact(from), compact(to)], status: 'CI' }), `재실 ${from}~${to}`)
}
