-- ════════════════════════════════════════════════════════════════════════
--  애플 결제(App Store) — 가족 패스 구독(월간·연간) · 스타트팩 · 크레딧 묶음 (2026-12-14)
-- ════════════════════════════════════════════════════════════════════════
--
--  20·21·22번(구글 결제) 다음에 돌린다. 구글과 같은 서버 열쇠(billing_server_keys · billing_server_ok)를 쓴다.
--
--  흐름(docs/ios-bridge.md 3절):
--   ① 아이폰 앱이 산 거래(애플이 서명한 JWS)를 서버(/api/billing/apple/verify)로 바로 보낸다 — 로그인 없이.
--      서버가 애플 서명을 확인하고 app_store_record 로 **적기만** 한다. 주인 = 거래 안의 appAccountToken(= 회원 id).
--      여기서는 이용권을 주지 않는다.
--   ② 회원의 화면(웹)이 /api/billing/apple/sync 를 **그 회원의 로그인으로** 부르면, 서버가 적힌 거래의 서명을 다시 확인하고
--      app_store_apply_* 가 그 회원(auth.uid())에게만 요금제·이번 달 몫·스타트팩·크레딧·결제 기록을 맞춘다(구글과 같은 셈).
--   그래서 서버 열쇠가 새어도 남의 계정에 이용권을 줄 수 없고, 꾸민 거래는 ② 의 서명 확인에서 걸린다.
--
--  원거래(original_transaction_id) 하나 = 구독 하나(구글의 구매 토큰 자리). 자동 갱신마다 거래가 하나씩 늘어난다.
--  처음 이 원거래를 적은 회원이 주인이다 — 다른 계정에서 '구입 복원'을 해도 주인은 바뀌지 않는다.
--  샌드박스(TestFlight·심사) 거래는 시험 결제로 적는다(0원, '(시험)'). 환불은 애플이 한다 — 환불되면 앱·서버 알림으로
--  거래에 취소 시각이 붙고, 다음 동기화가 패스를 끝내거나 남은 크레딧을 막고 결제 기록을 '환불'로 바꾼다.
--
--  여러 번 돌려도 안전하다.
-- ────────────────────────────────────────────────────────────────────────


-- ① 애플 거래 ─────────────────────────────────────────────────────────────

create table if not exists public.app_store_transactions (
  transaction_id          text primary key check (transaction_id ~ '^[0-9]{1,30}$'),
  original_transaction_id text not null check (original_transaction_id ~ '^[0-9]{1,30}$'),
  owner                   uuid references auth.users(id) on delete set null,   -- 탈퇴해도 기록은 남는다
  owner_username          text,
  product_id              text not null check (product_id in ('family_pass','family_pass_yearly','starter_pack',
                                                              'credit_pack_1','credit_pack_2','credit_pack_3')),
  environment             text not null check (environment in ('Production','Sandbox')),
  purchased_at            timestamptz not null,
  expires_at              timestamptz,                                         -- 구독만
  revoked_at              timestamptz,                                         -- 환불·취소(애플이 알려 준 때)
  jws                     text not null check (length(jws) between 100 and 20000 and jws ~ '^[A-Za-z0-9._-]+$'),
  applied                 boolean not null default false,                      -- 마지막으로 반영한 뒤 바뀐 것이 없다
  granted                 boolean not null default false,                      -- 단품: 지급 끝(거래 하나에 한 번)
  subscription_id         uuid references public.subscriptions(id) on delete set null,
  checked_at              timestamptz,                                         -- 마지막으로 반영한 때
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create index if not exists app_store_transactions_owner_idx on public.app_store_transactions (owner, created_at desc);
create index if not exists app_store_transactions_orig_idx on public.app_store_transactions (original_transaction_id);
alter table public.app_store_transactions enable row level security;
revoke all on public.app_store_transactions from anon, authenticated;
-- 정책 없음 → 표로는 아무도 못 본다. 서버는 아래 함수로만 읽고 쓴다.

-- 이번 달 몫 기록에 애플도 — 원거래마다 달마다 한 줄
alter table public.pass_grants drop constraint if exists pass_grants_source_check;
alter table public.pass_grants add constraint pass_grants_source_check check (source in ('google_play','app_store'));


-- ② 적기 — 서버가 로그인 없이 부른다(앱이 바로 보낸 거래 · 애플 서버 알림) ───────────────────
-- 이용권은 주지 않는다. 열쇠가 맞아야 돈다.
-- 주인: 이 원거래를 처음 적은 회원 → 없으면 p_owner(거래 안의 회원 id = 산 회원) → 그 회원이 없으면(탈퇴 뒤 지워짐)
--       p_hint(앱이 같이 보낸 지금 회원 id — '구입 복원'). 거래 안의 회원이 살아 있으면 p_hint 로는 가져갈 수 없다.
-- other_owner = 주인이 p_hint 와 다르다(다른 회원 계정에서 '구입 복원' — 화면이 알려 준다).
-- (초안의 p_hint 없는 모양이 남아 있으면 지운다 — 이름으로 고르는 PostgREST 가 헷갈리지 않게)
drop function if exists public.app_store_record(text, uuid, text, text, text, text, timestamptz, timestamptz, timestamptz, text);
create or replace function public.app_store_record(
  p_key                     text,
  p_owner                   uuid,
  p_hint                    uuid,
  p_transaction_id          text,
  p_original_transaction_id text,
  p_product                 text,
  p_environment             text,
  p_purchased_at            timestamptz,
  p_expires_at              timestamptz,
  p_revoked_at              timestamptz,
  p_jws                     text
)
returns json
language plpgsql security definer
set search_path = public as $$
declare
  v_link  uuid;
  v_owner uuid;
  v_name  text;
  r       public.app_store_transactions%rowtype;
begin
  if not public.billing_server_ok(p_key) then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  if p_transaction_id is null or p_transaction_id !~ '^[0-9]{1,30}$'
     or p_original_transaction_id is null or p_original_transaction_id !~ '^[0-9]{1,30}$' then
    raise exception '거래 번호 모양이 아니에요.' using errcode = '22023';
  end if;
  if p_product is null or p_product not in ('family_pass','family_pass_yearly','starter_pack',
                                            'credit_pack_1','credit_pack_2','credit_pack_3') then
    raise exception '모르는 상품이에요.' using errcode = '22023';
  end if;
  if p_environment is null or p_environment not in ('Production','Sandbox') then
    raise exception '거래 환경이 맞지 않아요.' using errcode = '22023';
  end if;
  if p_purchased_at is null or p_purchased_at > now() + interval '1 day' then
    raise exception '산 시각이 맞지 않아요.' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at > now() + interval '400 days' then
    raise exception '만료 시각이 너무 멀어요.' using errcode = '22023';
  end if;
  if p_jws is null or length(p_jws) not between 100 and 20000 or p_jws !~ '^[A-Za-z0-9._-]+$' then
    raise exception '거래 서명 모양이 아니에요.' using errcode = '22023';
  end if;

  -- 이 원거래의 주인(처음 적은 회원)
  select t.owner into v_link from public.app_store_transactions t
   where t.original_transaction_id = p_original_transaction_id and t.owner is not null
   order by t.created_at limit 1;
  v_owner := v_link;
  if v_owner is null and p_owner is not null and exists (select 1 from auth.users u where u.id = p_owner) then
    v_owner := p_owner;
  end if;
  if v_owner is null and p_hint is not null and exists (select 1 from auth.users u where u.id = p_hint) then
    v_owner := p_hint;
  end if;
  -- 아무도 아니면(엉뚱한 값) 주인 없이 적어 둔다 — '구입 복원'으로 나중에 잇는다
  if v_owner is not null then
    select username into v_name from public.profiles where id = v_owner;
  end if;

  insert into public.app_store_transactions as t
    (transaction_id, original_transaction_id, owner, owner_username, product_id, environment,
     purchased_at, expires_at, revoked_at, jws)
  values
    (p_transaction_id, p_original_transaction_id, v_owner, v_name, p_product, p_environment,
     p_purchased_at, p_expires_at, p_revoked_at, p_jws)
  on conflict (transaction_id) do update
    set owner          = coalesce(t.owner, excluded.owner),
        owner_username = coalesce(t.owner_username, excluded.owner_username),
        expires_at     = coalesce(excluded.expires_at, t.expires_at),
        revoked_at     = coalesce(excluded.revoked_at, t.revoked_at),
        jws            = excluded.jws,
        -- 취소·만료가 바뀌었으면 다시 반영한다
        applied        = t.applied
                         and coalesce(excluded.revoked_at, t.revoked_at) is not distinct from t.revoked_at
                         and coalesce(excluded.expires_at, t.expires_at) is not distinct from t.expires_at,
        updated_at     = now()
  returning * into r;

  -- 주인 없이 적혀 있던 같은 원거래의 거래들을 잇는다
  if v_owner is not null then
    update public.app_store_transactions set owner = v_owner, owner_username = v_name, updated_at = now()
     where original_transaction_id = p_original_transaction_id and owner is null;
  end if;

  return json_build_object(
    'ok', true,
    'linked', coalesce(r.owner, v_owner) is not null,
    'other_owner', p_hint is not null and coalesce(r.owner, v_owner) is not null and coalesce(r.owner, v_owner) <> p_hint);
end; $$;
revoke all on function public.app_store_record(text, uuid, uuid, text, text, text, text, timestamptz, timestamptz, timestamptz, text)
  from public;
grant execute on function public.app_store_record(text, uuid, uuid, text, text, text, text, timestamptz, timestamptz, timestamptz, text)
  to anon, authenticated;


-- ③ 부른 회원의 거래들 — 서버가 다시 확인하고 반영할 때 읽는다. 구독 최근 24개 + 단품 최근 30개(안 한 것 먼저).
create or replace function public.app_store_my_transactions(p_key text)
returns json
language plpgsql security definer stable
set search_path = public as $$
begin
  if not public.billing_server_ok(p_key) then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  return coalesce((
    select json_agg(json_build_object(
             'transaction_id', t.transaction_id, 'original_transaction_id', t.original_transaction_id,
             'product_id', t.product_id, 'environment', t.environment, 'purchased_at', t.purchased_at,
             'expires_at', t.expires_at, 'revoked_at', t.revoked_at, 'applied', t.applied, 'granted', t.granted,
             'checked_at', t.checked_at, 'created_at', t.created_at, 'jws', t.jws)
           order by t.rank, t.purchased_at desc)
      from (
        (select x.*, 1 as rank from public.app_store_transactions x
          where x.owner = auth.uid() and x.product_id in ('family_pass','family_pass_yearly')
          order by x.purchased_at desc limit 24)
        union all
        (select x.*, 2 as rank from public.app_store_transactions x
          where x.owner = auth.uid() and x.product_id not in ('family_pass','family_pass_yearly')
          order by x.applied, x.purchased_at desc limit 30)
      ) t),
    '[]'::json);
end; $$;
revoke all on function public.app_store_my_transactions(text) from public, anon;
grant execute on function public.app_store_my_transactions(text) to authenticated;


-- ④ 반영 — 서버가 회원의 로그인으로 부른다. 부른 회원(auth.uid())의 거래에만, 그 회원에게만 준다. ─────────────
-- 인자는 늘 전부 보낸다(PostgREST 는 이름으로 함수를 고른다).

-- 구독 한 줄(원거래)을 이 거래 기준으로 맞춘다 — 요금제 · 이번 달 몫 · 결제 기록.
-- p_latest = 이 원거래의 가장 늦게 끝나는 거래인가. 아니면(지난 갱신) 결제 기록만 적는다.
create or replace function public.app_store_apply_subscription(
  p_key                     text,
  p_original_transaction_id text,
  p_transaction_id          text,
  p_product                 text,
  p_latest                  boolean,
  p_entitled                boolean,
  p_expires_at              timestamptz,
  p_revoked                 boolean,
  p_test                    boolean,
  p_amount                  integer,
  p_slice_ref               text,
  p_slice_start             timestamptz,
  p_slice_end               timestamptz,
  p_books                   integer,
  p_draws                   integer,
  p_draws_first             integer
)
returns json
language plpgsql security definer
set search_path = public as $$
declare
  v_uid      uuid := auth.uid();
  v_plan     text := case p_product when 'family_pass' then 'monthly' when 'family_pass_yearly' then 'yearly' end;
  v_label    text;
  v_name     text;
  t          public.app_store_transactions%rowtype;
  cur        public.member_plans%rowtype;
  had        boolean;
  v_live     boolean;
  v_other    boolean;
  v_starter  boolean;
  v_change   boolean := false;
  v_new_plan text;
  v_new_ends timestamptz;
  v_note     text;
  v_grant_id bigint;
  v_draws    integer;
  v_sub      uuid;
  v_status   text;
  v_okey     text;
  v_target   timestamptz;
  v_longer   boolean;
  v_ref      text := 'apple:' || p_original_transaction_id;
begin
  if not public.billing_server_ok(p_key) then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;
  if v_plan is null then
    raise exception '모르는 구독 상품이에요.' using errcode = '22023';
  end if;
  if p_transaction_id is null or p_transaction_id !~ '^[0-9]{1,30}$'
     or p_original_transaction_id is null or p_original_transaction_id !~ '^[0-9]{1,30}$' then
    raise exception '거래 번호 모양이 아니에요.' using errcode = '22023';
  end if;
  if p_latest is null or p_entitled is null or p_revoked is null then
    raise exception '거래 상태가 비었어요.' using errcode = '22023';
  end if;
  if p_entitled and (p_revoked or p_expires_at is null or p_expires_at <= now()) then
    raise exception '만료 시각이 맞지 않아요.' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at > now() + interval '400 days' then
    raise exception '만료 시각이 너무 멀어요.' using errcode = '22023';
  end if;
  if p_amount is not null and (p_amount < 0 or p_amount > 1000000) then
    raise exception '결제 금액이 맞지 않아요.' using errcode = '22023';
  end if;
  if p_slice_ref is not null and (
       length(p_slice_ref) > 300 or p_slice_start is null or p_slice_end is null
    or p_slice_end <= p_slice_start or p_slice_end - p_slice_start > interval '32 days'
    or p_slice_end > coalesce(p_expires_at, now()) + interval '1 minute'
    or p_books is null or p_books not between 0 and 20
    or p_draws is null or p_draws not between 0 and 20
    or p_draws_first is null or p_draws_first not between 0 and 20) then
    raise exception '이번 달 몫 값이 맞지 않아요.' using errcode = '22023';
  end if;

  -- (1) 적힌 거래이고 이 회원의 것인가
  select * into t from public.app_store_transactions where transaction_id = p_transaction_id for update;
  if not found or t.original_transaction_id <> p_original_transaction_id then
    return json_build_object('ok', false, 'reason', 'not_found');
  end if;
  if t.owner is distinct from v_uid then
    return json_build_object('ok', false, 'reason', 'other_owner');
  end if;
  if t.product_id <> p_product then
    raise exception '거래의 상품이 달라요.' using errcode = '22023';
  end if;

  select username into v_name from public.profiles where id = v_uid;
  v_label := case v_plan when 'monthly' then '가족 패스 (월간)' else '가족 패스 (연간)' end;
  select s.subscription_id into v_sub from public.app_store_transactions s
   where s.original_transaction_id = p_original_transaction_id and s.subscription_id is not null
   limit 1;

  if p_latest then
    -- 이 회원의 다른 애플 구독이 아직 살아 있나(끝날 때 요금제·몫을 건드리지 않으려고)
    select exists (
      select 1 from public.app_store_transactions o
       where o.owner = v_uid and o.original_transaction_id <> p_original_transaction_id
         and o.product_id in ('family_pass','family_pass_yearly') and o.revoked_at is null and o.expires_at > now())
      into v_other;
    select exists (select 1 from public.app_store_transactions s
                    where s.owner = v_uid and s.product_id = 'starter_pack' and s.granted and s.revoked_at is null)
        or exists (select 1 from public.google_play_purchases s
                    where s.owner = v_uid and s.product_id = 'starter_pack' and s.granted)
      into v_starter;

    -- (2) 요금제(member_plans). 결제된 기간이면 애플 만료보다 3일 여유를 둔다 — 다음 갱신 거래가 우리 서버에 닿기 전
    --     (앱을 열기 전)에 책장·만들기가 잠기지 않게. 자동 갱신을 껐는지는 거래만으로 알 수 없어 늘 둔다.
    v_target := case when p_entitled then p_expires_at + interval '3 days' else p_expires_at end;
    -- 이 회원의 더 오래 가는 다른 애플 구독이 살아 있나(그쪽이 요금제를 맡는다)
    select exists (
      select 1 from public.app_store_transactions o
       where o.owner = v_uid and o.original_transaction_id <> p_original_transaction_id
         and o.product_id in ('family_pass','family_pass_yearly') and o.revoked_at is null
         and o.expires_at > coalesce(p_expires_at, now()))
      into v_longer;
    select * into cur from public.member_plans where owner = v_uid for update;
    had := found;
    v_live := had and (cur.ends_at is null or cur.ends_at > now());
    if p_entitled then
      if v_live and cur.plan in ('monthly','yearly') and coalesce(cur.set_by_username, '') <> '애플 결제'
         and (cur.ends_at is null or cur.ends_at > v_target) then
        null;  -- 관리자가 준(또는 구글로 산) 더 오래 가는 패스는 그대로 둔다
      elsif v_longer then
        null;  -- 더 오래 가는 다른 애플 구독이 요금제를 맡는다
      elsif not had or cur.plan <> v_plan or cur.ends_at is distinct from v_target then
        v_change := true;
        v_new_plan := v_plan;
        v_new_ends := v_target;
        v_note := '애플 결제 — ' || v_label ||
                  case when not (v_live and cur.plan = v_plan) then ' 시작' else ' 다음 기간' end;
      end if;
    elsif not v_other and had and cur.set_by is null and cur.set_by_username = '애플 결제' and cur.plan = v_plan then
      -- 이 구독으로 준 요금제 — 끝낸다(만료·환불). 스타트팩을 산 적이 있으면 스타트팩으로 돌아간다.
      if v_starter then
        v_change := true;
        v_new_plan := 'starter';
        v_new_ends := null;
        v_note := '애플 결제 — ' || v_label || case when p_revoked then ' 환불' else ' 끝' end || ' · 스타트팩으로';
      elsif v_live then
        v_change := true;
        v_new_plan := v_plan;
        v_new_ends := least(coalesce(p_expires_at, now()), now());
        v_note := '애플 결제 — ' || v_label || case when p_revoked then ' 환불' else ' 끝' end;
      end if;
    end if;
    if v_change then
      insert into public.member_plans (owner, plan, ends_at, note, set_by, set_by_username)
      values (v_uid, v_new_plan, v_new_ends, v_note, null, '애플 결제')
      on conflict (owner) do update
        set plan = excluded.plan, ends_at = excluded.ends_at, note = excluded.note,
            set_by = null, set_by_username = excluded.set_by_username, updated_at = now();
      insert into public.member_plan_changes
        (owner, owner_username, old_plan, new_plan, old_ends_at, new_ends_at, note, changed_by, changed_by_username)
      values
        (v_uid, v_name, case when had then cur.plan end, v_new_plan, case when had then cur.ends_at end, v_new_ends,
         v_note, null, '애플 결제');
    end if;

    -- (3) 이번 달 몫 — 결제된 기간에만, 달마다 한 번. 더하지 않고 새로 채운다(넘어가지 않는다).
    if p_entitled and p_slice_ref is not null then
      v_draws := case when exists (select 1 from public.pass_grants where owner = v_uid) then p_draws else p_draws_first end;
      insert into public.pass_grants
        (owner, owner_username, source, source_ref, purchase_token, plan, books, draws, period_start, period_end)
      values
        (v_uid, v_name, 'app_store', p_slice_ref, v_ref, v_plan, p_books, v_draws, p_slice_start, p_slice_end)
      on conflict (source, source_ref) do nothing
      returning id into v_grant_id;
      if v_grant_id is not null then
        insert into public.book_credits (owner, free_left, pass_left, pass_until) values (v_uid, 0, p_books, p_slice_end)
          on conflict (owner) do update set pass_left = excluded.pass_left, pass_until = excluded.pass_until, updated_at = now();
        insert into public.family_draw_credits (owner, free_left, pass_left, pass_until) values (v_uid, 0, v_draws, p_slice_end)
          on conflict (owner) do update set pass_left = excluded.pass_left, pass_until = excluded.pass_until, updated_at = now();
      end if;
    elsif not p_entitled and not v_other
          and exists (select 1 from public.pass_grants x where x.owner = v_uid and x.purchase_token = v_ref and x.period_end > now()) then
      -- 이 구독이 준 몫이 아직 살아 있는데 구독이 끝났다(환불) — 지금 끝낸다
      update public.book_credits set pass_until = now(), updated_at = now() where owner = v_uid and pass_until > now();
      update public.family_draw_credits set pass_until = now(), updated_at = now() where owner = v_uid and pass_until > now();
    end if;

    -- (4) 구독 한 줄 — 관리실 '결제' 화면(원거래마다 한 줄)
    v_status := case when p_entitled then 'active' when p_revoked then 'cancelled' else 'expired' end;
    begin
      if v_sub is not null then
        update public.subscriptions
           set plan = v_plan, status = v_status,
               current_period_start = case when p_expires_at is not null
                 then p_expires_at - case v_plan when 'yearly' then interval '1 year' else interval '1 month' end end,
               current_period_end = p_expires_at,
               next_billing_at = case when v_status = 'active' then p_expires_at end,
               cancelled_at = case when p_revoked then coalesce(cancelled_at, now()) else cancelled_at end
         where id = v_sub;
      else
        insert into public.subscriptions
          (owner, plan, status, current_period_start, current_period_end, next_billing_at, cancel_at_period_end, cancelled_at)
        values
          (v_uid, v_plan, v_status,
           case when p_expires_at is not null
             then p_expires_at - case v_plan when 'yearly' then interval '1 year' else interval '1 month' end end,
           p_expires_at,
           case when v_status = 'active' then p_expires_at end,
           false,
           case when p_revoked then now() end)
        returning id into v_sub;
        update public.app_store_transactions set subscription_id = v_sub
         where original_transaction_id = p_original_transaction_id;
      end if;
    exception when unique_violation then
      null;  -- 이 회원에게 살아 있는 구독 줄이 이미 있다(한 사람에 하나) — 구독 줄만 건너뛴다
    end;
  end if;

  -- (5) 결제 기록 — 거래(갱신)마다 한 줄. 환불되면 '환불'로 바꾼다.
  v_okey := 'AS-' || p_transaction_id;
  if not p_revoked then
    insert into public.payments
      (order_id, owner, product, order_name, amount, currency, status, method, pg, pg_payment_key,
       subscription_id, approved_at, raw)
    values
      (v_okey, v_uid, v_plan, case when p_test then '(시험) ' else '' end || v_label,
       case when p_test then 0 else coalesce(p_amount, 0) end, 'KRW', 'paid', 'app_store', 'app_store', p_transaction_id,
       v_sub, now(), jsonb_build_object('product_id', p_product, 'test', coalesce(p_test, false),
                                        'original_transaction_id', p_original_transaction_id))
    on conflict do nothing;
  else
    update public.payments set status = 'refunded', refunded_amount = amount, cancelled_at = coalesce(cancelled_at, now()),
                               updated_at = now()
     where order_id = v_okey and status = 'paid';
  end if;

  update public.app_store_transactions set applied = true, checked_at = now(), updated_at = now()
   where transaction_id = p_transaction_id;

  return json_build_object(
    'ok', true,
    'plan', (select m.plan from public.member_plans m where m.owner = v_uid),
    'ends_at', (select m.ends_at from public.member_plans m where m.owner = v_uid),
    'granted', v_grant_id is not null,
    'books', case when v_grant_id is not null then p_books end,
    'draws', case when v_grant_id is not null then v_draws end);
end; $$;
revoke all on function public.app_store_apply_subscription(text, text, text, text, boolean, boolean, timestamptz, boolean,
  boolean, integer, text, timestamptz, timestamptz, integer, integer, integer) from public, anon;
grant execute on function public.app_store_apply_subscription(text, text, text, text, boolean, boolean, timestamptz, boolean,
  boolean, integer, text, timestamptz, timestamptz, integer, integer, integer) to authenticated;


-- 스타트팩 — 동화 크레딧 p_books 권 · 캐릭터 생성 크레딧 p_draws 번 + 요금제 '스타트팩'(살아 있는 패스가 없을 때). 거래 하나에 한 번.
create or replace function public.app_store_apply_product(
  p_key            text,
  p_transaction_id text,
  p_product        text,
  p_revoked        boolean,
  p_test           boolean,
  p_amount         integer,
  p_books          integer,
  p_draws          integer
)
returns json
language plpgsql security definer
set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_name   text;
  t        public.app_store_transactions%rowtype;
  cur      public.member_plans%rowtype;
  had      boolean;
  v_live   boolean;
  v_given  boolean := false;
  v_okey   text := 'AS-' || p_transaction_id;
  v_note   text := '스타트팩 — 애플 결제';
begin
  if not public.billing_server_ok(p_key) then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;
  if p_product is distinct from 'starter_pack' then
    raise exception '스타트팩이 아니에요.' using errcode = '22023';
  end if;
  if p_transaction_id is null or p_transaction_id !~ '^[0-9]{1,30}$' or p_revoked is null then
    raise exception '거래 번호 모양이 아니에요.' using errcode = '22023';
  end if;
  if p_amount is not null and (p_amount < 0 or p_amount > 1000000) then
    raise exception '결제 금액이 맞지 않아요.' using errcode = '22023';
  end if;
  if p_books is null or p_books not between 0 and 10 or p_draws is null or p_draws not between 0 and 10 then
    raise exception '스타트팩 구성 값이 맞지 않아요.' using errcode = '22023';
  end if;

  select * into t from public.app_store_transactions where transaction_id = p_transaction_id for update;
  if not found then
    return json_build_object('ok', false, 'reason', 'not_found');
  end if;
  if t.owner is distinct from v_uid then
    return json_build_object('ok', false, 'reason', 'other_owner');
  end if;
  if t.product_id <> p_product then
    raise exception '거래의 상품이 달라요.' using errcode = '22023';
  end if;
  select username into v_name from public.profiles where id = v_uid;

  if not p_revoked and not t.granted then
    if p_books > 0 then
      insert into public.book_credits (owner, free_left) values (v_uid, p_books)
        on conflict (owner) do update set free_left = least(public.book_credits.free_left + p_books, 1000), updated_at = now();
      insert into public.book_credit_grants (owner, owner_username, amount, note, granted_by, granted_by_username)
      values (v_uid, v_name, p_books, v_note, null, '애플 결제');
    end if;
    if p_draws > 0 then
      insert into public.family_draw_credits (owner, free_left) values (v_uid, p_draws)
        on conflict (owner) do update set free_left = least(public.family_draw_credits.free_left + p_draws, 1000), updated_at = now();
      insert into public.family_draw_grants (owner, owner_username, amount, note, granted_by, granted_by_username)
      values (v_uid, v_name, p_draws, v_note, null, '애플 결제');
    end if;

    -- 요금제 — 살아 있는 가족 패스가 있으면 그대로(패스가 끝나면 스타트팩으로 돌아간다)
    select * into cur from public.member_plans where owner = v_uid for update;
    had := found;
    v_live := had and (cur.ends_at is null or cur.ends_at > now());
    if not (v_live and cur.plan in ('starter','monthly','yearly')) then
      insert into public.member_plans (owner, plan, ends_at, note, set_by, set_by_username)
      values (v_uid, 'starter', null, v_note, null, '애플 결제')
      on conflict (owner) do update
        set plan = excluded.plan, ends_at = excluded.ends_at, note = excluded.note,
            set_by = null, set_by_username = excluded.set_by_username, updated_at = now();
      insert into public.member_plan_changes
        (owner, owner_username, old_plan, new_plan, old_ends_at, new_ends_at, note, changed_by, changed_by_username)
      values
        (v_uid, v_name, case when had then cur.plan end, 'starter', case when had then cur.ends_at end, null,
         v_note, null, '애플 결제');
    end if;

    insert into public.payments
      (order_id, owner, product, order_name, amount, currency, status, method, pg, pg_payment_key, approved_at, raw)
    values
      (v_okey, v_uid, 'starter', case when p_test then '(시험) 스타트팩' else '스타트팩' end,
       case when p_test then 0 else coalesce(p_amount, 0) end, 'KRW', 'paid', 'app_store', 'app_store', p_transaction_id,
       now(), jsonb_build_object('product_id', p_product, 'test', coalesce(p_test, false)))
    on conflict do nothing;
    v_given := true;
  elsif p_revoked then
    -- 환불 — 결제 기록만 '환불'로(이미 준 크레딧은 구글과 같이 그대로 둔다)
    update public.payments set status = 'refunded', refunded_amount = amount, cancelled_at = coalesce(cancelled_at, now()),
                               updated_at = now()
     where order_id = v_okey and status = 'paid';
  end if;

  update public.app_store_transactions
     set granted = granted or v_given, applied = true, checked_at = now(), updated_at = now()
   where transaction_id = p_transaction_id;

  return json_build_object(
    'ok', true,
    'granted', v_given,
    'plan', (select m.plan from public.member_plans m where m.owner = v_uid),
    'ends_at', (select m.ends_at from public.member_plans m where m.owner = v_uid));
end; $$;
revoke all on function public.app_store_apply_product(text, text, text, boolean, boolean, integer, integer, integer) from public, anon;
grant execute on function public.app_store_apply_product(text, text, text, boolean, boolean, integer, integer, integer) to authenticated;


-- 크레딧 묶음 — 산 날부터 1년(credit_lots, 22번과 같은 주머니). 거래 하나에 한 번. 환불되면 그 묶음의 남은 크레딧을 막는다.
create or replace function public.app_store_apply_credits(
  p_key            text,
  p_transaction_id text,
  p_product        text,
  p_revoked        boolean,
  p_test           boolean,
  p_amount         integer,
  p_credits        integer
)
returns json
language plpgsql security definer
set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_name  text;
  t       public.app_store_transactions%rowtype;
  v_given boolean := false;
  v_back  boolean := false;
  v_okey  text := 'AS-' || p_transaction_id;
  v_lot   text := 'apple:' || p_transaction_id;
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
  if p_transaction_id is null or p_transaction_id !~ '^[0-9]{1,30}$' or p_revoked is null then
    raise exception '거래 번호 모양이 아니에요.' using errcode = '22023';
  end if;
  if p_amount is null or p_amount < 0 or p_amount > 10000000 then
    raise exception '결제 금액이 맞지 않아요.' using errcode = '22023';
  end if;
  if p_credits is null or p_credits not between 1 and 1000000 then
    raise exception '크레딧 수가 맞지 않아요.' using errcode = '22023';
  end if;

  select * into t from public.app_store_transactions where transaction_id = p_transaction_id for update;
  if not found then
    return json_build_object('ok', false, 'reason', 'not_found');
  end if;
  if t.owner is distinct from v_uid then
    return json_build_object('ok', false, 'reason', 'other_owner');
  end if;
  if t.product_id <> p_product then
    raise exception '거래의 상품이 달라요.' using errcode = '22023';
  end if;
  select username into v_name from public.profiles where id = v_uid;

  if not p_revoked and not t.granted then
    insert into public.credit_lots
      (owner, owner_username, purchase_token, product_id, credits, left_credits, price_won, test, expires_at)
    values
      (v_uid, v_name, v_lot, p_product, p_credits, p_credits, case when p_test then 0 else p_amount end,
       coalesce(p_test, false), now() + interval '12 months')
    on conflict (purchase_token) do nothing;
    insert into public.payments
      (order_id, owner, product, order_name, amount, currency, status, method, pg, pg_payment_key, approved_at, raw)
    values
      (v_okey, v_uid, 'credit', case when p_test then '(시험) ' else '' end || '크레딧 ' || p_credits || '개',
       case when p_test then 0 else p_amount end, 'KRW', 'paid', 'app_store', 'app_store', p_transaction_id,
       now(), jsonb_build_object('product_id', p_product, 'credits', p_credits, 'test', coalesce(p_test, false)))
    on conflict do nothing;
    v_given := true;
  elsif p_revoked and t.granted then
    update public.credit_lots set revoked_at = now() where purchase_token = v_lot and revoked_at is null;
    v_back := found;
    update public.payments set status = 'refunded', refunded_amount = amount, cancelled_at = coalesce(cancelled_at, now()),
                               updated_at = now()
     where order_id = v_okey and status = 'paid';
  end if;

  update public.app_store_transactions
     set granted = granted or v_given, applied = true, checked_at = now(), updated_at = now()
   where transaction_id = p_transaction_id;

  return json_build_object(
    'ok', true,
    'granted', v_given,
    'revoked', v_back,
    'credits', case when v_given then p_credits end,
    'credit_left', public.credit_left(v_uid));
end; $$;
revoke all on function public.app_store_apply_credits(text, text, text, boolean, boolean, integer, integer) from public, anon;
grant execute on function public.app_store_apply_credits(text, text, text, boolean, boolean, integer, integer) to authenticated;


-- 앱(서버)이 새 표·함수를 바로 알아보게 목록을 새로 읽힌다
notify pgrst, 'reload schema';

-- 확인 — 아래 다섯 칸이 모두 true 면 정상
select
  to_regclass('public.app_store_transactions') is not null                                                   as "애플_거래표",
  to_regprocedure('public.app_store_record(text,uuid,uuid,text,text,text,text,timestamptz,timestamptz,timestamptz,text)') is not null as "적기",
  to_regprocedure('public.app_store_apply_subscription(text,text,text,text,boolean,boolean,timestamptz,boolean,boolean,integer,text,timestamptz,timestamptz,integer,integer,integer)') is not null as "구독_반영",
  to_regprocedure('public.app_store_apply_product(text,text,text,boolean,boolean,integer,integer,integer)') is not null as "스타트팩_반영",
  to_regprocedure('public.app_store_apply_credits(text,text,text,boolean,boolean,integer,integer)') is not null as "크레딧_반영";
