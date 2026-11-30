-- ota_channel_checkouts 에 출처 칸(source)을 단다. 멱등 — 다시 실행해도 결과·에러가 같다.
--
-- 배경 (2026-11-30): 리뷰 작성률 분모(채널별 주간 체크아웃 수)를 Wings에서 매주 자동으로 채운다
--   (app/api/cron/wings-checkouts, Vercel Cron 화 04:00 KST · 과거 주는 scripts/backfill-wings-checkouts.ts).
--   자동 값이 사람이 넣은 값을 덮어쓰면 안 되므로, OTA 상세 3종(ota_score_dist·ota_complaints·ota_voc)의
--   source 관례(manual|derived)를 따라 출처를 남긴다.
--     manual = 사람이 「데이터 입력」으로 넣은 값. 크론·소급이 절대 덮어쓰지 않는다.
--     wings  = Wings 「전체 고객 목록」에서 센 값. 크론이 다시 세어 갱신한다.
-- 기존 20행(신설 Agoda 2026-03-10 ~ 07-20)은 전부 손 입력이라 기본값 manual 로 채워진다.
--
-- 🔴 순서: 이 SQL 을 먼저 실행하고 나서 코드를 배포한다. 새 코드의 손 입력 API 는 source='manual' 을 함께 쓰므로
--    칸이 없으면 저장이 실패한다(화면 조회는 '*' 로 읽어 칸이 없어도 깨지지 않는다).

alter table ota_channel_checkouts add column if not exists source text not null default 'manual';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ota_channel_checkouts_source_chk') then
    alter table ota_channel_checkouts
      add constraint ota_channel_checkouts_source_chk check (source in ('manual', 'wings'));
  end if;
end $$;

-- 크론이 '언제 마지막으로 고쳐 썼는지' 볼 수 있게(선택). created_at 은 처음 넣은 시각이라 갱신이 보이지 않는다.
alter table ota_channel_checkouts add column if not exists updated_at timestamptz default now();

-- 확인
-- select source, count(*) from ota_channel_checkouts group by source;   -- 적용 직후: manual 20
