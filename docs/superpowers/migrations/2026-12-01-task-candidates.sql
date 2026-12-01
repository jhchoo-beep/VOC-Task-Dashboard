-- STAY VOC 2.0 수행과제 후보의 FO 선택(설계: docs/superpowers/specs/2026-12-01-v2-task-candidates-design.md)
-- 행이 없으면 「대기」. 진행인데 task_id 가 비면(과제 삭제) 화면은 대기로 본다.
-- tasks 표와 같은 방식: RLS 꺼짐, 쓰기는 세션을 확인하는 API 라우트(/api/task-candidates, /api/tasks)로만.

create table if not exists task_candidates (
  id          uuid primary key default gen_random_uuid(),
  branch      text not null,
  period      text not null,                       -- 2026-11 / 고성은 2026-Q4
  phenomenon  text not null,                       -- voc_stars.phenomenon 과 같은 글자
  decision    text not null check (decision in ('진행', '제외')),
  reason      text,
  task_id     uuid references tasks(id) on delete set null,
  snapshot    jsonb not null default '{}'::jsonb,  -- 고른 순간의 rank, count, avg, contrib, index, n_reviews, review_ids
  decided_by  text,
  decided_at  timestamptz not null default now(),
  unique (branch, period, phenomenon)
);

-- 12/1 불편 지수로 등록한 11월 과제 9건을 진행으로 잇는다. 이관분 snapshot 은 비워 두고 화면은 현재 계산값을 보인다.
insert into task_candidates (branch, period, phenomenon, decision, task_id, decided_by, decided_at)
select t.branch, '2026-11', split_part(t.churn_trigger[1], ' — ', 2), '진행', t.id, '추재헌', t.created_at
from tasks t
where t.id in (
  'd0ac42b4-f632-4af2-a092-38844f86cb32', 'df78eedc-ca3f-49c6-9e8b-eb5e2d10a9dd', '294d7f15-aa81-4676-b207-c1fffe3c2605',
  'b30bfe06-4616-45cb-917a-bb90b6c7fb10', '73fc2f9e-0958-46d5-ba57-cff0494659fc', 'acb9755d-faa7-4c3f-8fb3-7fed3586df75',
  '54c98fb5-85b2-409c-82ed-d29cd06a8b09', '191954d0-9c55-4d73-b95c-b16f81c7e70c', '0fc1e7cc-057f-4b08-aaea-772dbec369b4'
)
on conflict (branch, period, phenomenon) do nothing;
