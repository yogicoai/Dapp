"use client";

/**
 * 크레딧 — 앱 안의 구글 플레이 구매(2026-12-04 구글 결제 2단계)와 '내 크레딧' 잔액.
 *
 * 결제 시연 파일(components/pay)이 아니다 — 결제 길은 이 파일·GooglePlayBuy·lib/google-play-client 에만 있다
 * (google-play-client.guard 가 이 파일도 함께 지킨다).
 *
 *  · CreditBalance: 산 크레딧이 있을 때만 잔액과 쓸 수 있는 날을 보인다(웹에서도 — 같은 계정이면 웹에서도 쓴다)
 *  · GooglePlayCredits: 묶음마다 사기 단추. 관리실 묶음 순서(값이 싼 것부터)가 credit_pack_1·2·3 이다.
 *    누르면 어른 확인 → 구글 결제 창 → 서버 확인 → '크레딧이 들어왔어요'. 여러 번 살 수 있다(서버가 소비한다).
 */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "@/components/ThemeProvider";
import { BigLink, FOCUS, SoftLink } from "@/components/pay/pay-ui";
import { ParentCheck } from "@/components/pay/ParentCheck";
import { newParentQuestion, type ParentQuestion } from "@/components/billing/GooglePlayBuy";
import { EMPTY_WALLET, walletNote, type CreditWallet } from "@/lib/credit-wallet";
import { loadCreditWallet } from "@/lib/credit-wallet-client";
import { CREDITS_CHANGED_EVENT } from "@/lib/billing-sync-gate";
import { buyOnPlay, loadPlayStatus, type PlayStatus } from "@/lib/google-play-client";
import { creditProductAt } from "@/lib/google-play-products";
import { creditsText, won, type CreditPack } from "@/lib/plans";

/** 내 크레딧 — 없으면 아무것도 안 그린다. 크레딧을 사면(CREDITS_CHANGED_EVENT) 다시 읽는다. */
export function CreditBalance({ className = "" }: { className?: string }) {
  const { theme } = useTheme();
  const [wallet, setWallet] = useState<CreditWallet>(EMPTY_WALLET);
  // 만료 안내를 재는 때 — 잔액을 읽은 그때
  const [readAt, setReadAt] = useState(0);

  useEffect(() => {
    let alive = true;
    const read = () =>
      void loadCreditWallet().then((w) => {
        if (!alive) return;
        setReadAt(Date.now());
        setWallet(w);
      });
    read();
    window.addEventListener(CREDITS_CHANGED_EVENT, read);
    return () => {
      alive = false;
      window.removeEventListener(CREDITS_CHANGED_EVENT, read);
    };
  }, []);

  if (wallet.left <= 0) return null;
  const note = walletNote(wallet, readAt);
  return (
    <div className={`rounded-[20px] px-4 py-3 ${className}`} style={{ background: theme.colors.accentSoft }}>
      <p className="flex items-center justify-between gap-2">
        <span className="text-[14px] font-extrabold text-neutral-700">내 크레딧</span>
        <span className="text-[17px] font-extrabold tabular-nums" style={{ color: theme.colors.accentDark }}>
          {creditsText(wallet.left)}
        </span>
      </p>
      {note && <p className="mt-0.5 break-keep text-xs font-semibold leading-relaxed text-neutral-600">{note}</p>}
    </div>
  );
}

type Phase =
  | { kind: "idle" }
  | { kind: "busy"; product: string }
  | { kind: "done"; credits: number; left: number | null }
  | { kind: "error"; message: string };

const ROW = "flex min-h-[52px] items-center justify-between gap-2 rounded-[20px] bg-stone-50 px-4 py-2 shadow-[inset_0_0_0_1px_#f0ede8]";
const NOTE = "break-keep text-center text-xs font-semibold leading-relaxed text-neutral-500";

export function GooglePlayCredits({ packs }: { packs: readonly CreditPack[] }) {
  const { theme } = useTheme();
  const colors = theme.colors;
  const [status, setStatus] = useState<PlayStatus | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // 어른 확인 문제와 고른 묶음 — 맞히면 그 누름에서 바로 결제 창을 연다
  const [ask, setAsk] = useState<{ product: string; question: ParentQuestion } | null>(null);

  useEffect(() => {
    let alive = true;
    void loadPlayStatus().then((s) => {
      if (alive) setStatus(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  const ready = status?.kind === "ready" ? status : null;
  const busy = phase.kind === "busy";
  // 플레이에서 찾은 묶음만 살 수 있다
  const productOf = (i: number) => {
    const id = creditProductAt(i);
    return id && ready?.items.includes(id) ? id : null;
  };
  const anyBuyable = packs.some((_, i) => productOf(i) !== null);

  const buy = async (product: string) => {
    if (busy) return;
    setPhase({ kind: "busy", product });
    const r = await buyOnPlay(product);
    if (r.ok) setPhase({ kind: "done", credits: r.credits ?? 0, left: r.creditLeft ?? null });
    else setPhase(r.cancelled ? { kind: "idle" } : { kind: "error", message: r.message });
  };

  return (
    <div className="flex flex-col gap-2">
      {/* 카드의 흐림 효과가 fixed 창을 카드 안에 가둔다 — 어른 확인은 body 바로 아래에 띄운다(GooglePlayBuy 와 같다) */}
      {ask &&
        createPortal(
          <ParentCheck
            colors={colors}
            question={ask.question}
            onPass={() => {
              const { product } = ask;
              setAsk(null);
              void buy(product);
            }}
            onWrong={() => setAsk({ product: ask.product, question: newParentQuestion() })}
            onClose={() => setAsk(null)}
          />,
          document.body,
        )}

      <ul className="flex flex-col gap-2">
        {packs.map((p, i) => {
          const product = productOf(i);
          // 값은 구글 결제 창에 뜨는 값(플레이에 올린 값)을 먼저 — 관리실 값과 어긋나도 낼 돈을 그대로 보인다
          const price = (product && ready?.prices[product]) || won(p.priceWon);
          const mine = phase.kind === "busy" && phase.product === product;
          return (
            <li key={p.priceWon} className={ROW}>
              <span className="text-[15px] font-extrabold text-neutral-800">{creditsText(p.credits)}</span>
              {product ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!busy) setAsk({ product, question: newParentQuestion() });
                  }}
                  aria-disabled={busy}
                  aria-label={`${creditsText(p.credits)} ${price}에 사기`}
                  className={`flex min-h-11 shrink-0 items-center justify-center rounded-full px-4 text-[15px] font-extrabold tabular-nums text-white transition active:translate-y-[2px] ${busy ? "cursor-wait opacity-70" : ""} ${FOCUS}`}
                  style={{ background: colors.accent, boxShadow: `0 4px 0 ${colors.accentDark}` }}
                >
                  {mine ? "확인 중…" : price}
                </button>
              ) : (
                <span className="text-[15px] font-extrabold tabular-nums" style={{ color: colors.accentDark }}>
                  {price}
                </span>
              )}
            </li>
          );
        })}
      </ul>

      {phase.kind === "done" && (
        <div role="status" className="mt-2 flex flex-col gap-3 text-center">
          <p className="break-keep text-[15px] font-extrabold text-neutral-800">
            {phase.credits > 0 ? `${creditsText(phase.credits)}이 들어왔어요!` : "결제가 끝났어요!"}
            {phase.left !== null && (
              <span className="block text-[13px] font-semibold text-neutral-600">내 크레딧은 이제 {creditsText(phase.left)}이에요.</span>
            )}
          </p>
          <SoftLink href="/create">동화 만들러 가기</SoftLink>
        </div>
      )}
      {phase.kind === "error" && (
        <p role="alert" className="mt-1 break-keep text-center text-[13px] font-bold leading-relaxed text-rose-700">
          {phase.message}
        </p>
      )}

      {status === null && <p className={NOTE}>구글 플레이 결제를 확인하고 있어요.</p>}
      {status?.kind === "login" && (
        <div className="mt-2 flex flex-col gap-2">
          <BigLink href="/login" colors={colors}>
            로그인하고 크레딧 사기
          </BigLink>
          <p className={NOTE}>크레딧은 로그인한 계정에 들어가요. 로그인한 뒤 이 화면으로 다시 와 주세요.</p>
        </div>
      )}
      {ready && anyBuyable && <p className={NOTE}>구글 플레이로 한 번만 결제돼요 · 자동 결제가 아니에요</p>}
      {(status?.kind === "unavailable" || (ready && !anyBuyable)) && (
        <>
          <p className={NOTE}>지금은 이 앱에서 크레딧을 살 수 없어요. 앱을 최신 버전으로 업데이트한 뒤 다시 열어 주세요.</p>
          <p className="break-all text-center text-[10px] font-medium leading-snug text-neutral-400">
            확인 코드: {status?.kind === "unavailable" ? status.reason : "no-item credit"}
          </p>
        </>
      )}
    </div>
  );
}
