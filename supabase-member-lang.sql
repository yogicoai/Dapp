-- [25] 회원 정보에 '언어' 칸 — 관리실 위쪽 [한국 | English] 보기용 (2026-12-21)
-- 통째로 붙여 넣고 Run. 여러 번 돌려도 안전해요. 맨 아래 결과 칸이 모두 true 면 성공.
-- 왜: 관리실에서 한국 고객과 영어 고객을 나눠 보려면, 누가 영어 고객인지 적어 둘 칸이 있어야 한다.
--  · 지금 회원과 앞으로 가입하는 회원은 모두 'ko'(한국)로 적힌다. 영어판 가입이 열리면 그때 'en' 으로 적는 길을 붙인다.
--  · 회원이 스스로 바꿀 수 없다 — 앱 사용자는 회원 줄에서 child 칸만 고칠 수 있다(09-30 보안 고침 그대로).
--  · 토큰·결제·동화는 아무것도 바뀌지 않는다.

alter table public.profiles add column if not exists lang text not null default 'ko';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_lang_check' and conrelid = 'public.profiles'::regclass) then
    alter table public.profiles add constraint profiles_lang_check check (lang in ('ko', 'en'));
  end if;
end $$;

create index if not exists profiles_lang_created_idx on public.profiles (lang, created_at desc);

notify pgrst, 'reload schema';

select
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'profiles' and column_name = 'lang')      as "언어칸_있음",
  not exists (select 1 from public.profiles where lang <> 'ko')                                      as "지금회원_모두한국",
  has_column_privilege('authenticated', 'public.profiles', 'lang', 'SELECT')                         as "관리실이_읽을수있음",
  not has_column_privilege('authenticated', 'public.profiles', 'lang', 'UPDATE')                     as "회원이_못바꿈";
