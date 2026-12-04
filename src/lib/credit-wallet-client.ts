/**
 * 고객 화면이 '내 크레딧'을 읽는다 — 본인 묶음만 보인다(RLS). 셈은 lib/credit-wallet.
 * 로그인 전이거나 표가 없거나(22번 SQL 전) 못 읽으면 빈 주머니 — 크레딧은 그대로 남고, 쓰는 건 서버가 정한다.
 * 구글로 산 회원이면 읽기 전에 결제 동기화(확인이 늦은 구매)를 잠깐 기다린다(lib/billing-sync-gate).
 */
import { settlePlaySync } from "./billing-sync-gate";
import { EMPTY_WALLET, walletFromRows, type CreditWallet } from "./credit-wallet";
import { currentUid, getSupabase } from "./supabase";

/**
 * 못 읽었으면 null — 화면 위쪽 잔액처럼 이미 그려진 수를 0으로 덮으면 안 되는 곳이 쓴다.
 * settle=false 면 결제 동기화를 기다리지 않고 지금 기록을 바로 읽는다(동기화가 끝나면 화면이 다시 읽는다).
 */
export async function readCreditWallet({ settle = true }: { settle?: boolean } = {}): Promise<CreditWallet | null> {
  const uid = await currentUid();
  const sb = getSupabase();
  if (!uid || !sb) return null;
  if (settle) await settlePlaySync(uid);
  try {
    const [lots, costs] = await Promise.all([
      sb.from("credit_lots").select("left_credits,expires_at,revoked_at").eq("owner", uid).gt("left_credits", 0).order("expires_at").limit(200),
      sb.from("app_offer_settings").select("credit_costs").eq("id", 1).maybeSingle(),
    ]);
    if (lots.error) return null;
    return walletFromRows(lots.data, costs.error ? {} : (costs.data as { credit_costs?: unknown } | null)?.credit_costs, Date.now());
  } catch {
    return null;
  }
}

export async function loadCreditWallet(): Promise<CreditWallet> {
  return (await readCreditWallet()) ?? EMPTY_WALLET;
}
