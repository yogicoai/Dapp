import { NextResponse } from "next/server";
import { callerOf } from "@/lib/api-auth";
import { appStoreDepsFromEnv } from "@/lib/app-store-env";
import { syncAppStore } from "@/lib/app-store-server";
import { activePlanKey, isMemberPlanKey } from "@/lib/member-plan";

/**
 * POST /api/billing/apple/sync — 이 회원의 애플 결제를 반영한다(회원 로그인으로).
 *
 * 부르는 곳: 로그인한 회원의 모든 화면(웹·안드로이드·아이폰) — 화면을 옮길 때 10분에 한 번(components/BillingSync —
 * 아이폰에서 산 회원이 웹으로 와도 갱신이 들어오게) · 아이폰 앱에서 사기·구입 복원이 끝난 뒤 · 앱이 갱신을 알렸을 때
 * (purchaseUpdated). 앱·애플 알림이 적어 둔 거래를 다시 확인하고 요금제·이번 달 몫·
 * 스타트팩·크레딧·결제 기록을 맞춘다(lib/app-store-server). 거래 서명은 답에 넣지 않는다.
 * 답: { ready, plan, endsAt, active, starterOwned } — ready=false 면 준비 전(열쇠·SQL 없음).
 */
export async function POST(request: Request) {
  const caller = await callerOf(request);
  if (!caller) return NextResponse.json({ ready: false, error: "로그인이 필요해요." }, { status: 401 });

  const deps = appStoreDepsFromEnv();
  if (!deps) return NextResponse.json({ ready: false });
  const r = await syncAppStore(caller.db, deps);
  if (!r.ok) {
    // 준비 전(SQL·열쇠)이면 ready:false, 그 밖의 오류는 지금 상태만 모르는 것
    return NextResponse.json({ ready: r.code !== "not-ready" }, { status: r.code === "not-ready" ? 200 : 500 });
  }

  const { data } = await caller.db.from("member_plans").select("plan,ends_at").eq("owner", caller.uid).maybeSingle();
  const row = (data ?? null) as { plan: unknown; ends_at: string | null } | null;
  const plan =
    row && isMemberPlanKey(row.plan) ? activePlanKey({ plan: row.plan, endsAt: row.ends_at }, Date.now()) : null;
  return NextResponse.json({
    ready: true,
    plan,
    endsAt: plan ? (row?.ends_at ?? null) : null,
    applied: r.applied,
    active: r.active,
    starterOwned: r.starterOwned,
  });
}
