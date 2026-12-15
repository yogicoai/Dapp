"use client";

/**
 * 구글 플레이로 산 가족 패스를 서버가 다시 맞추게 한다(lib/google-play-client syncPlaySoon) — 앱을 연 뒤 첫 화면,
 * 그 뒤로는 화면을 옮길 때 10분에 한 번. 다음 달 자동 결제·해지·환불과 연간 패스의 새 달 몫이 여기서 들어온다
 * (구글이 우리에게 따로 알려 주지 않는 동안의 길). 화면에 아무것도 그리지 않는다.
 */
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { listenAppleUpdates, syncAppleSoon } from "@/lib/app-store-client";
import { syncPlaySoon } from "@/lib/google-play-client";

/** 애플 결제(아이폰 앱, 2026-12-14)도 같은 때 맞춘다 — 아이폰에서 산 회원이 웹·안드로이드로 와도 갱신이 들어오게 */
export function BillingSync() {
  const pathname = usePathname();
  useEffect(() => {
    void syncPlaySoon();
    void syncAppleSoon();
  }, [pathname]);
  // 아이폰 앱이 '거래가 적혔다'고 알리면 곧바로 반영(앱 밖에서는 아무것도 안 한다)
  useEffect(() => listenAppleUpdates(), []);
  return null;
}
