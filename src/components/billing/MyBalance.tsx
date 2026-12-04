"use client";

/**
 * 화면 위쪽 '내 잔액' — 홈 왼쪽 위 알약 · 설정 계정 칸 · 가족 화면 오른쪽 위(2026-12-04 사장님 "구매한 크레딧이 위쪽 숫자에서 늘고 줄어야").
 *
 * 구글 결제로 산 크레딧이 잔액의 중심이다. 예전 토큰(가족 화면의 '쿠키')은 값의 단위가 달라
 * (동화 1권 = 크레딧 50 또는 토큰 12) 한 숫자로 더하지 않고, 남아 있을 때만 쿠키 그림으로 옆에 둔다.
 *
 * useCreditsLeft: 들어올 때 바로 읽고, 크레딧을 사거나(CREDITS_CHANGED_EVENT) 결제 동기화가 끝나거나(PLAN_REFRESH_EVENT)
 * 열어 둔 화면으로 돌아오면 다시 읽는다. 못 읽으면 앞서 본 수를 그대로 둔다(0으로 덮지 않는다).
 */

import { useEffect, useState } from "react";
import { CookieIcon } from "@/components/family/icons";
import { CREDITS_CHANGED_EVENT, PLAN_REFRESH_EVENT } from "@/lib/billing-sync-gate";
import { balanceView } from "@/lib/credit-wallet";
import { readCreditWallet } from "@/lib/credit-wallet-client";

/** 화면으로 돌아올 때 다시 읽는 간격 — 너무 잦지 않게 */
const REREAD_MS = 15_000;

/** 로그인한 회원의 산 크레딧. 아직 못 읽었으면 null(숫자 대신 '…'). uid 가 없으면(게스트·관리자) 읽지 않는다. */
export function useCreditsLeft(uid: string | null): number | null {
  const [seen, setSeen] = useState<{ uid: string; left: number } | null>(null);

  useEffect(() => {
    if (!uid) return;
    let alive = true;
    let last = 0;
    const read = () => {
      last = Date.now();
      // 결제 동기화를 기다리지 않고 지금 기록부터 — 동기화가 끝나면 PLAN_REFRESH_EVENT 로 다시 읽는다
      void readCreditWallet({ settle: false }).then((w) => {
        if (alive && w) setSeen({ uid, left: w.left });
      });
    };
    const onShow = () => {
      if (document.visibilityState === "visible" && Date.now() - last >= REREAD_MS) read();
    };
    read();
    window.addEventListener(CREDITS_CHANGED_EVENT, read);
    window.addEventListener(PLAN_REFRESH_EVENT, read);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      alive = false;
      window.removeEventListener(CREDITS_CHANGED_EVENT, read);
      window.removeEventListener(PLAN_REFRESH_EVENT, read);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [uid]);

  return seen && seen.uid === uid ? seen.left : null;
}

/** 금색 동전 — 크레딧 */
export function CoinIcon({ size = 14, className = "" }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block shrink-0 rounded-full ${className}`}
      style={{
        width: size,
        height: size,
        background: "radial-gradient(circle at 35% 30%, #ffe08a, #e0a020)",
        boxShadow: "inset 0 0 0 1.5px rgba(255,255,255,.5)",
      }}
    />
  );
}

/**
 * 동전 + 크레딧, 남은 토큰이 있으면 쿠키 + 수. word=false 면 좁은 자리용으로 '크레딧' 글자를 뺀다.
 * 화면 읽기 문구(balanceView.label)는 감싸는 쪽이 붙인다 — 링크면 aria-label, 글자 칸이면 sr-only.
 */
export function BalanceFace({ creditsLeft, tokens, word = true }: { creditsLeft: number | null; tokens: number; word?: boolean }) {
  const v = balanceView(creditsLeft, tokens);
  return (
    <span aria-hidden className="flex items-center gap-2 whitespace-nowrap tabular-nums">
      <span className="flex items-center gap-1">
        <CoinIcon />
        {word && <span className="max-[359px]:hidden">크레딧</span>}
        <span>{v.credits}</span>
      </span>
      {v.tokens && (
        <span className="flex items-center gap-1">
          <CookieIcon size={15} />
          {v.tokens}
        </span>
      )}
    </span>
  );
}
