"use client";

/**
 * 우리 가족 모아 보기 (시안 Album.dc.html) — 가족이 한 명이라도 그려진 뒤의 첫 화면.
 *
 * 위 액자는 홈과 같은 단체 사진 — '홈 가족 사진에 보이기'를 켠 고정된 사람만(homeMembers).
 * 명패는 '우리 아이예요'를 켠 형제까지(하온·하린이네 가족). 아래 2열 카드(가족 순서 ROLE_ORDER):
 *  - 고정됨: 그림 + 이름 (홈 사진에서 끈 사람은 '홈 사진엔 안 보여요')
 *  - 모습이 바뀌었어요: 그린 뒤로 '늘 그대로'(머리·얼굴·체형·키·안경 …)가 바뀐 고정된 사람 — 설정에서
 *    바꿔도 여기서 알아본다(showsLooksChanged — 설정과 같은 규칙). 주황 점 + 배지 + '다시 그릴지 골라 주세요'.
 *    누르면 LooksChangedSheet('지금 다시 그리기 · 값' / '나중에') — '나중에'를 눌러도 표시가 남는다.
 *  - 확인 전(draft): '확인해 주세요'
 *  - 특징만 저장됨(looksOnly — '그림 없이 특징만 저장할게요'): 점선 사람 + '특징만 저장됨'
 *    + '동화마다 이 특징으로 그려요'(아무것도 안 골랐으면 '알아서 그려요') + '얼굴 고정하기 · 쿠키 2개'
 *  - 고정 안 됨: 점선 사람 + '동화마다 새로 그려요' + '얼굴 고정하기 · 쿠키 2개'
 *  - 마지막: '가족 더하기'(넣기만 하면 0개)
 * 가족 아래 '단짝 친구' 칸이 따로 있다 — 가족이 아니라 'N명' 숫자에 안 든다.
 * 그 아래 '반려견' 칸(사장님 2026-11-06, 두 마리까지) — 1차는 이름·특징만이라 강아지 스티커 카드다. 누르면 반려견 시트.
 * 그 밖의 카드를 누르면 MemberSheet(다시 그리기·생김새 고치기·홈 사진 켜기·빼기)가 뜬다.
 * 뺀 사람(inactive)은 지우지 않고 칸 끝에 회색 카드로 남긴다(2026-10-26 사장님 "회색처럼만") — 숫자·값 표시에서 빠지고, 누르면 다시 넣기.
 *
 * 액자 아래 '사진 꾸미기'는 가족 사진관 시트(StudioSheet — 배경 고르기·스티커, 사장님 2026-09-30)를 연다.
 *
 * 2차로 미룬 것: 시안 머리줄 오른쪽의 '가족 사진 보내기'(공유) 버튼. 단체 사진을 한 장으로 만들려면
 * 가족 그림(cafe24)을 캔버스에 그려야 하는데 cafe24 가 CORS 머리글을 주지 않아 캔버스가 막힌다
 * (2026-09-28 확인) — 서버에서 합성하는 경로가 생기면 넣는다. 그 자리에는 쿠키 잔액 알약을 둔다.
 */

import {
  BEST_FRIEND_LABEL,
  byRoleOrder,
  canAddRole,
  familyMembersOnly,
  familyTitle,
  fixedMembers,
  homeMembers,
  isActive,
  isKidRole,
  nextDrawCost,
  ourChildrenNames,
  PET_LABEL,
  PET_LIMIT,
  petSummary,
  priceMembers,
  showsLooksChanged,
  showsOnHome,
  type FamilyMember,
  type DrawCredits,
} from "@/lib/family";
import type { FamilyStudio } from "@/lib/family-studio";
import { BalanceFace } from "@/components/billing/MyBalance";
import { balanceView } from "@/lib/credit-wallet";
import type { ChildPrefs, Gender } from "@/lib/prefs";
import { ageText, displayName, familyExampleSrc, hasPickedLooks, ROLE_STICKER, stemOf, type Colors } from "./family-ui";
import { FamilyGroupPhoto } from "./FamilyGroupPhoto";
import { PortraitImg } from "./Figures";
import { BackIcon, CookieIcon, LockIcon, NextIcon, PlusIcon, Silhouette } from "./icons";
import { BigButton, BottomBar } from "./ui";

export function AlbumView({
  colors,
  background,
  child,
  family,
  tokens,
  master,
  freeDraws = 0,
  wallet,
  onHome,
  onCard,
  onChanged,
  onAdd,
  onAddFriend,
  onPet,
  onCreate,
  studio,
  onStudio,
}: {
  colors: Colors;
  background: string;
  child: ChildPrefs;
  family: FamilyMember[];
  /** 가족 사진관 — 고른 배경·붙인 스티커(홈 액자와 같은 값) */
  studio?: FamilyStudio;
  /** '사진 꾸미기' — 가족 사진관 시트를 연다(사진이 있을 때만 버튼이 보인다) */
  onStudio?: () => void;
  tokens: number;
  master: boolean;
  /** 관리실이 더해 준 무료 생성 남은 횟수 — 쿠키가 드는 그리기에 먼저 쓴다(lib/family drawPrices) */
  freeDraws?: number;
  /** 산 크레딧(lib/credit-wallet) — 무료 생성 다음에 쓴다. 관리자·크레딧 없음이면 안 준다 */
  wallet?: DrawCredits;
  onHome: () => void;
  onCard: (id: string) => void;
  /** '모습이 바뀌었어요' 카드 — 다시 그릴지 묻는 시트를 연다 */
  onChanged: (id: string) => void;
  onAdd: () => void;
  /** 단짝 친구 넣기 */
  onAddFriend: () => void;
  /** 반려견 시트 — id 가 있으면 그 반려견(고치기·빼기·다시 넣기), 없으면 새로 넣기 */
  onPet: (id?: string) => void;
  onCreate: () => void;
}) {
  // 얼굴을 고정한 가족(단짝 친구 뺌) — '홈 사진에 보일 사람이 없어요'는 가족을 고정하고 모두 껐을 때만.
  // 단짝 친구는 처음 값이 '홈 사진 끔'이라, 친구만 고정한 때를 '모두 껐다'로 보면 안 된다(홈 FamilyFrame 과 같은 규칙).
  const fixedKin = familyMembersOnly(fixedMembers(family));
  const onHomeNow = homeMembers(family);
  // 칸마다 지금 식구 먼저, 뺀 사람(회색)은 끝에
  const activeFirst = (list: FamilyMember[]) => [...list.filter(isActive), ...list.filter((m) => !isActive(m))];
  const kin = activeFirst(byRoleOrder(familyMembersOnly(family)));
  const kinActive = kin.filter(isActive);
  const friends = activeFirst(family.filter((m) => m.role === "friend"));
  const friendsActive = friends.filter(isActive);
  const pets = activeFirst(family.filter((m) => m.role === "pet"));
  const petOpen = canAddRole(family, "pet");
  // 단짝 친구 칸 머리 — 홈 보이기를 켰으면 '가족 사진엔 안 나와요'가 사실과 반대가 된다.
  const friendOnHome = friendsActive.some((f) => showsOnHome(f));
  const friendNote = friendOnHome
    ? friendsActive.some((f) => f.portrait && showsOnHome(f))
      ? "홈 사진에도 나와요"
      : "얼굴을 고정하면 홈 사진에도 나와요"
    : "가족 사진엔 안 나와요";
  const title = familyTitle(ourChildrenNames(child.name, family));
  const isChanged = (m: FamilyMember) => isActive(m) && showsLooksChanged(m, child);
  const changedList = byRoleOrder(family.filter(isChanged));
  // '얼굴 고정하기' 카드의 무료 표시 — 보이는 순서(가족 → 단짝 친구)대로 앞사람부터. 한 명만 눌러도 카드보다 비싸지 않다.
  const fixPrices = new Map(
    priceMembers(
      [...kinActive, ...friendsActive].filter((m) => !m.portrait && !m.draft),
      master ? 0 : freeDraws,
      wallet,
    ).map((r) => [r.m.id, r] as const),
  );

  const card = (m: FamilyMember) => {
    if (!isActive(m)) return <RestingCard key={m.id} member={m} onClick={() => onCard(m.id)} />;
    const changed = isChanged(m);
    return (
      <MemberCard
        key={m.id}
        member={m}
        colors={colors}
        changed={changed}
        looksPicked={hasPickedLooks(m, child)}
        free={fixPrices.get(m.id)?.free ?? false}
        credits={fixPrices.get(m.id)?.credits ?? 0}
        onClick={() => (changed ? onChanged(m.id) : onCard(m.id))}
      />
    );
  };

  return (
    <>
      <div className="flex flex-col rounded-[28px] bg-white/[.93] px-4 pb-5 pt-3.5 shadow-xl backdrop-blur">
        <div className="flex min-h-11 items-center justify-between gap-2">
          <button
            type="button"
            onClick={onHome}
            className="flex h-11 items-center gap-0.5 rounded-full bg-neutral-100 pl-2 pr-3.5 text-sm font-extrabold text-neutral-700 transition hover:bg-neutral-200"
          >
            <BackIcon size={18} />홈
          </button>
          <span className="min-w-0 truncate text-lg font-extrabold text-neutral-800">{title}</span>
          {/* 역할 없는 span 의 aria-label 은 화면 읽기가 무시한다 — 뜻은 보이지 않는 글자로 붙인다. */}
          <span className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-neutral-100 px-3 text-sm font-extrabold text-neutral-700">
            {master ? (
              <>
                <CookieIcon size={18} />
                관리자<span className="sr-only">는 쿠키가 들지 않아요</span>
              </>
            ) : (
              <>
                {/* 홈 왼쪽 위와 같은 잔액 — 산 크레딧(동전), 남은 토큰은 쿠키. 제목 자리가 좁아 글자는 뺀다. */}
                <span className="sr-only">{balanceView(wallet?.left ?? 0, tokens).label}</span>
                <BalanceFace creditsLeft={wallet?.left ?? 0} tokens={tokens} word={false} />
              </>
            )}
          </span>
        </div>

        {/* 단체 사진 액자 */}
        <div
          className="relative mt-3 rounded-3xl bg-white p-[5px]"
          style={{ boxShadow: `0 0 0 2px ${colors.accent}, 0 10px 20px -8px rgba(60,40,25,.3)` }}
        >
          <FamilyGroupPhoto
            members={onHomeNow}
            childAge={child.age}
            parents={child.parents}
            height={186}
            background={background}
            className="rounded-[20px]"
            empty={fixedKin.length > 0 ? <HiddenFrame /> : <EmptyFrame childGender={child.gender} />}
            studio={studio}
          />
        </div>
        {/* 사진 아래 한 줄 + '사진 꾸미기'(가족 사진관 — 사진 위가 아니라 아래라 모서리 스티커와 겹치지 않는다) */}
        <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1.5">
          <p className="text-center text-xs font-semibold text-neutral-500">
            {onHomeNow.length > 0
              ? "홈 첫 화면에도 이 사진이 보여요"
              : fixedKin.length > 0
                ? "홈에는 명패 한 줄만 보여요"
                : "나라를 바꾸면 가족도 그 나라로 놀러 가요"}
          </p>
          {onStudio && onHomeNow.length > 0 && (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={onStudio}
              className="relative flex h-9 shrink-0 items-center gap-1 rounded-full pl-2 pr-3 text-xs font-extrabold transition hover:brightness-105 before:absolute before:inset-x-0 before:-inset-y-1"
              style={{ background: colors.accentSoft, color: colors.accentDark, boxShadow: `0 0 0 1px ${colors.accent}55` }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/func-edit.webp" alt="" aria-hidden className="h-[18px] w-[18px] object-contain" />
              사진 꾸미기
            </button>
          )}
        </div>

        {/* 모습이 바뀐 고정된 사람 — 설정에서 바꿔도 여기서 알린다. 카드가 아래로 밀려 있어도 보이게 한 줄 더. */}
        {changedList.length > 0 && (
          <button
            type="button"
            onClick={() => onChanged(changedList[0].id)}
            className="mt-3 flex min-h-12 w-full items-center gap-2.5 rounded-2xl px-3.5 text-left"
            style={{ background: colors.accentSoft, boxShadow: `inset 0 0 0 1px ${colors.accent}55` }}
          >
            <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full bg-orange-500" />
            <span className="min-w-0 flex-1 break-keep text-[13px] font-extrabold" style={{ color: colors.accentDark }}>
              {changedList.length === 1
                ? `${stemOf(changedList[0])} 모습이 바뀌었어요 · 다시 그릴지 골라 주세요`
                : `모습이 바뀐 사람이 ${changedList.length}명 있어요 · 다시 그릴지 골라 주세요`}
            </span>
            <span style={{ color: colors.accentDark }}>
              <NextIcon size={16} />
            </span>
          </button>
        )}

        {master && (
          <p className="mt-3 rounded-2xl bg-neutral-100 px-3.5 py-2 text-center text-xs font-extrabold text-neutral-600">
            관리자는 쿠키가 들지 않아요
          </p>
        )}
        {/* 관리실이 더해 준 무료 생성 — 쿠키가 드는 그리기에 먼저 쓴다 */}
        {!master && freeDraws > 0 && (
          <p
            className="mt-3 break-keep rounded-2xl px-3.5 py-2 text-center text-xs font-extrabold"
            style={{ background: colors.accentSoft, color: colors.accentDark }}
          >
            캐릭터 무료 생성 {freeDraws}번이 있어요 · 쿠키 대신 먼저 써요
          </p>
        )}
        {!master && wallet && wallet.left > 0 && (
          <p
            className="mt-2 break-keep rounded-2xl px-3.5 py-2 text-center text-xs font-extrabold"
            style={{ background: colors.accentSoft, color: colors.accentDark }}
          >
            내 크레딧 {wallet.left}개
          </p>
        )}

        <p className="mt-5 text-sm font-extrabold text-neutral-500">
          우리 가족 · {kinActive.length}명 <span className="font-bold">(얼굴 고정 {kinActive.filter((m) => m.portrait).length}명)</span>
        </p>

        <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {kin.map(card)}
          <button
            type="button"
            onClick={onAdd}
            className="flex h-44 flex-col items-center justify-center gap-1.5 rounded-3xl border-2 border-dashed border-neutral-300 bg-white/60 transition hover:bg-white"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-neutral-100 text-neutral-600">
              <PlusIcon />
            </span>
            <span className="text-sm font-extrabold text-neutral-700">가족 더하기</span>
            <span className="text-xs font-bold text-neutral-500">넣기만 하면 0개</span>
          </button>
        </div>

        {/* 단짝 친구 — 가족 아래 따로. 가족이 아니라 숫자·명패에 안 든다. */}
        {(friends.length > 0 || canAddRole(family, "friend")) && (
          <>
            <p className="mt-6 text-sm font-extrabold text-neutral-500">
              {BEST_FRIEND_LABEL} <span className="font-bold">· {friendNote}</span>
            </p>
            <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {friends.map(card)}
              {canAddRole(family, "friend") && (
                <button
                  type="button"
                  onClick={onAddFriend}
                  className="flex h-44 flex-col items-center justify-center gap-1.5 rounded-3xl border-2 border-dashed border-neutral-300 bg-white/60 transition hover:bg-white"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={ROLE_STICKER.friend} alt="" aria-hidden className="h-12 w-12 object-contain" />
                  <span className="text-sm font-extrabold text-neutral-700">{BEST_FRIEND_LABEL} 넣기</span>
                  <span className="text-xs font-bold text-neutral-500">한 명만 · 넣기만 하면 0개</span>
                </button>
              )}
            </div>
          </>
        )}

        {/* 반려견 — 단짝 친구 아래 따로, 두 마리까지. 1차는 이름·특징만(그림 고정은 다음 단계). */}
        <p className="mt-6 text-sm font-extrabold text-neutral-500">
          {PET_LABEL} <span className="font-bold">· 특징대로 동화에 나와요</span>
        </p>
        <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {pets.map((m) => (
            <PetCard key={m.id} member={m} colors={colors} onClick={() => onPet(m.id)} />
          ))}
          {petOpen && (
            <button
              type="button"
              onClick={() => onPet()}
              className="flex h-44 flex-col items-center justify-center gap-1.5 rounded-3xl border-2 border-dashed border-neutral-300 bg-white/60 transition hover:bg-white"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ROLE_STICKER.pet} alt="" aria-hidden className="h-12 w-12 object-contain" />
              <span className="text-sm font-extrabold text-neutral-700">{PET_LABEL} 넣기</span>
              <span className="text-xs font-bold text-neutral-500">{PET_LIMIT}마리까지 · 쿠키 0개</span>
            </button>
          )}
        </div>

        <p className="mt-6 flex items-center justify-center gap-1.5 text-xs font-semibold text-neutral-500">
          <LockIcon size={14} />
          가족 그림은 우리 가족만 볼 수 있어요.
        </p>
      </div>

      <BottomBar>
        <BigButton colors={colors} onClick={onCreate}>
          우리 가족 동화 만들기
        </BigButton>
      </BottomBar>
    </>
  );
}

function MemberCard({
  member: m,
  colors,
  changed,
  looksPicked,
  free,
  credits,
  onClick,
}: {
  member: FamilyMember;
  colors: Colors;
  /** 그린 뒤로 '늘 그대로'가 바뀌었다 */
  changed: boolean;
  /** 생김새를 하나라도 골랐다 — '특징만 저장됨' 카드의 설명 글자를 고른다 */
  looksPicked: boolean;
  /** 관리실이 더해 준 무료 생성으로 고정할 수 있다 */
  free: boolean;
  /** 산 크레딧으로 고정하면 그 값(0 이면 크레딧을 쓰지 않는다) */
  credits: number;
  onClick: () => void;
}) {
  const kid = isKidRole(m.role);
  const name = displayName(m);
  const age = m.role === "sibling" || m.role === "friend" ? ageText(m.age) : "";

  // 모습이 바뀌었어요 — 시안 Album 의 할아버지 카드. '나중에'를 눌러도 다시 그릴 때까지 남는다.
  if (changed && m.portrait) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="relative flex h-44 flex-col overflow-hidden rounded-3xl text-left"
        style={{ background: colors.accentSoft, boxShadow: `0 0 0 2px ${colors.accent}66, 0 2px 8px rgba(60,40,25,.10)` }}
      >
        <span className="relative flex h-[120px] w-full items-end justify-center">
          <PortraitImg p={m.portrait} className="w-auto max-w-none" style={{ height: kid ? 84 : 106 }} />
        </span>
        <span
          className="absolute left-2 top-2 rounded-full px-2.5 py-[3px] text-[11px] font-extrabold"
          style={{ background: colors.accentSoft, color: colors.accentDark, boxShadow: `inset 0 0 0 1px ${colors.accent}66` }}
        >
          모습이 바뀌었어요
        </span>
        <span aria-hidden className="absolute right-2.5 top-2.5 h-2.5 w-2.5 rounded-full bg-orange-500 shadow-[0_0_0_2px_#fff]" />
        <span className="flex flex-1 flex-col justify-center gap-0.5 bg-white px-3">
          <span className="truncate text-[15px] font-extrabold text-neutral-800">
            {name}
            {age && <span className="text-xs font-bold text-neutral-500"> · {age}</span>}
          </span>
          <span className="truncate text-xs font-semibold" style={{ color: colors.accentDark }}>
            다시 그릴지 골라 주세요
          </span>
        </span>
      </button>
    );
  }

  // 확인 전 그림이 있으면 그걸 먼저 보여 준다(고정된 사람이 다시 그린 경우 포함).
  if (m.draft) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="relative flex h-44 flex-col overflow-hidden rounded-3xl text-left"
        style={{ background: colors.accentSoft, boxShadow: `0 0 0 2px ${colors.accent}66, 0 2px 8px rgba(60,40,25,.10)` }}
      >
        <span className="relative flex h-[120px] w-full items-end justify-center">
          <PortraitImg p={m.draft} className="w-auto max-w-none" style={{ height: kid ? 84 : 108 }} />
        </span>
        <span
          className="absolute left-2 top-2 rounded-full bg-white px-2.5 py-[3px] text-[11px] font-extrabold"
          style={{ color: colors.accentDark, boxShadow: `inset 0 0 0 1px ${colors.accent}66` }}
        >
          {m.portrait ? "새 그림이 있어요" : "확인해 주세요"}
        </span>
        <span aria-hidden className="absolute right-2.5 top-2.5 h-2.5 w-2.5 rounded-full bg-orange-500 shadow-[0_0_0_2px_#fff]" />
        <span className="flex flex-1 flex-col justify-center gap-0.5 bg-white px-3">
          <span className="truncate text-[15px] font-extrabold text-neutral-800">{name}</span>
          <span className="truncate text-xs font-semibold" style={{ color: colors.accentDark }}>
            {m.portrait ? "어느 쪽이 좋은지 골라 주세요" : "마음에 드는지 골라 주세요"}
          </span>
        </span>
      </button>
    );
  }

  if (m.portrait) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="relative flex h-44 flex-col overflow-hidden rounded-3xl text-left shadow-[0_2px_8px_rgba(60,40,25,.10)]"
        style={{ background: colors.accentSoft }}
      >
        <span className="relative flex h-[120px] w-full items-end justify-center">
          <PortraitImg p={m.portrait} className="w-auto max-w-none" style={{ height: kid ? 84 : 110 }} />
        </span>
        {m.role === "child" && (
          <span className="absolute left-2.5 top-2.5 rounded-full px-2.5 py-[3px] text-[11px] font-extrabold text-white" style={{ background: colors.accentDark }}>
            주인공
          </span>
        )}
        <span className="flex flex-1 flex-col justify-center gap-0.5 bg-white px-3">
          <span className="truncate text-[15px] font-extrabold text-neutral-800">
            {name}
            {age && <span className="text-xs font-bold text-neutral-500"> · {age}</span>}
          </span>
          <span className="truncate text-xs font-semibold text-neutral-500">
            {showsOnHome(m) ? "동화마다 이 얼굴로 나와요" : "홈 사진엔 안 보여요"}
          </span>
        </span>
      </button>
    );
  }

  const cost = nextDrawCost(m.draws);
  // 특징만 저장됨 — 설명 한 줄이 더 들어가서 그림 칸을 조금 줄인다(카드 높이는 다른 카드와 같게).
  const looksOnly = Boolean(m.looksOnly);
  return (
    <button
      type="button"
      onClick={onClick}
      className="relative flex h-44 flex-col overflow-hidden rounded-3xl bg-neutral-100 text-left shadow-[0_2px_8px_rgba(60,40,25,.06)]"
    >
      <span className={`relative flex w-full items-end justify-center ${looksOnly ? "h-[106px]" : "h-[120px]"}`}>
        {looksOnly ? (
          <Silhouette width={kid ? 40 : 44} height={kid ? 78 : 86} className="mb-1.5" />
        ) : (
          <Silhouette width={kid ? 46 : 50} height={kid ? 90 : 98} className="mb-2" />
        )}
      </span>
      {looksOnly ? (
        <span
          className="absolute left-2 top-2 rounded-full bg-white px-2.5 py-[3px] text-[11px] font-extrabold"
          style={{ color: colors.accentDark, boxShadow: `inset 0 0 0 1px ${colors.accent}66` }}
        >
          특징만 저장됨
        </span>
      ) : (
        <span className="absolute left-2 top-2 rounded-full bg-white px-2.5 py-[3px] text-[11px] font-extrabold text-neutral-600">
          동화마다 새로 그려요
        </span>
      )}
      <span className="flex flex-1 flex-col justify-center gap-0.5 bg-white px-3">
        <span className="truncate text-[15px] font-extrabold text-neutral-800">
          {name}
          {age && <span className="text-xs font-bold text-neutral-500"> · {age}</span>}
        </span>
        {looksOnly && (
          <span className="truncate text-[11px] font-bold text-neutral-500">
            {looksPicked ? "동화마다 이 특징으로 그려요" : "동화마다 알아서 그려요"}
          </span>
        )}
        <span className="flex items-center gap-1 text-xs font-extrabold" style={{ color: colors.accentDark }}>
          {credits === 0 && <CookieIcon size={14} />}
          얼굴 고정하기 · {free ? "무료" : credits > 0 ? `크레딧 ${credits}개` : `${cost}개`}
        </span>
      </span>
    </button>
  );
}

/**
 * 뺀 사람 — 지우지 않고 회색으로 남긴 카드(2026-10-26 사장님 "비활성처럼 회색처럼만"). 그림은 흑백·흐리게,
 * 누르면 사람 메뉴(다시 넣기)가 뜬다.
 */
function RestingCard({ member: m, onClick }: { member: FamilyMember; onClick: () => void }) {
  const kid = isKidRole(m.role);
  const name = displayName(m);
  const age = m.role === "sibling" || m.role === "friend" ? ageText(m.age) : "";
  const pic = m.portrait ?? m.draft;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${name} — 빠져 있어요, 누르면 다시 넣을 수 있어요`}
      className="relative flex h-44 flex-col overflow-hidden rounded-3xl bg-neutral-100 text-left ring-1 ring-neutral-200"
    >
      <span className="relative flex h-[120px] w-full items-end justify-center opacity-60 grayscale">
        {pic ? (
          <PortraitImg p={pic} className="w-auto max-w-none" style={{ height: kid ? 84 : 106 }} />
        ) : (
          <Silhouette width={kid ? 46 : 50} height={kid ? 90 : 98} className="mb-2" />
        )}
      </span>
      <span className="absolute left-2 top-2 rounded-full bg-white px-2.5 py-[3px] text-[11px] font-extrabold text-neutral-500">
        빠져 있어요
      </span>
      <span className="flex flex-1 flex-col justify-center gap-0.5 bg-white/80 px-3">
        <span className="truncate text-[15px] font-extrabold text-neutral-500">
          {name}
          {age && <span className="text-xs font-bold text-neutral-400"> · {age}</span>}
        </span>
        <span className="truncate text-xs font-semibold text-neutral-400">누르면 다시 넣을 수 있어요</span>
      </span>
    </button>
  );
}

/**
 * 반려견 카드 — 1차는 그림이 없어 강아지 스티커 + 이름 + 견종·털 색. 뺀 반려견은 회색('빠져 있어요').
 * 누르면 반려견 시트(고치기·빼기·다시 넣기).
 */
function PetCard({ member: m, colors, onClick }: { member: FamilyMember; colors: Colors; onClick: () => void }) {
  const resting = !isActive(m);
  const summary = petSummary(m.looks);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={resting ? `${m.name ?? PET_LABEL} — 빠져 있어요, 누르면 다시 넣을 수 있어요` : undefined}
      className={`relative flex h-44 flex-col overflow-hidden rounded-3xl text-left ${
        resting ? "bg-neutral-100 ring-1 ring-neutral-200" : "shadow-[0_2px_8px_rgba(60,40,25,.10)]"
      }`}
      style={resting ? undefined : { background: colors.accentSoft }}
    >
      <span className={`relative flex h-[120px] w-full items-center justify-center ${resting ? "opacity-60 grayscale" : ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={ROLE_STICKER.pet} alt="" aria-hidden className="h-[92px] w-[92px] object-contain" />
      </span>
      {resting && (
        <span className="absolute left-2 top-2 rounded-full bg-white px-2.5 py-[3px] text-[11px] font-extrabold text-neutral-500">
          빠져 있어요
        </span>
      )}
      <span className={`flex flex-1 flex-col justify-center gap-0.5 px-3 ${resting ? "bg-white/80" : "bg-white"}`}>
        <span className={`truncate text-[15px] font-extrabold ${resting ? "text-neutral-500" : "text-neutral-800"}`}>
          {m.name || PET_LABEL}
        </span>
        <span className={`truncate text-xs font-semibold ${resting ? "text-neutral-400" : "text-neutral-500"}`}>
          {resting ? "누르면 다시 넣을 수 있어요" : summary || "특징을 골라 주세요"}
        </span>
      </span>
    </button>
  );
}

/** 고정한 사람은 있지만 모두 '홈 가족 사진에 보이기'를 껐을 때 */
function HiddenFrame() {
  return (
    <span className="max-w-full break-keep rounded-2xl bg-white/90 px-4 py-2 text-center text-xs font-extrabold leading-snug text-neutral-600 shadow">
      홈 가족 사진에 보일 사람이 없어요
      <br />
      <span className="font-bold text-neutral-500">사람을 눌러 &apos;홈 가족 사진에 보이기&apos;를 켜 주세요</span>
    </span>
  );
}

/** 아직 아무도 고정 안 했을 때 — 예시 가족을 흐리게(홈 입구·설정과 같은 단체 그림 — familyExampleSrc) */
function EmptyFrame({ childGender }: { childGender?: Gender }) {
  return (
    <div className="relative flex h-full w-full items-end justify-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={familyExampleSrc(childGender)}
        alt=""
        aria-hidden
        className="h-full w-auto max-w-full object-contain object-bottom opacity-35"
      />
      <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-white/90 px-3.5 py-1.5 text-xs font-extrabold text-neutral-600 shadow">
        얼굴을 고정하면 여기 모여요
      </span>
    </div>
  );
}
