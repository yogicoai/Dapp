"use client";

/**
 * 요금제 화면(아이폰 앱 안)의 애플 결제 단추 — 가족 패스(월간·연간)·스타트팩·크레딧·구입 복원·구독 관리(2026-12-14).
 *
 * 결제 시연 파일(components/pay)이 아니다 — 서버·결제로 가는 길은 이 파일과 lib/app-store-client 에만 있다
 * (pay-demo.guard 가 요금제 화면에 이 파일만 들이고, app-store.guard 가 이 길의 모양을 지킨다).
 * 값 글은 애플 결제 창과 같은 displayPrice 만 쓴다(docs/ios-bridge.md 3-1 — 어긋나면 심사에서 걸린다).
 *
 * 애플 심사 지침 3.1.2: 구독 이름·기간·값, 자동 갱신 안내, 이용약관·개인정보 처리방침 링크를 사기 단추 가까이에(AppleSubscriptionInfo).
 * 3.1.1: 구입 복원 단추(AppleRestore).
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "@/components/ThemeProvider";
import { BigLink, Card, CardTitle, FOCUS, LockedButton, SkeletonCard, SoftLink } from "@/components/pay/pay-ui";
import { ParentCheck } from "@/components/pay/ParentCheck";
import { newParentQuestion, type ParentQuestion } from "@/components/billing/GooglePlayBuy";
import {
  buyOnApple,
  loadAppleStatus,
  manageAppleSubscriptions,
  restoreOnApple,
  type AppleStatus,
} from "@/lib/app-store-client";
import { creditProductAt } from "@/lib/google-play-products";
import { kstDateText } from "@/lib/member-plan";
import { creditsText, type CreditPack } from "@/lib/plans";

export type AppleProductId = "family_pass" | "family_pass_yearly" | "starter_pack";

const PASS_NAME: Readonly<Record<string, string>> = {
  family_pass: "가족 패스 (월간)",
  family_pass_yearly: "가족 패스 (연간)",
};

const NOTE = "break-keep text-center text-xs font-semibold leading-relaxed text-neutral-500";

/** 아이폰 앱 안이면 애플 결제 상태(상품 값·요금제) — 같은 화면의 단추들이 하나를 같이 쓴다(1분) */
export function useAppleStatus(enabled = true): AppleStatus | null {
  const [status, setStatus] = useState<AppleStatus | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void loadAppleStatus().then((s) => {
      if (alive) setStatus(s);
    });
    return () => {
      alive = false;
    };
  }, [enabled]);
  return enabled ? status : null;
}

/** 상품 ID → 애플 결제 창 값(displayPrice). 아직 모르거나 앱 밖이면 null — 화면은 관리실 값을 쓴다 */
export function useApplePrices(enabled: boolean): Readonly<Record<string, string>> | null {
  const s = useAppleStatus(enabled);
  return s?.kind === "ready" ? s.prices : null;
}

/** 애플 값 글("₩9,900")의 숫자 — 관리실 값과 같은지 볼 때(할인율·월 환산을 보여도 되나) */
export function appleWon(text: string | undefined): number | null {
  if (!text) return null;
  const digits = text.replace(/[^0-9]/g, "");
  return digits ? Number(digits) : null;
}

type Phase = { kind: "idle" } | { kind: "busy" } | { kind: "done"; endsAt: string | null; late: boolean } | { kind: "error"; message: string };

export function AppleBuy({ product, label, noteId }: { product: AppleProductId; label: string; noteId: string }) {
  const { theme } = useTheme();
  const colors = theme.colors;
  const status = useAppleStatus();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [question, setQuestion] = useState<ParentQuestion | null>(null);
  const isPass = product !== "starter_pack";
  const note = (text: string) => (
    <p id={noteId} className={`mt-3 ${NOTE}`}>
      {text}
    </p>
  );

  if (status === null) {
    return (
      <>
        <LockedButton describedBy={noteId}>확인하는 중…</LockedButton>
        {note("App Store 결제를 확인하고 있어요.")}
      </>
    );
  }
  if (status.kind === "unavailable" || (status.kind === "ready" && !status.items.includes(product))) {
    const code = status.kind === "unavailable" ? status.reason : `no-item ${product}`;
    return (
      <>
        <LockedButton describedBy={noteId}>지금은 결제할 수 없어요</LockedButton>
        {note("잠시 뒤 이 화면을 다시 열어 주세요. 계속되면 앱을 최신 버전으로 업데이트해 주세요.")}
        <p className="mt-1 break-all text-center text-[10px] font-medium leading-snug text-neutral-400">확인 코드: {code}</p>
      </>
    );
  }
  if (status.kind === "login") {
    return (
      <>
        <BigLink href="/login" colors={colors}>
          로그인하고 시작하기
        </BigLink>
        {note("결제 전에 로그인이 필요해요. 로그인한 뒤 이 화면으로 다시 와 주세요.")}
      </>
    );
  }
  if (phase.kind === "done") {
    return (
      <div role="status" className="flex flex-col items-center gap-3 text-center">
        <p className="break-keep text-[15px] font-extrabold text-neutral-800">
          {isPass ? "결제가 끝났어요! 가족 패스가 시작됐어요." : "결제가 끝났어요! 스타트팩이 들어왔어요."}
        </p>
        {phase.late && <p className={NOTE}>반영이 조금 늦어지고 있어요. 잠시 뒤 앱을 다시 열면 들어와요.</p>}
        <a
          href="/create"
          className={`flex min-h-[54px] w-full items-center justify-center rounded-full px-5 text-[19px] font-extrabold text-white ${FOCUS}`}
          style={{ background: colors.accent, boxShadow: `0 6px 0 ${colors.accentDark}` }}
        >
          동화 만들러 가기
        </a>
      </div>
    );
  }
  // 애플로 산 가족 패스가 살아 있다 — 두 번 사지 않게 '이용 중'과 구독 관리(해지·월간↔연간 바꾸기는 애플 구독 관리에서)
  if (isPass && status.active) {
    const a = status.active;
    return (
      <div className="flex flex-col items-center gap-2 text-center">
        <p className="break-keep text-[15px] font-extrabold text-neutral-800">{PASS_NAME[a.productId] ?? "가족 패스"} 이용 중</p>
        <p className={NOTE}>{kstDateText(a.expiresAt)}까지 · 해지하지 않으면 자동으로 이어져요</p>
        <ManageButton />
      </div>
    );
  }
  if (!isPass && status.starterOwned) {
    return (
      <>
        <LockedButton describedBy={noteId}>이미 산 스타트팩이에요</LockedButton>
        {note("스타트팩은 처음 한 번만 살 수 있어요. 만든 동화는 계속 남아요.")}
      </>
    );
  }

  const busy = phase.kind === "busy";
  const price = status.prices[product];
  const buy = async () => {
    if (busy) return;
    setPhase({ kind: "busy" });
    const r = await buyOnApple(product);
    if (r.ok) setPhase({ kind: "done", endsAt: r.endsAt, late: r.late });
    else setPhase(r.cancelled ? { kind: "idle" } : { kind: "error", message: r.message });
  };

  return (
    <>
      {/* 카드의 흐림 효과가 fixed 창을 카드 안에 가둔다 — 어른 확인은 body 바로 아래에(GooglePlayBuy 와 같다) */}
      {question &&
        createPortal(
          <ParentCheck
            colors={colors}
            question={question}
            onPass={() => {
              setQuestion(null);
              void buy();
            }}
            onWrong={() => setQuestion(newParentQuestion())}
            onClose={() => setQuestion(null)}
          />,
          document.body,
        )}
      <button
        type="button"
        onClick={() => {
          if (!busy) setQuestion(newParentQuestion());
        }}
        aria-disabled={busy}
        aria-describedby={noteId}
        className={`flex min-h-[54px] w-full items-center justify-center gap-2 rounded-full px-5 text-center text-[19px] font-extrabold text-white transition active:translate-y-[3px] ${busy ? "cursor-wait opacity-80" : ""} ${FOCUS}`}
        style={{ background: colors.accent, boxShadow: `0 6px 0 ${colors.accentDark}` }}
      >
        {busy ? "결제 확인 중…" : price ? `${label} · ${price}` : label}
      </button>
      {phase.kind === "error" && (
        <p role="alert" className="mt-3 break-keep text-center text-[13px] font-bold leading-relaxed text-rose-700">
          {phase.message}
        </p>
      )}
      {note(
        isPass
          ? `App Store 로 결제돼요 · ${product === "family_pass_yearly" ? "1년마다" : "1개월마다"} 자동 갱신 · 해지는 언제든 구독 관리에서`
          : "App Store 로 한 번만 결제돼요 · 처음 한 번만 살 수 있어요",
      )}
    </>
  );
}

/** 구독 관리(해지·바꾸기) — 애플 구독 관리 창 */
function ManageButton() {
  const { theme } = useTheme();
  return (
    <button
      type="button"
      onClick={() => manageAppleSubscriptions()}
      className={`mt-1 inline-flex min-h-11 items-center rounded-full px-4 text-[14px] font-extrabold underline underline-offset-2 ${FOCUS}`}
      style={{ color: theme.colors.accentDark }}
    >
      구독 관리·해지 ›
    </button>
  );
}

const periodText = (period: string | null, productId: string) => {
  if (period === "P1M") return "1개월";
  if (period === "P1Y") return "1년";
  return productId === "family_pass_yearly" ? "1년" : "1개월";
};

/**
 * 구독 안내(심사 지침 3.1.2) — 구독 이름·기간·값(App Store 값), 자동 갱신·청구·해지 방법, 이용약관·개인정보 처리방침.
 * 가족 패스 카드의 사기 단추 아래에 둔다.
 */
export function AppleSubscriptionInfo() {
  const { theme } = useTheme();
  const status = useAppleStatus();
  const subs = status?.kind === "ready" ? status.products.filter((p) => p.productId in PASS_NAME) : [];
  const link = `inline-flex min-h-11 items-center rounded-full font-extrabold underline underline-offset-2 ${FOCUS}`;
  return (
    <div className="mt-4 rounded-[18px] bg-stone-50 px-4 py-3 text-left shadow-[inset_0_0_0_1px_#f0ede8]">
      {subs.length > 0 && (
        <ul className="mb-1.5 flex flex-col gap-0.5">
          {subs.map((p) => (
            <li key={p.productId} className="flex justify-between gap-2 text-[13px] font-bold text-neutral-700">
              <span className="break-keep">
                {PASS_NAME[p.productId]} · {periodText(p.period, p.productId)} 자동 갱신
              </span>
              <span className="shrink-0 tabular-nums">{p.displayPrice}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="break-keep text-[12px] font-medium leading-relaxed text-neutral-600">
        결제는 Apple ID 계정으로 청구돼요. 기간이 끝나기 24시간 전까지 해지하지 않으면 같은 기간·값으로 자동 갱신되고, 끝나기 전
        24시간 안에 다음 기간 값이 청구돼요. 구독 관리·해지는 아이폰 설정 › Apple ID › 구독에서 할 수 있어요.
      </p>
      <p className="mt-1 flex flex-wrap gap-x-3 text-[12px]" style={{ color: theme.colors.accentDark }}>
        <Link href="/terms" className={link}>
          이용약관
        </Link>
        <Link href="/privacy" className={link}>
          개인정보 처리방침
        </Link>
      </p>
    </div>
  );
}

/** 구입 복원(심사 지침 3.1.1) — 이 Apple ID 로 산 가족 패스·스타트팩을 이 계정에 다시 잇는다 */
export function AppleRestore() {
  const { theme } = useTheme();
  const status = useAppleStatus();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (status?.kind !== "ready") return null;
  const run = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await restoreOnApple();
    setBusy(false);
    if (r.ok) {
      setMsg(
        r.count > 0
          ? "구입한 것을 다시 이었어요."
          : "다시 이을 구입이 없어요. 다른 회원 계정으로 산 것이면 그 계정으로 로그인해 주세요.",
      );
    } else if (!r.cancelled) {
      setMsg(r.message);
    }
  };
  return (
    <div className="flex flex-col items-center gap-1 text-center">
      <button
        type="button"
        onClick={() => void run()}
        aria-disabled={busy}
        className={`inline-flex min-h-11 items-center rounded-full px-4 text-[14px] font-extrabold underline underline-offset-2 ${busy ? "cursor-wait opacity-70" : ""} ${FOCUS}`}
        style={{ color: theme.colors.accentDark }}
      >
        {busy ? "구입 복원 중…" : "구입 복원"}
      </button>
      {msg && (
        <p role="status" className={NOTE}>
          {msg}
        </p>
      )}
    </div>
  );
}

type CreditPhase =
  | { kind: "idle" }
  | { kind: "busy"; product: string }
  | { kind: "done"; credits: number }
  | { kind: "error"; message: string };

const ROW = "flex min-h-[52px] items-center justify-between gap-2 rounded-[20px] bg-stone-50 px-4 py-2 shadow-[inset_0_0_0_1px_#f0ede8]";

/** 크레딧 묶음 — 관리실 묶음 순서(값이 싼 것부터)가 credit_pack_1·2·3. 값은 App Store 값 */
export function AppleCredits({ packs }: { packs: readonly CreditPack[] }) {
  const { theme } = useTheme();
  const colors = theme.colors;
  const status = useAppleStatus();
  const [phase, setPhase] = useState<CreditPhase>({ kind: "idle" });
  const [ask, setAsk] = useState<{ product: string; credits: number; question: ParentQuestion } | null>(null);
  const ready = status?.kind === "ready" ? status : null;
  const busy = phase.kind === "busy";
  const productOf = (i: number) => {
    const id = creditProductAt(i);
    return id && ready?.items.includes(id) ? id : null;
  };
  const anyBuyable = packs.some((_, i) => productOf(i) !== null);

  const buy = async (product: string, credits: number) => {
    if (busy) return;
    setPhase({ kind: "busy", product });
    const r = await buyOnApple(product);
    if (r.ok) setPhase({ kind: "done", credits });
    else setPhase(r.cancelled ? { kind: "idle" } : { kind: "error", message: r.message });
  };

  return (
    <div className="flex flex-col gap-2">
      {ask &&
        createPortal(
          <ParentCheck
            colors={colors}
            question={ask.question}
            onPass={() => {
              const { product, credits } = ask;
              setAsk(null);
              void buy(product, credits);
            }}
            onWrong={() => setAsk({ ...ask, question: newParentQuestion() })}
            onClose={() => setAsk(null)}
          />,
          document.body,
        )}
      <ul className="flex flex-col gap-2">
        {packs.map((p, i) => {
          const product = productOf(i);
          const price = product ? ready?.prices[product] : undefined;
          const mine = phase.kind === "busy" && phase.product === product;
          return (
            <li key={p.priceWon} className={ROW}>
              <span className="text-[15px] font-extrabold text-neutral-800">{creditsText(p.credits)}</span>
              {product && price ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!busy) setAsk({ product, credits: p.credits, question: newParentQuestion() });
                  }}
                  aria-disabled={busy}
                  aria-label={`${creditsText(p.credits)} ${price}에 사기`}
                  className={`flex min-h-11 shrink-0 items-center justify-center rounded-full px-4 text-[15px] font-extrabold tabular-nums text-white transition active:translate-y-[2px] ${busy ? "cursor-wait opacity-70" : ""} ${FOCUS}`}
                  style={{ background: colors.accent, boxShadow: `0 4px 0 ${colors.accentDark}` }}
                >
                  {mine ? "확인 중…" : price}
                </button>
              ) : (
                <span className="text-[13px] font-bold text-neutral-400">{status === null ? "확인 중…" : "준비 중"}</span>
              )}
            </li>
          );
        })}
      </ul>
      {phase.kind === "done" && (
        <div role="status" className="mt-2 flex flex-col gap-3 text-center">
          <p className="break-keep text-[15px] font-extrabold text-neutral-800">{creditsText(phase.credits)}이 들어왔어요!</p>
          <SoftLink href="/create">동화 만들러 가기</SoftLink>
        </div>
      )}
      {phase.kind === "error" && (
        <p role="alert" className="mt-1 break-keep text-center text-[13px] font-bold leading-relaxed text-rose-700">
          {phase.message}
        </p>
      )}
      {status?.kind === "login" && (
        <div className="mt-2 flex flex-col gap-2">
          <BigLink href="/login" colors={colors}>
            로그인하고 크레딧 사기
          </BigLink>
          <p className={NOTE}>크레딧은 로그인한 계정에 들어가요. 로그인한 뒤 이 화면으로 다시 와 주세요.</p>
        </div>
      )}
      {ready && anyBuyable && <p className={NOTE}>App Store 로 한 번만 결제돼요 · 자동 결제가 아니에요</p>}
      {(status?.kind === "unavailable" || (ready && !anyBuyable)) && (
        <>
          <p className={NOTE}>지금은 크레딧을 살 수 없어요. 잠시 뒤 이 화면을 다시 열어 주세요.</p>
          <p className="break-all text-center text-[10px] font-medium leading-snug text-neutral-400">
            확인 코드: {status?.kind === "unavailable" ? status.reason : "no-item credit"}
          </p>
        </>
      )}
    </div>
  );
}

/** '내 결제·구독'(아이폰 앱 안) — 애플로 산 구독과 구독 관리·구입 복원 */
export function AppleManageCard() {
  const { theme } = useTheme();
  const status = useAppleStatus();
  if (status === null) return <SkeletonCard />;
  const ready = status.kind === "ready" ? status : null;
  const a = ready?.active ?? null;
  return (
    <Card labelledBy="apple-now">
      <CardTitle id="apple-now">지금 쓰는 요금제</CardTitle>
      {a ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-[17px] font-extrabold text-neutral-800">{PASS_NAME[a.productId] ?? "가족 패스"}</p>
          <p className="break-keep text-[13px] font-medium leading-relaxed text-neutral-600">
            {kstDateText(a.expiresAt)}까지 · App Store 구독(해지하지 않으면 자동으로 이어져요)
          </p>
          <div className="self-start">
            <ManageButton />
          </div>
          <p className="break-keep text-xs font-semibold leading-relaxed text-neutral-500">
            해지·결제 수단 변경은 아이폰 설정 › Apple ID › 구독에서도 할 수 있어요. 해지해도 결제한 기간이 끝날 때까지는 그대로 써요.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="break-keep text-[13px] font-medium leading-relaxed text-neutral-600">
            {ready?.starterOwned
              ? "스타트팩을 App Store 로 샀어요. 만든 동화는 계속 남아요."
              : ready
                ? "App Store 로 산 가족 패스가 아직 없어요."
                : "잠시 뒤 다시 열면 여기서 결제·구독을 볼 수 있어요."}
          </p>
          <BigLink href="/plans" colors={theme.colors}>
            요금제 보기
          </BigLink>
        </div>
      )}
      <div className="mt-3">
        <AppleRestore />
      </div>
    </Card>
  );
}
