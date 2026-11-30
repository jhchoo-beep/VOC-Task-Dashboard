import { describe, expect, it } from 'vitest'
import {
  OUTSIDE_OTA, channelOf, countBranchDaily, dayChunks, isYeonbakSeam, jjcYeonbakSkip, kstToday, namePrefixOf, outsideByAccount,
  parseJjcYeonbak, planCheckoutWrites, planIntervals, sumInterval, toStayRow,
} from './wingsCheckouts'

// 고정 샘플: 실제 Wings 응답 칸 이름 그대로, 이름은 가짜(접두만 의미 있음)
let seq = 0
const raw = (o: Record<string, unknown>) => ({
  RSVN_STATUS_CODE: 'CO', ROOM_NO: '0301', INHS_GEST_NAME: '가나다', ARRV_DATE: '20261116', DEPT_DATE: '20261117',
  ACCOUNT: '아고다', MARKET_CODE: 'OTA', RSVN_NO: String(++seq), FOLIO_NO: '1', VIP_CODE: '', COMT: '', ...o,
})
const row = (o: Record<string, unknown>) => toStayRow(raw(o))

describe('channelOf — 원본 스크립트 매핑 그대로', () => {
  it('신설·동대문은 판매처 이름이 정확히 같아야 한다', () => {
    expect(channelOf('ssd', '아고다')).toBe('Agoda')
    expect(channelOf('ddm', '놀유니버스')).toBe('NOL')
    expect(channelOf('ssd', '여기어때')).toBe('여기어때')
    expect(channelOf('ssd', '트립닷컴(매출)')).toBeNull()
    expect(channelOf('ssd', '맹그로브 동대문')).toBeNull() // B2B
  })
  it('고성은 Agoda·Airbnb·NOL 만', () => {
    expect(channelOf('gs', '에어비앤비')).toBe('Airbnb')
    expect(channelOf('gs', '부킹닷컴')).toBeNull()
  })
  it('제주시티는 접미가 붙은 판매처도 정규식으로 잡는다', () => {
    expect(channelOf('jjc', '트립닷컴(매출)')).toBe('Trip.com')
    expect(channelOf('jjc', 'NOL(매출)')).toBe('NOL')
    expect(channelOf('jjc', '부킹엔진')).toBeNull()
  })
})

describe('연박 술어', () => {
  it('신설·동대문 seam: 태그 퇴실 + 다음 조각이 (연박1) 이 아닌 태그면 이어짐', () => {
    expect(isYeonbakSeam('(연박1)*', '(연박2)*')).toBe(true)
    expect(isYeonbakSeam('(연박2)*', '(연박3)*')).toBe(true)
    expect(isYeonbakSeam('(연박2)*', '(연박1)*')).toBe(false) // 새 예약의 첫 조각 = 진짜 턴오버
    expect(isYeonbakSeam('*', '(연박2)*')).toBe(false)        // 무태그 퇴실
    expect(isYeonbakSeam('(연박2)*', '*')).toBe(false)        // 다음이 무태그
    expect(isYeonbakSeam('(연박1)*', '(연박12)*')).toBe(true) // 12 는 1 이 아니다
  })
  it('이름은 접두만 남긴다(원본은 가린 이름으로 판정)', () => {
    expect(namePrefixOf('(연박2) 홍길동')).toBe('(연박2)*')
    expect(namePrefixOf('(LSP)(연박1)홍길동')).toBe('(LSP)(연박1)*')
    expect(namePrefixOf('홍길동')).toBe('*')
    expect(namePrefixOf('')).toBe('')
    expect(row({ INHS_GEST_NAME: '(연박3)홍길동' }).namePrefix).toBe('(연박3)*')
  })
  it('제주시티 n/N: n<N 이면 제외, 마커만 있고 못 읽으면 제외하지 않고 센다', () => {
    expect(parseJjcYeonbak('연박 1/3')).toEqual([1, 3])
    expect(parseJjcYeonbak('연박(123456) v(2/2)')).toEqual([2, 2])
    expect(parseJjcYeonbak('조식 2인')).toBeNull()
    expect(jjcYeonbakSkip([1, 3], '')).toEqual([true, false])
    expect(jjcYeonbakSkip([3, 3], '')).toEqual([false, false])
    expect(jjcYeonbakSkip(null, 'A')).toEqual([false, true])
  })
})

describe('countBranchDaily', () => {
  it('신설: 같은 방·퇴실일=다음 입실일·태그 이어짐인 조각만 뺀다. CH 는 세지 않는다', () => {
    const co = [
      row({ ROOM_NO: '0301', INHS_GEST_NAME: '(연박1)가', ARRV_DATE: '20261116', DEPT_DATE: '20261118' }), // 다음 조각 있음 → 제외
      row({ ROOM_NO: '0301', INHS_GEST_NAME: '(연박2)가', ARRV_DATE: '20261118', DEPT_DATE: '20261120' }), // 마지막 조각 → 셈
      row({ ROOM_NO: '0302', INHS_GEST_NAME: '나', DEPT_DATE: '20261118', ACCOUNT: '부킹닷컴' }),
      row({ ROOM_NO: '0303', INHS_GEST_NAME: '다', DEPT_DATE: '20261118', ACCOUNT: '맹그로브 신설', MARKET_CODE: 'B2B' }),
      row({ ROOM_NO: '0304', RSVN_STATUS_CODE: 'CH', DEPT_DATE: '20261118' }),
    ]
    const d = countBranchDaily('ssd', co)
    expect(d.rowsCo).toBe(4)
    expect(d.excludedYeonbak).toBe(1)
    expect(sumInterval(d, 'Agoda', '2026-11-17', '2026-11-23')).toEqual({ rows: 2, excluded: 1, checkouts: 1 })
    expect(sumInterval(d, 'Booking', '2026-11-17', '2026-11-23').checkouts).toBe(1)
    expect(outsideByAccount(d, '2026-11-17', '2026-11-23')).toEqual([{ account: '맹그로브 신설', checkouts: 1, otaMarket: 0 }])
    expect(sumInterval(d, OUTSIDE_OTA, '2026-11-17', '2026-11-23').checkouts).toBe(1)
  })
  it('다음 조각이 퇴실 목록에 없으면 입실 후보(partners)에서 찾는다 — 방번호 앞 0 무시', () => {
    const co = [row({ ROOM_NO: '0413', INHS_GEST_NAME: '(연박1)가', DEPT_DATE: '20261123' })]
    const partner = row({ RSVN_STATUS_CODE: 'CI', ROOM_NO: '413', INHS_GEST_NAME: '(연박2)가', ARRV_DATE: '20261123', DEPT_DATE: '20261126' })
    expect(countBranchDaily('ddm', co).excludedYeonbak).toBe(0)
    expect(countBranchDaily('ddm', co, [partner]).excludedYeonbak).toBe(1)
  })
  it('같은 예약이 두 조회에 겹쳐 와도 자기 자신과 짝짓지 않는다(당일 이용 행)', () => {
    const x = raw({ ROOM_NO: '0501', INHS_GEST_NAME: '(연박2)가', ARRV_DATE: '20261118', DEPT_DATE: '20261118' })
    const d = countBranchDaily('ssd', [toStayRow(x)], [toStayRow({ ...x })])
    expect(d.excludedYeonbak).toBe(0)
  })
  it('고성은 연박 판정을 적용하지 않는다(원본 기본값, 정본에 고성 규칙 없음)', () => {
    const co = [
      row({ ROOM_NO: '0101', INHS_GEST_NAME: '(연박1)가', DEPT_DATE: '20261118' }),
      row({ ROOM_NO: '0101', INHS_GEST_NAME: '(연박2)가', ARRV_DATE: '20261118', DEPT_DATE: '20261120' }),
    ]
    expect(countBranchDaily('gs', co).excludedYeonbak).toBe(0)
    expect(countBranchDaily('gs', co, [], { applySeamGs: true }).excludedYeonbak).toBe(1)
  })
  it('제주시티는 비고 n/N 으로 판정하고 방 seam 은 쓰지 않는다', () => {
    const co = [
      row({ ROOM_NO: '0201', COMT: '연박 1/2', ACCOUNT: '아고다(매출)', DEPT_DATE: '20261118' }),
      row({ ROOM_NO: '0201', COMT: '연박 2/2', ACCOUNT: '아고다(매출)', ARRV_DATE: '20261118', DEPT_DATE: '20261119' }),
      row({ ROOM_NO: '0202', VIP_CODE: 'A', ACCOUNT: '아고다(매출)', DEPT_DATE: '20261118' }),
      row({ ROOM_NO: '0203', INHS_GEST_NAME: '(연박1)가', ACCOUNT: '아고다(매출)', DEPT_DATE: '20261118' }),
      row({ ROOM_NO: '0203', INHS_GEST_NAME: '(연박2)가', ACCOUNT: '아고다(매출)', ARRV_DATE: '20261118', DEPT_DATE: '20261119' }),
    ]
    const d = countBranchDaily('jjc', co)
    expect(d.excludedYeonbak).toBe(1)
    expect(d.jjcUnparsedMarker).toBe(1)
    expect(sumInterval(d, 'Agoda', '2026-11-17', '2026-11-23').checkouts).toBe(4)
  })
  it('비고 원문은 행에 남기지 않는다(조각번호만)', () => {
    const r = row({ COMT: '연박 1/2 010-0000-0000' })
    expect(JSON.stringify(r)).not.toContain('010')
    expect(r.jjcPiece).toEqual([1, 2])
  })
})

describe('planIntervals — week_start = 스냅샷 날짜, 구간 = 직전 스냅샷 다음 날 ~ 그 날(최대 7일)', () => {
  const snaps = new Map([[1, ['2026-10-05', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-30']]])
  it('월요일 스냅샷이면 화~월 7일(주 라벨 규약과 같다)', () => {
    const iv = planIntervals(snaps, '2026-12-01')
    expect(iv.find(x => x.weekStart === '2026-10-26')).toEqual({ propertyId: 1, weekStart: '2026-10-26', from: '2026-10-20', to: '2026-10-26' })
  })
  it('수집이 빠진 14일 간격은 한 주(7일)로 자른다', () => {
    const iv = planIntervals(snaps, '2026-12-01')
    expect(iv.find(x => x.weekStart === '2026-10-19')).toMatchObject({ from: '2026-10-13', to: '2026-10-19' })
  })
  it('오늘(KST) 이후에 끝나는 구간은 만들지 않는다 — 월요일 퇴실이 다 끝난 뒤에만', () => {
    expect(planIntervals(snaps, '2026-11-30').map(x => x.weekStart)).not.toContain('2026-11-30')
    expect(planIntervals(snaps, '2026-12-01').map(x => x.weekStart)).toContain('2026-11-30')
  })
  it('latest 는 property 별 최근 N개', () => {
    expect(planIntervals(snaps, '2026-12-01', { latest: 2 }).map(x => x.weekStart)).toEqual(['2026-11-02', '2026-11-30'])
  })
  it('첫 스냅샷은 구간을 만들지 않는다(작성률 델타가 없다)', () => {
    expect(planIntervals(snaps, '2026-12-01').map(x => x.weekStart)).not.toContain('2026-10-05')
  })
  it('kstToday 는 UTC 15시 이후를 다음 날로 본다', () => {
    expect(kstToday(new Date('2026-11-30T14:59:00Z'))).toBe('2026-11-30')
    expect(kstToday(new Date('2026-11-30T15:00:00Z'))).toBe('2026-12-01')
  })
})

describe('planCheckoutWrites — 손 입력 보호', () => {
  const computed = [
    { property_id: 1, week_start: '2026-07-20', checkout_count: 150 },
    { property_id: 1, week_start: '2026-07-27', checkout_count: 140 },
    { property_id: 1, week_start: '2026-08-03', checkout_count: 130 },
    { property_id: 2, week_start: '2026-08-03', checkout_count: 10 },
    { property_id: 3, week_start: '2026-08-03', checkout_count: 5 },
  ]
  const existing = [
    { property_id: 1, week_start: '2026-07-20', checkout_count: 147, source: 'manual' },
    { property_id: 1, week_start: '2026-07-27', checkout_count: 139, source: 'wings' },
    { property_id: 1, week_start: '2026-08-03', checkout_count: 130, source: 'wings' },
    { property_id: 2, week_start: '2026-08-03', checkout_count: 9 }, // 마이그레이션 전 행 = 손 입력으로 본다
  ]
  it('manual·source 없음은 keep-manual, wings 는 값이 다르면 update, 같으면 same, 없으면 insert', () => {
    expect(planCheckoutWrites(computed, existing).map(p => p.action)).toEqual(['keep-manual', 'update', 'same', 'keep-manual', 'insert'])
  })
})

describe('dayChunks', () => {
  it('7일 단위로 끝까지 자른다', () => {
    expect(dayChunks('2026-11-01', '2026-11-16')).toEqual([['2026-11-01', '2026-11-07'], ['2026-11-08', '2026-11-14'], ['2026-11-15', '2026-11-16']])
  })
})
