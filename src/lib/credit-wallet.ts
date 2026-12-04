/**
 * 산 크레딧 주머니(2026-12-04 구글 결제 2단계) — 화면이 쓰는 순수한 셈.
 *
 * DB: supabase-credit-packs.sql 의 credit_lots(산 묶음마다 한 줄, 산 날부터 1년). 먼저 끝나는 묶음부터 쓴다.
 * 값(동화 1권·캐릭터 1명·다시 그리기 1번)은 관리실 '크레딧 쓰는 값' — 비어 있으면 앱 기본값. DB(credit_cost)도 같은 값을 쓴다.
 * 실제로 깎는 것은 DB(charge_story_credit · charge_family_portrait_credit)뿐이고, 여기서는 보여 줄 수만 센다.
 *
 * 상대 경로만 쓴다 — 테스트 러너(node --test)가 @/ 별칭을 못 읽는다.
 */
import { normalizeCreditCosts } from "./offer-settings.ts";
import { CREDIT_EXPIRY_NOTICE_DAYS, creditsText } from "./plans.ts";
import { kstDateText } from "./member-plan.ts";

export type CreditCosts = { book: number; character: number; draw: number };
/** 쓸 수 있는 묶음 하나 */
export type CreditLot = { left: number; expiresAt: string };
export type CreditWallet = {
  /** 지금 쓸 수 있는 크레딧 */
  left: number;
  /** 먼저 끝나는 것부터 */
  lots: readonly CreditLot[];
  costs: CreditCosts;
};

export function creditCostsOf(raw: unknown): CreditCosts {
  const c = normalizeCreditCosts(raw);
  return { book: c.book, character: c.character, draw: c.draw };
}

export const EMPTY_WALLET: CreditWallet = { left: 0, lots: [], costs: creditCostsOf({}) };

/** credit_lots 본인 줄들 + 관리실 쓰는 값 → 주머니. 끝났거나 막힌 묶음은 세지 않는다. */
export function walletFromRows(rows: unknown, costsRaw: unknown, now: number): CreditWallet {
  const lots: CreditLot[] = [];
  for (const raw of Array.isArray(rows) ? rows : []) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const left = Number(r.left_credits);
    const expiresAt = typeof r.expires_at === "string" ? r.expires_at : "";
    if (!Number.isInteger(left) || left < 1 || r.revoked_at || !(Date.parse(expiresAt) > now)) continue;
    lots.push({ left, expiresAt });
  }
  lots.sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
  return { left: lots.reduce((s, l) => s + l.left, 0), lots, costs: creditCostsOf(costsRaw) };
}

/** 크레딧으로 동화 1권을 만들 수 있나(값이 0으로 꺼져 있으면 못 쓴다) */
export function canBuyBook(w: CreditWallet): boolean {
  return w.costs.book > 0 && w.left >= w.costs.book;
}

/** 크레딧으로 그릴 수 있는 것이 하나라도 있나 */
export function canBuyDraw(w: CreditWallet): boolean {
  return [w.costs.character, w.costs.draw].some((c) => c > 0 && w.left >= c);
}

/** 30일 안에 사라지는 크레딧 — 약관 제10조 5항(만료 30일 전부터 화면으로 알린다). 없으면 null */
export function expiringSoon(w: CreditWallet, now: number): { credits: number; at: string } | null {
  const until = now + CREDIT_EXPIRY_NOTICE_DAYS * 86_400_000;
  const soon = w.lots.filter((l) => Date.parse(l.expiresAt) <= until);
  if (soon.length === 0) return null;
  return { credits: soon.reduce((s, l) => s + l.left, 0), at: soon[0].expiresAt };
}

/** "내 크레딧 55크레딧"의 아래 줄 — 곧 사라지는 것이 있으면 그것을, 없으면 가장 먼저 끝나는 날을 */
export function walletNote(w: CreditWallet, now: number): string | null {
  if (w.left <= 0) return null;
  const soon = expiringSoon(w, now);
  if (soon) return `${creditsText(soon.credits)}이 곧 사라져요 · ${kstDateText(soon.at)}까지 써 주세요`;
  return `${kstDateText(w.lots[0].expiresAt)}까지 쓸 수 있어요`;
}

const grouped = (n: number) => String(Math.max(0, Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** 화면 위쪽 잔액(홈·설정·가족) — 산 크레딧과, 남아 있을 때만 예전 토큰. 단위가 달라 더하지 않는다. */
export type BalanceView = {
  /** "50" · 아직 못 읽었으면 "…" */
  credits: string;
  /** 토큰이 남아 있을 때만 "30" */
  tokens: string | null;
  /** 화면 읽기용 한 줄 */
  label: string;
};

export function balanceView(creditsLeft: number | null, tokens: number): BalanceView {
  const t = Number.isFinite(tokens) && tokens > 0 ? grouped(tokens) : null;
  const c = creditsLeft === null ? "…" : grouped(creditsLeft);
  return {
    credits: c,
    tokens: t,
    label: `내 크레딧 ${creditsLeft === null ? "확인 중" : `${c}개`}${t ? `, 토큰 ${t}개` : ""}`,
  };
}
