-- ════════════════════════════════════════════════════════════════════════
--  구글 플레이 결제 2단계 — 크레딧 묶음 (2026-12-04)
-- ════════════════════════════════════════════════════════════════════════
--
--  사장님 2026-12-04 "나머지 크레딧 구매하는것도 오픈해볼가". 20번·21번(구글 결제 1단계) 다음에 돌린다.
--
--  ① 크레딧 주머니(credit_lots) — 산 묶음마다 한 줄. 산 날부터 1년(약관 제10조 3항). 먼저 끝나는 묶음부터 쓴다.
--  ② 쓴 기록(credit_spends) — 어느 묶음에서 몇 개 썼는지 적어 두고, 만들기가 실패하면 그 묶음으로 되돌린다.
--  ③ 쓰는 길 두 가지 — 값은 관리실 '크레딧 쓰는 값'(app_offer_settings.credit_costs, 비어 있으면 동화 50 · 캐릭터 20 · 다시 그리기 5)
--       charge_story_credit            동화 1권. 가족 패스 이번 달 몫·동화 크레딧이 남았으면 그것부터 쓰고, 없을 때만 크레딧을 쓴다.
--       charge_family_portrait_credit  가족 캐릭터 1명(처음 그리기, 다시 그리기 1번 포함) · 그 뒤 다시 그리기 1번
--     화면이 보여 준 값(p_credit_max · p_credit)보다 비싸면 받지 않는다.
--  ④ 문지기(credit_wallet_gate) — 요금제 없이 크레딧만 산 회원이 AI 경로를 부를 때. 줄거리 한도는 산 크레딧으로 만들 수 있는 1권마다 8번.
--  ⑤ 서버만 부르는 지급(google_play_apply_credits) — 1단계와 같은 서버 열쇠. 토큰 하나에 한 번만 준다.
--     결제가 취소·환불된 것이 확인되면 그 묶음의 남은 크레딧을 막는다(이미 쓴 것은 되돌리지 않는다).
--  ⑥ 관리실 — 회원의 묶음·쓴 기록 읽기(master_member_wallet).
--
--  1단계의 값 받기 함수(charge_story · refund_story · charge_family_portrait · family_portrait_undo · credit_gate)는 갈아 끼우지 않는다.
--  되돌리기는 방아쇠(trigger) 두 개가 한다 — 예전 SQL 을 다시 돌려도 이 파일과 꼬이지 않는다.
--  갈아 끼우는 것은 google_play_my_purchases 하나(크레딧을 많이 사도 구독 토큰이 목록에서 밀려나지 않게).
--
--  여러 번 돌려도 안전하다.
-- ────────────────────────────────────────────────────────────────────────


-- ① 크레딧 주머니 ─────────────────────────────────────────────────────────

create table if not exists public.credit_lots (
  id             bigint generated always as identity primary key,
  owner          uuid references auth.users(id) on delete set null,   -- 탈퇴해도 기록은 남는다
  owner_username text,
  purchase_token text not null unique,                                -- 구글 구매 하나에 한 묶음
  product_id     text not null check (product_id in ('credit_pack_1','credit_pack_2','credit_pack_3')),
  credits        integer not null check (credits between 1 and 1000000),
  left_credits   integer not null,
  price_won      integer not null check (price_won between 0 and 10000000),
  test           boolean not null default false,                      -- 라이선스 테스터의 시험 구매
  bought_at      timestamptz not null default now(),
  expires_at     timestamptz not null,
  revoked_at     timestamptz,                                         -- 결제 취소·환불 확인 — 남은 크레딧을 막는다
  constraint credit_lots_left check (left_credits between 0 and credits),
  constraint credit_lots_period check (expires_at > bought_at)
);
create index if not exists credit_lots_owner_idx on public.credit_lots (owner, expires_at);
alter table public.credit_lots enable row level security;
revoke all on public.credit_lots from anon, authenticated;
revoke all on sequence public.credit_lots_id_seq from anon, authenticated;
-- 본인은 남은 양과 만료일만 읽는다(구매 토큰 칸은 못 읽는다)
grant select (id, owner, credits, left_credits, bought_at, expires_at, revoked_at) on public.credit_lots to authenticated;
drop policy if exists "credit_lots 본인 열람" on public.credit_lots;
create policy "credit_lots 본인 열람" on public.credit_lots for select to authenticated using (auth.uid() = owner);


-- ② 쓴 기록 ───────────────────────────────────────────────────────────────

create table if not exists public.credit_spends (
  id          bigint generated always as identity primary key,
  owner       uuid references auth.users(id) on delete set null,
  use         text not null check (use in ('book','character','draw')),
  amount      integer not null check (amount between 1 and 1000000),
  parts       jsonb not null check (jsonb_typeof(parts) = 'array'),   -- [{"lot": 묶음 번호, "n": 쓴 수}]
  at          timestamptz not null default now(),
  refunded_at timestamptz
);
create index if not exists credit_spends_owner_idx on public.credit_spends (owner, at desc);
alter table public.credit_spends enable row level security;
revoke all on public.credit_spends from anon, authenticated;
revoke all on sequence public.credit_spends_id_seq from anon, authenticated;
grant select (id, owner, use, amount, at, refunded_at) on public.credit_spends to authenticated;
drop policy if exists "credit_spends 본인 열람" on public.credit_spends;
create policy "credit_spends 본인 열람" on public.credit_spends for select to authenticated using (auth.uid() = owner);


-- 쓰는 곳별 값 — 관리실 값, 비어 있거나 모양이 틀리면 앱 기본값(lib/plans DEFAULT_CREDIT_COSTS 와 같다 — 시험이 맞춰 본다)
create or replace function public.credit_cost(p_use text)
returns integer
language sql security definer stable
set search_path = public as $$
  select coalesce(
    (select case when public.offer_int_ok(s.credit_costs -> p_use, 0, 100000)
                 then (s.credit_costs ->> p_use)::numeric::integer end
       from public.app_offer_settings s where s.id = 1),
    case p_use when 'book' then 50 when 'character' then 20 when 'draw' then 5 end);
$$;
revoke all on function public.credit_cost(text) from public, anon, authenticated;

-- 쓸 수 있는 크레딧 — 기간이 남았고 막히지 않은 묶음의 합
create or replace function public.credit_left(p_owner uuid)
returns integer
language sql security definer stable
set search_path = public as $$
  select coalesce(sum(l.left_credits), 0)::integer
    from public.credit_lots l
   where l.owner = p_owner and l.revoked_at is null and l.expires_at > now();
$$;
revoke all on function public.credit_left(uuid) from public, anon, authenticated;

-- 크레딧 쓰기 — 먼저 끝나는 묶음부터. 모자라면 아무것도 안 쓰고 null.
create or replace function public.credit_take(p_owner uuid, p_use text, p_amount integer)
returns bigint
language plpgsql security definer
set search_path = public as $$
declare
  r       record;
  v_need  integer := p_amount;
  v_n     integer;
  v_parts jsonb := '[]'::jsonb;
  v_id    bigint;
begin
  if p_owner is null or p_amount is null or p_amount < 1 then
    return null;
  end if;
  -- 잠근 뒤에 센다 — 두 번 눌러 같은 크레딧을 두 번 쓰지 않게
  perform 1 from public.credit_lots l
   where l.owner = p_owner and l.left_credits > 0 and l.revoked_at is null and l.expires_at > now()
   order by l.expires_at, l.id for update;
  if public.credit_left(p_owner) < p_amount then
    return null;
  end if;
  for r in
    select l.id, l.left_credits from public.credit_lots l
     where l.owner = p_owner and l.left_credits > 0 and l.revoked_at is null and l.expires_at > now()
     order by l.expires_at, l.id
  loop
    exit when v_need <= 0;
    v_n := least(v_need, r.left_credits);
    update public.credit_lots set left_credits = left_credits - v_n where id = r.id;
    v_parts := v_parts || jsonb_build_object('lot', r.id, 'n', v_n);
    v_need := v_need - v_n;
  end loop;
  if v_need > 0 then
    raise exception '크레딧이 부족합니다.' using errcode = '22003';   -- 위에서 세어 두어 오지 않는다(안전판)
  end if;
  insert into public.credit_spends (owner, use, amount, parts) values (p_owner, p_use, p_amount, v_parts)
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.credit_take(uuid, text, integer) from public, anon, authenticated;

-- 되돌리기 — 쓴 묶음에 그대로 돌려준다. 한 번만.
create or replace function public.credit_give_back(p_spend bigint)
returns boolean
language plpgsql security definer
set search_path = public as $$
declare
  s public.credit_spends%rowtype;
  e jsonb;
begin
  select * into s from public.credit_spends where id = p_spend for update;
  if not found or s.refunded_at is not null then
    return false;
  end if;
  for e in select * from jsonb_array_elements(s.parts) loop
    update public.credit_lots
       set left_credits = least(credits, left_credits + (e ->> 'n')::integer)
     where id = (e ->> 'lot')::bigint;
  end loop;
  update public.credit_spends set refunded_at = now() where id = p_spend;
  return true;
end; $$;
revoke all on function public.credit_give_back(bigint) from public, anon, authenticated;


-- 크레딧을 사면 그 크레딧으로 만들 수 있는 1권마다 줄거리 8번(요금제 없는 회원의 한도 — 18번 SQL 과 같은 규칙)
create or replace function public.credit_budget_on_lot()
returns trigger
language plpgsql security definer
set search_path = public as $$
declare
  n integer := greatest(8, (new.credits / greatest(1, public.credit_cost('book'))) * 8);
begin
  if new.owner is not null then
    insert into public.credit_ai_budget (owner, outlines_left) values (new.owner, least(n, 1000))
      on conflict (owner) do update
        set outlines_left = least(public.credit_ai_budget.outlines_left + n, 1000), updated_at = now();
  end if;
  return new;
end; $$;
revoke all on function public.credit_budget_on_lot() from public, anon, authenticated;
drop trigger if exists credit_lots_budget on public.credit_lots;
create trigger credit_lots_budget after insert on public.credit_lots
  for each row execute function public.credit_budget_on_lot();


-- ③ 쓰는 길 ───────────────────────────────────────────────────────────────

-- 동화 — 대본 값 줄(story_charges)에 '크레딧으로 시작했다'와 쓴 기록 번호를 남긴다
alter table public.story_charges add column if not exists credit_spend bigint;
alter table public.story_charges drop constraint if exists story_charges_credit_kind_check;
alter table public.story_charges add constraint story_charges_credit_kind_check
  check (credit_kind is null or credit_kind in ('free','pass','credit'));

-- 동화 1권을 크레딧으로 — 크레딧을 동화 크레딧 1권으로 바꿔 곧바로 쓴다(그 뒤 셈은 charge_story 그대로).
-- 가족 패스 이번 달 몫·동화 크레딧이 남았으면 그것부터 쓴다. 같은 줄거리로 다시 쓰기면 예전처럼 공짜 횟수를 센다.
create or replace function public.charge_story_credit(p_outline_key text, p_pages integer, p_credit_max integer)
returns json
language plpgsql security definer
set search_path = public as $$
declare
  me      public.profiles%rowtype;
  v_have  integer := 0;
  v_cost  integer;
  v_spend bigint;
  v_out   json;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;
  if p_credit_max is null or p_credit_max < 1 then
    raise exception '크레딧 값이 올바르지 않습니다.' using errcode = '22023';
  end if;
  select * into me from public.profiles where id = auth.uid() for update;
  if not found then
    raise exception '회원 정보를 찾을 수 없습니다.' using errcode = '42501';
  end if;
  if me.is_master or exists (select 1 from public.story_charges where owner = me.id and outline_key = p_outline_key) then
    return public.charge_story(p_outline_key, p_pages, 2, false);
  end if;

  select b.free_left + case when b.pass_until > now() then b.pass_left else 0 end into v_have
    from public.book_credits b where b.owner = me.id for update;
  if coalesce(v_have, 0) > 0 then
    return public.charge_story(p_outline_key, p_pages, 2, true);
  end if;

  v_cost := public.credit_cost('book');
  if v_cost is null or v_cost < 1 or v_cost > p_credit_max then
    raise exception '동화 1권의 크레딧 값이 바뀌었어요. 화면을 새로 고친 뒤 다시 해 주세요.' using errcode = '22023';
  end if;
  v_spend := public.credit_take(me.id, 'book', v_cost);
  if v_spend is null then
    raise exception '크레딧이 부족합니다.' using errcode = '22003';
  end if;

  -- 이 거래 안에서만 잠깐 1권 — 바로 아래 charge_story 가 쓴다(실패하면 전부 되돌아간다)
  insert into public.book_credits (owner, free_left) values (me.id, 1)
    on conflict (owner) do update set free_left = public.book_credits.free_left + 1, updated_at = now();
  v_out := public.charge_story(p_outline_key, p_pages, 2, true);
  if (v_out ->> 'credit_kind') is distinct from 'free' then
    raise exception '크레딧으로 시작하지 못했어요. 다시 해 주세요.' using errcode = '22023';
  end if;
  update public.story_charges set credit_kind = 'credit', credit_spend = v_spend
   where owner = me.id and outline_key = p_outline_key;
  return (v_out::jsonb || jsonb_build_object('credit_kind', 'credit', 'credits_used', v_cost,
                                             'wallet_left', public.credit_left(me.id)))::json;
end; $$;
revoke all on function public.charge_story_credit(text, integer, integer) from public, anon;
grant execute on function public.charge_story_credit(text, integer, integer) to authenticated;

-- 대본이 실패해 refund_story 가 그 줄을 지우면 쓴 크레딧을 되돌린다.
-- 대본을 이미 넘긴 뒤(delivered_at)라면 돌려주지 않는다 — 받은 뒤 되돌리기를 직접 불러 크레딧만 돌려받는 길을 막는다.
alter table public.story_charges add column if not exists delivered_at timestamptz;
create or replace function public.credit_back_on_story()
returns trigger
language plpgsql security definer
set search_path = public as $$
begin
  if old.credit_kind = 'credit' and old.credit_spend is not null and old.delivered_at is null then
    perform public.credit_give_back(old.credit_spend);
  end if;
  return old;
end; $$;

-- 서버가 크레딧으로 시작한 대본을 넘기기 바로 앞에 부른다. 그 사이 값 낸 줄이 지워졌으면(되돌려졌으면) false — 서버가 대본을 넘기지 않는다.
create or replace function public.mark_story_delivered(p_outline_key text)
returns boolean
language plpgsql security definer
set search_path = public as $$
begin
  update public.story_charges set delivered_at = coalesce(delivered_at, now())
   where owner = auth.uid() and outline_key = p_outline_key;
  return found;
end; $$;
revoke all on function public.mark_story_delivered(text) from public, anon;
grant execute on function public.mark_story_delivered(text) to authenticated;

revoke all on function public.credit_back_on_story() from public, anon, authenticated;
drop trigger if exists story_charges_credit_back on public.story_charges;
create trigger story_charges_credit_back after delete on public.story_charges
  for each row execute function public.credit_back_on_story();


-- 가족 그리기 — 마지막 그리기를 크레딧으로 했으면 그 쓴 기록 번호
alter table public.family_portraits add column if not exists last_credit bigint;

-- 그리기가 실패해 횟수가 줄면(family_portrait_undo) 크레딧을 되돌린다. 크레딧 아닌 그리기가 이어지면 표시를 지운다.
create or replace function public.credit_back_on_portrait()
returns trigger
language plpgsql security definer
set search_path = public as $$
begin
  if new.draws < old.draws then
    if old.last_credit is not null then
      perform public.credit_give_back(old.last_credit);
    end if;
    new.last_credit := null;
  elsif new.draws > old.draws and new.last_credit is not distinct from old.last_credit then
    new.last_credit := null;
  end if;
  return new;
end; $$;
revoke all on function public.credit_back_on_portrait() from public, anon, authenticated;
drop trigger if exists family_portraits_credit_back on public.family_portraits;
create trigger family_portraits_credit_back before update on public.family_portraits
  for each row execute function public.credit_back_on_portrait();

-- 가족 캐릭터를 크레딧으로 — 처음 그리기는 '가족 캐릭터 1명'(다시 그리기 1번 포함), 그 뒤는 '가족 그리기 1번'.
-- p_credit 은 화면이 보여 준 크레딧 값. 화면이 크레딧으로 보여 준 그리기는 크레딧으로만 받는다
-- (여러 명을 한꺼번에 그릴 때 요청이 닿는 순서와 상관없이 화면과 같게).
create or replace function public.charge_family_portrait_credit(p_member text, p_credit integer)
returns json
language plpgsql security definer
set search_path = public as $$
declare
  me      public.profiles%rowtype;
  fp      public.family_portraits%rowtype;
  v_use   text;
  v_cost  integer;
  v_spend bigint;
  v_lease uuid;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;
  if p_member is null or p_member !~ '^[a-z0-9-]{1,40}$' then
    raise exception '가족 id 가 올바르지 않습니다.' using errcode = '22023';
  end if;
  if p_credit is null or p_credit < 1 then
    raise exception '크레딧 값이 올바르지 않습니다.' using errcode = '22023';
  end if;
  select * into me from public.profiles where id = auth.uid();
  if not found then
    raise exception '회원 정보를 찾을 수 없습니다.' using errcode = '42501';
  end if;
  if me.is_master then
    return public.charge_family_portrait(p_member, null);
  end if;

  insert into public.family_portraits (owner, member_id) values (me.id, p_member)
    on conflict (owner, member_id) do nothing;
  select * into fp from public.family_portraits where owner = me.id and member_id = p_member for update;

  -- 앞 그리기가 아직 안 끝났으면 예전 규칙 그대로(busy), 90초가 지났으면 되돌리고 이어 간다
  if fp.draws > fp.delivered then
    if fp.updated_at > now() - interval '90 seconds' then
      return public.charge_family_portrait(p_member, 0);
    end if;
    perform public.family_portrait_undo(me.id, p_member);
    select * into fp from public.family_portraits where owner = me.id and member_id = p_member;
  end if;

  -- 포함된 다시 그리기 — 값이 없다
  if fp.draws = 1 then
    return public.charge_family_portrait(p_member, 0);
  end if;

  v_use := case when fp.draws <= 0 then 'character' else 'draw' end;
  v_cost := public.credit_cost(v_use);
  if v_cost is null or v_cost < 1 or v_cost > p_credit then
    return json_build_object('status', 'price', 'cost', 0, 'credit_cost', v_cost, 'draws', fp.draws,
                             'tokens', me.tokens, 'credit_left', public.credit_left(me.id));
  end if;
  v_spend := public.credit_take(me.id, v_use, v_cost);
  if v_spend is null then
    raise exception '크레딧이 부족합니다.' using errcode = '22003';
  end if;

  v_lease := gen_random_uuid();
  update public.family_portraits
     set draws = draws + 1, last_entry = null, lease = v_lease, last_free = false, last_pass = false,
         last_credit = v_spend, updated_at = now()
   where owner = me.id and member_id = p_member
   returning draws into fp.draws;
  return json_build_object('status', 'ok', 'charged', 0, 'entry', null, 'draw', fp.draws, 'lease', v_lease,
                           'tokens', me.tokens, 'free_used', false, 'credit_used', v_cost,
                           'credit_left', public.credit_left(me.id));
end; $$;
revoke all on function public.charge_family_portrait_credit(text, integer) from public, anon;
grant execute on function public.charge_family_portrait_credit(text, integer) to authenticated;


-- ④ 문지기 ────────────────────────────────────────────────────────────────
-- 서버가 요금제 → credit_gate(동화 크레딧) 다음으로 묻는다(lib/create-access-server).
--   outline  동화 1권 값이 주머니에 있고 줄거리 한도가 남았으면 1 깎고 통과
--   story    동화 1권 값이 있으면 통과(값은 charge_story_credit 이 대본을 쓰기 전에 받는다)
--   portrait 다시 그리기 값 이상이 있거나, 이미 값을 낸 사람의 '포함된 다시 그리기'가 남았으면 통과
--   image · upload 는 동화를 시작하면 credit_gate 가 연다(크레딧으로 시작해도 같다)
create or replace function public.credit_wallet_gate(p_kind text)
returns boolean
language plpgsql security definer
set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_left integer;
  v_book integer;
  v_low  integer;
begin
  if v_uid is null then
    return false;
  end if;
  v_left := public.credit_left(v_uid);
  if p_kind = 'portrait' then
    v_low := least(nullif(public.credit_cost('draw'), 0), nullif(public.credit_cost('character'), 0));
    return (v_low is not null and v_left >= v_low)
        or exists (select 1 from public.family_portraits f where f.owner = v_uid and f.draws = 1 and f.delivered = 1);
  end if;
  v_book := public.credit_cost('book');
  if v_book is null or v_book < 1 or v_left < v_book then
    return false;
  end if;
  if p_kind = 'story' then
    return true;
  elsif p_kind = 'outline' then
    update public.credit_ai_budget set outlines_left = outlines_left - 1, updated_at = now()
     where owner = v_uid and outlines_left > 0;
    return found;
  end if;
  return false;
end; $$;
revoke all on function public.credit_wallet_gate(text) from public, anon;
grant execute on function public.credit_wallet_gate(text) to authenticated;


-- ⑤ 서버만 부르는 지급 ─────────────────────────────────────────────────────

-- 크레딧 묶음 하나를 구글 응답대로 맞춘다. 처음 '결제됨'을 본 때 한 번만 준다(산 날부터 1년).
-- 준 뒤에 '취소'로 바뀌면(환불) 남은 크레딧을 막는다.
create or replace function public.google_play_apply_credits(
  p_key          text,
  p_token        text,
  p_product      text,
  p_paid         boolean,
  p_pending      boolean,
  p_order_id     text,
  p_acknowledged boolean,
  p_test         boolean,
  p_amount       integer,
  p_credits      integer
)
returns json
language plpgsql security definer
set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_name  text;
  gp      public.google_play_purchases%rowtype;
  v_given boolean := false;
  v_back  boolean := false;
  v_okey  text;
begin
  if not public.billing_server_ok(p_key) then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;
  if p_product is null or p_product not in ('credit_pack_1','credit_pack_2','credit_pack_3') then
    raise exception '크레딧 묶음이 아니에요.' using errcode = '22023';
  end if;
  if p_token is null or length(p_token) not between 20 and 1000 or p_token !~ '^[A-Za-z0-9._:-]+$' then
    raise exception '구매 토큰 모양이 아니에요.' using errcode = '22023';
  end if;
  if p_order_id is not null and p_order_id !~ '^[A-Za-z0-9._:-]{1,200}$' then
    raise exception '주문번호 모양이 아니에요.' using errcode = '22023';
  end if;
  if p_amount is null or p_amount < 0 or p_amount > 10000000 then
    raise exception '결제 금액이 맞지 않아요.' using errcode = '22023';
  end if;
  if p_credits is null or p_credits not between 1 and 1000000 then
    raise exception '크레딧 수가 맞지 않아요.' using errcode = '22023';
  end if;

  select username into v_name from public.profiles where id = v_uid;

  -- 토큰은 처음 확인한 회원의 것
  select * into gp from public.google_play_purchases where purchase_token = p_token for update;
  if found then
    if gp.owner is distinct from v_uid then
      return json_build_object('ok', false, 'reason', 'other_owner');
    end if;
    if gp.product_id <> p_product then
      raise exception '구매 토큰의 상품이 달라요.' using errcode = '22023';
    end if;
  end if;
  insert into public.google_play_purchases as g
    (purchase_token, owner, owner_username, product_id, kind, state, latest_order_id, acknowledged, test, checked_at)
  values
    (p_token, v_uid, v_name, p_product, 'product',
     case when p_paid then 'paid' when p_pending then 'pending' else 'cancelled' end,
     p_order_id, coalesce(p_acknowledged, false), coalesce(p_test, false), now())
  on conflict (purchase_token) do update
    set state = excluded.state, latest_order_id = coalesce(excluded.latest_order_id, g.latest_order_id),
        acknowledged = g.acknowledged or excluded.acknowledged, test = excluded.test,
        checked_at = now(), updated_at = now()
  returning * into gp;
  -- 같은 토큰이 동시에 두 번 왔으면 위에서 먼저 묶은 회원이 주인이다
  if gp.owner is distinct from v_uid then
    raise exception '이 결제는 다른 계정의 것이에요.' using errcode = '22023';
  end if;

  if coalesce(p_paid, false) and not gp.granted then
    insert into public.credit_lots
      (owner, owner_username, purchase_token, product_id, credits, left_credits, price_won, test, expires_at)
    values
      (v_uid, v_name, p_token, p_product, p_credits, p_credits, case when p_test then 0 else p_amount end,
       coalesce(p_test, false), now() + interval '12 months');
    update public.google_play_purchases set granted = true, updated_at = now() where purchase_token = p_token;
    v_given := true;
    if p_order_id is not null then
      v_okey := 'GP-' || left(regexp_replace(p_order_id, '[^A-Za-z0-9_-]', '_', 'g'), 61);
      insert into public.payments
        (order_id, owner, product, order_name, amount, currency, status, method, pg, pg_payment_key, approved_at, raw)
      values
        (v_okey, v_uid, 'credit', case when p_test then '(시험) ' else '' end || '크레딧 ' || p_credits || '개',
         case when p_test then 0 else p_amount end, 'KRW', 'paid', 'google_play', 'google_play', p_order_id,
         now(), jsonb_build_object('product_id', p_product, 'credits', p_credits, 'test', coalesce(p_test, false)))
      on conflict do nothing;
    end if;
  elsif not coalesce(p_paid, false) and not coalesce(p_pending, false) and gp.granted then
    update public.credit_lots set revoked_at = now() where purchase_token = p_token and revoked_at is null;
    v_back := found;
  end if;

  return json_build_object(
    'ok', true,
    'pending', coalesce(p_pending, false) and not coalesce(p_paid, false),
    'paid', coalesce(p_paid, false),
    'granted', v_given,
    'revoked', v_back,
    'credits', case when v_given then p_credits end,
    'credit_left', public.credit_left(v_uid));
end; $$;
revoke all on function public.google_play_apply_credits(text, text, text, boolean, boolean, text, boolean, boolean, integer, integer)
  from public, anon;
grant execute on function public.google_play_apply_credits(text, text, text, boolean, boolean, text, boolean, boolean, integer, integer)
  to authenticated;


-- 부른 회원의 구매 토큰들 — 구독은 최근 10개, 단품은 최근 20개를 따로 고른다(크레딧을 여러 번 사도 구독이 밀려나지 않게).
-- created_at 은 산 지 얼마 안 된 크레딧의 환불을 다시 볼 때 쓴다.
create or replace function public.google_play_my_purchases(p_key text)
returns json
language plpgsql security definer stable
set search_path = public as $$
begin
  if not public.billing_server_ok(p_key) then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  return coalesce((
    select json_agg(json_build_object(
             'token', g.purchase_token, 'product_id', g.product_id, 'kind', g.kind, 'state', g.state,
             'expires_at', g.expires_at, 'auto_renew', g.auto_renew, 'acknowledged', g.acknowledged,
             'granted', g.granted, 'test', g.test, 'checked_at', g.checked_at, 'created_at', g.created_at)
           order by g.rank, g.created_at desc)
      from (
        (select x.*, 1 as rank from public.google_play_purchases x
          where x.owner = auth.uid() and x.replaced_by is null and x.kind = 'subscription'
          order by x.created_at desc limit 10)
        union all
        (select x.*, 2 as rank from public.google_play_purchases x
          where x.owner = auth.uid() and x.replaced_by is null and x.product_id = 'starter_pack'
          order by x.granted desc, x.created_at desc limit 5)
        union all
        (select x.*, 3 as rank from public.google_play_purchases x
          where x.owner = auth.uid() and x.replaced_by is null and x.kind = 'product' and x.product_id <> 'starter_pack'
          order by (x.granted and x.acknowledged), x.created_at desc limit 20)
      ) g),
    '[]'::json);
end; $$;
revoke all on function public.google_play_my_purchases(text) from public, anon;
grant execute on function public.google_play_my_purchases(text) to authenticated;


-- ⑥ 관리실 — 회원의 크레딧(묶음 · 쓴 기록 최근 30줄). 구매 토큰은 담지 않는다.
create or replace function public.master_member_wallet(p_owner uuid)
returns json
language plpgsql security definer stable
set search_path = public as $$
begin
  if not public.is_master_user() then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  return json_build_object(
    'left', public.credit_left(p_owner),
    'lots', coalesce((
      select jsonb_agg(jsonb_build_object('credits', l.credits, 'left', l.left_credits, 'price_won', l.price_won,
                                          'test', l.test, 'bought_at', l.bought_at, 'expires_at', l.expires_at,
                                          'revoked_at', l.revoked_at) order by l.bought_at desc, l.id desc)
        from (select * from public.credit_lots x where x.owner = p_owner order by x.bought_at desc, x.id desc limit 30) l),
      '[]'::jsonb),
    'spends', coalesce((
      select jsonb_agg(jsonb_build_object('use', s.use, 'amount', s.amount, 'at', s.at, 'refunded_at', s.refunded_at)
                       order by s.at desc, s.id desc)
        from (select * from public.credit_spends x where x.owner = p_owner order by x.at desc, x.id desc limit 30) s),
      '[]'::jsonb));
end; $$;
revoke all on function public.master_member_wallet(uuid) from public, anon;
grant execute on function public.master_member_wallet(uuid) to authenticated;


-- 앱(서버)이 새 표·함수를 바로 알아보게 목록을 새로 읽힌다
notify pgrst, 'reload schema';

-- 확인 — 아래 다섯 칸이 모두 true 면 정상
select
  to_regclass('public.credit_lots') is not null                                             as "크레딧_주머니",
  to_regprocedure('public.charge_story_credit(text,integer,integer)') is not null           as "동화에_쓰기",
  to_regprocedure('public.charge_family_portrait_credit(text,integer)') is not null         as "캐릭터에_쓰기",
  to_regprocedure('public.google_play_apply_credits(text,text,text,boolean,boolean,text,boolean,boolean,integer,integer)') is not null as "구매_지급",
  (public.credit_cost('book'), public.credit_cost('character'), public.credit_cost('draw')) = (50, 20, 5) as "쓰는_값_기본";
