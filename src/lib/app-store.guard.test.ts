/**
 * 애플 결제 길 안전장치 — 원문 검사(2026-12-14 아이폰 앱 애플 결제, 설계 d · docs/ios-bridge.md 3절).
 *
 *  A1 화면 쪽(애플 결제 단추·화면 도우미·앱 다리)은 우리 서버의 반영 경로(sync)만 부른다. 산 거래(JWS)는 앱이 서버로 바로 보내고
 *     웹은 만지지도 저장하지도 않는다. 비밀 값·서버 것(node:crypto)에 닿지 않는다. 값 글은 앱이 준 displayPrice 만.
 *  A2 적기 경로(verify·notifications)는 로그인 없이 익명 연결로 app_store_record 만 부른다 — 이용권을 주는 길에 닿지 않는다.
 *     반영 경로(sync)는 로그인한 회원(callerOf)의 권한 그대로, 적힌 거래의 애플 서명을 다시 확인한 뒤에만. 서비스 키는 어디에도 없다.
 *  A3 23번 SQL — 적기 함수는 열쇠가 맞아야 돌고 거래 표에만 쓴다. 읽기·반영 함수는 열쇠 + 로그인한 회원 자신(auth.uid())의 거래에만.
 *  A4 요금제 화면은 아이폰 앱 안에서만 애플 결제 단추를 그린다 — 결제 창 앞에 어른 확인, 구독 안내·약관 링크(3.1.2)·구입 복원(3.1.1).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const SRC = new URL("../", import.meta.url); // src/
const read = (rel: string) => readFileSync(new URL(rel, SRC), "utf8").replace(/\r\n/g, "\n");
/** 주석을 뺀 코드 — 설명 글에 'JWS' 같은 말이 있어도 코드만 본다 */
const codeOf = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const CLIENT_FILES = ["components/billing/AppleBuy.tsx", "lib/app-store-client.ts", "lib/ios-bridge.ts"];
const RECORD_ROUTES = ["app/api/billing/apple/verify/route.ts", "app/api/billing/apple/notifications/route.ts"];
const SYNC_ROUTE = "app/api/billing/apple/sync/route.ts";
const SERVER_FILES = [
  ...RECORD_ROUTES,
  SYNC_ROUTE,
  "lib/app-store-server.ts",
  "lib/app-store-env.ts",
  "lib/app-store.ts",
  "lib/apple-jws.ts",
];
/** 화면 묶음에 들이면 안 되는 서버 파일(node:crypto·서버 열쇠) */
const SERVER_ONLY =
  /from\s+["'](?:@\/lib\/|\.\/)(?:app-store|app-store-server|app-store-env|apple-jws|google-play|google-play-server|google-play-env)(?:\.ts)?["']/;

/** export 된 함수 하나의 본문(다음 export 앞까지) */
function exported(src: string, name: string): string {
  const m = new RegExp(`export (?:async )?function ${name}\\(`).exec(src);
  assert.ok(m, `${name} 가 없다`);
  const next = src.indexOf("\nexport ", m.index + 1);
  return src.slice(m.index, next < 0 ? undefined : next);
}

describe("A0 파일이 제자리에 있다", () => {
  it("화면·서버 파일과 23번 SQL", () => {
    for (const f of [...CLIENT_FILES, ...SERVER_FILES, "lib/google-play-products.ts", "../supabase-app-store.sql"]) {
      assert.ok(existsSync(new URL(f, SRC)), f);
    }
  });
});

describe("A1 화면 쪽은 반영 경로(sync)만 부르고, 거래 서명·비밀·서버 것에 닿지 않는다", () => {
  for (const f of CLIENT_FILES) {
    it(f, () => {
      const src = read(f);
      const code = codeOf(src);
      const paths = [...code.matchAll(/["'`](\/api\/[^"'`]*)["'`]/g)].map((m) => m[1]);
      for (const p of paths) assert.equal(p, "/api/billing/apple/sync", `${f}: 모르는 경로 ${p}`);
      for (const w of ["SERVICE_ROLE", "service_role", "billingServerKey", "node:crypto", "localStorage", ".rpc(", "process.env"]) {
        assert.ok(!src.includes(w), `${f}: 금지 글자 "${w}"`);
      }
      assert.ok(!/jws|signedTransaction|signedPayload/i.test(code), `${f}: 화면이 거래 서명(JWS)을 만진다`);
      assert.ok(!SERVER_ONLY.test(src), `${f}: 서버 파일을 가져온다`);
      for (const n of ["app_store_record", "app_store_apply_", "app_store_my_transactions"]) {
        assert.ok(!src.includes(n), `${f}: DB 함수 ${n} 는 서버만`);
      }
    });
  }

  it("사기·구입 복원은 로그인한 회원 id 를 appAccountToken 으로 — 로그인 세션에서 꺼낸 값", () => {
    const src = read("lib/app-store-client.ts");
    const buy = exported(src, "buyOnApple");
    assert.match(buy, /const uid = await currentUid\(\);\s*\n\s*if \(!uid\) return fail\([\s\S]*ios\.postMessage\(\{ type: "purchase", productId, appAccountToken: uid \}\);/);
    const restore = exported(src, "restoreOnApple");
    assert.match(restore, /const uid = await currentUid\(\);\s*\n\s*if \(!uid\) return [\s\S]*ios\.postMessage\(\{ type: "restore", appAccountToken: uid \}\);/);
    // 다리에 보내는 것은 약속한 네 가지뿐
    const types = [...src.matchAll(/postMessage\(\{ type: "([a-zA-Z]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(types, ["manageSubscriptions", "products", "purchase", "restore"]);
  });

  it("값 글은 앱이 준 displayPrice 만(3-1) — 화면이 값을 지어내지 않는다", () => {
    assert.match(read("lib/app-store-client.ts"), /prices: Object\.fromEntries\(found\.products\.map\(\(p\) => \[p\.productId, p\.displayPrice\]\)\)/);
    const buy = read("components/billing/AppleBuy.tsx");
    assert.match(buy, /const price = status\.prices\[product\];/);
    assert.match(buy, /const price = product \? ready\?\.prices\[product\] : undefined;/);
  });

  it("sessionStorage 에는 동기화 표시(회원 id|시각|만료)만", () => {
    const src = read("lib/app-store-client.ts");
    const writes = [...src.matchAll(/sessionStorage\.setItem\(([^)]*)\)/g)].map((m) => m[1]);
    assert.deepEqual(writes, ['SYNC_KEY, `${s.uid}|${s.at}|${s.until ?? ""}`']);
  });

  it("책장·만들기 화면이 읽기 전에 애플 동기화도 기다린다 · 화면을 옮길 때·앱이 알릴 때 맞춘다", () => {
    assert.match(read("lib/app-store-client.ts"), /registerPlaySync\(\(\) => syncAppleSoon\(\)\);/);
    const gate = read("lib/billing-sync-gate.ts");
    assert.match(gate, /const runSyncs = new Set<\(\) => Promise<void>>\(\);/);
    assert.match(gate, /runSyncs\.add\(fn\);/);
    assert.match(gate, /Promise\.all\(\[\.\.\.runSyncs\]\.map\(\(run\) => run\(\)\.catch\(\(\) => \{\}\)\)\)/);
    const sync = read("components/BillingSync.tsx");
    assert.match(sync, /void syncPlaySoon\(\);\s*\n\s*void syncAppleSoon\(\);/);
    assert.match(sync, /useEffect\(\(\) => listenAppleUpdates\(\), \[\]\);/);
  });
});

describe("A2 적기 경로는 로그인 없이 적기만, 반영 경로는 회원 권한 그대로 — 서비스 키 없음", () => {
  for (const f of SERVER_FILES) {
    it(`${f} — 서비스 키·새 DB 연결 없음`, () => {
      const src = read(f);
      assert.ok(!/SERVICE_ROLE|service_role/.test(src), `${f}: 서비스 키`);
      if (f !== "lib/app-store-env.ts") assert.ok(!/createClient\(/.test(src), `${f}: 새 DB 연결`);
    });
  }

  it("익명 연결은 세션을 남기지 않는 익명 키로 하나만", () => {
    const env = read("lib/app-store-env.ts");
    assert.equal([...env.matchAll(/createClient\(/g)].length, 1);
    assert.match(env, /createClient\(url, anon, \{ auth: \{ persistSession: false, autoRefreshToken: false \} \}\)/);
    assert.match(env, /const anon = process\.env\.NEXT_PUBLIC_SUPABASE_ANON_KEY;/);
  });

  for (const f of RECORD_ROUTES) {
    it(`${f} — 로그인 없이 적기만(이용권을 주는 길에 닿지 않는다) · 거래를 로그에 남기지 않는다`, () => {
      const src = read(f);
      assert.match(src, /const db = anonBillingDb\(\);/);
      assert.match(src, /await recordApple(?:Transaction|Notification)\(db, /);
      for (const w of ["callerOf", "syncAppStore", "applyAppleJob", "app_store_apply_", "console."]) {
        assert.ok(!src.includes(w), `${f}: "${w}"`);
      }
    });
  }

  it("verify 는 늘 200 — 앱은 200 일 때만 답을 읽고, finish 가 true 일 때만 거래를 끝낸다", () => {
    const src = read("app/api/billing/apple/verify/route.ts");
    assert.ok(!/status:/.test(src), "verify 가 200 이 아닌 코드로 답한다");
    assert.match(src, /NextResponse\.json\(\{ ok: a\.ok, finish: a\.finish/);
    assert.match(src, /NextResponse\.json\(\{ ok: false, finish: false, code: "not-ready" \}\)/);
  });

  it("sync 는 로그인 확인부터, 회원 권한(caller.db)으로", () => {
    const src = read(SYNC_ROUTE);
    assert.match(src, /const caller = await callerOf\(request\);\s*\n\s*if \(!caller\)/);
    assert.match(src, /syncAppStore\(caller\.db, deps\)/);
    for (const w of ["anonBillingDb", "recordApple"]) assert.ok(!src.includes(w), `${SYNC_ROUTE}: "${w}"`);
  });

  it("적는 함수(recordApple*)는 app_store_record 만 부른다", () => {
    const src = read("lib/app-store-server.ts");
    const rec = exported(src, "recordAppleTransaction") + exported(src, "recordAppleNotification");
    assert.deepEqual([...rec.matchAll(/\.rpc\(/g)].length, 1);
    assert.match(rec, /\.rpc\("app_store_record", \{/);
    assert.ok(!rec.includes("app_store_apply_"));
  });

  it("반영 함수는 적힌 거래의 애플 서명을 다시 확인하고, 내용이 적힌 줄과 같을 때만 반영 함수(app_store_apply_*)를 부른다", () => {
    const src = read("lib/app-store-server.ts");
    const apply = exported(src, "applyAppleJob");
    assert.match(apply, /payload = verifyAppleJws\(row\.jws, \{ roots: deps\.roots, now \}\);/);
    for (const w of ["t.transactionId !== row.transaction_id", "t.originalTransactionId !== row.original_transaction_id", "t.productId !== row.product_id", "t.bundleId !== APP_STORE_BUNDLE_ID"]) {
      assert.ok(apply.includes(w), w);
    }
    const fns = [...apply.matchAll(/fn = "([a-z_]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(fns, ["app_store_apply_credits", "app_store_apply_product", "app_store_apply_subscription"]);
    const sync = exported(src, "syncAppStore");
    assert.match(sync, /db\.rpc\("app_store_my_transactions", \{ p_key: deps\.key \}\)/);
    assert.match(sync, /await applyAppleJob\(db, job, deps, now\)/);
  });
});

describe("A3 23번 SQL — 적기는 열쇠 + 거래 표만, 읽기·반영은 열쇠 + 로그인한 회원 자신에게만", () => {
  const sql = readFileSync(new URL("../supabase-app-store.sql", SRC), "utf8").replace(/\r\n/g, "\n");
  const fn = (name: string) => {
    const start = sql.indexOf(`create or replace function public.${name}(`);
    assert.ok(start >= 0, `${name} 가 없다`);
    const end = sql.indexOf("end; $$;", start);
    return { body: sql.slice(start, end), after: sql.slice(end, end + 500) };
  };
  const KEY_CHECK = /if not public\.billing_server_ok\(p_key\) then\s*\n\s*raise exception '권한이 없습니다\.' using errcode = '42501';/;

  it("거래 표는 앱 역할이 바로 못 읽고 못 쓴다(정책 없음)", () => {
    assert.match(sql, /alter table public\.app_store_transactions enable row level security;/);
    assert.match(sql, /revoke all on public\.app_store_transactions from anon, authenticated;/);
    assert.ok(!/create policy[^;]*on public\.app_store_transactions/i.test(sql));
    assert.ok(!/grant [^;]* on public\.app_store_transactions/i.test(sql));
  });

  it("app_store_record — 열쇠가 맞아야 돌고, 거래 표에만 쓴다(이용권을 주지 않는다) · 로그인 없이 부르니 anon 에 연다", () => {
    const f = fn("app_store_record");
    assert.match(f.body, KEY_CHECK);
    const writes = [...f.body.matchAll(/\b(?:insert into|update|delete from)\s+public\.([a-z_]+)/g)].map((m) => m[1]);
    assert.ok(writes.length >= 2);
    for (const t of writes) assert.equal(t, "app_store_transactions");
    assert.ok(!/auth\.uid\(\)/.test(f.body), "적기는 부른 사람과 상관없다");
    assert.match(f.after, /grant execute on function public\.app_store_record\([^)]*\)\s*\n\s*to anon, authenticated;/);
    // 옛 모양(p_hint 없는 10칸)은 지운다 — 이름으로 고르는 PostgREST 가 헷갈리지 않게
    assert.match(sql, /drop function if exists public\.app_store_record\(text, uuid, text, text, text, text, timestamptz, timestamptz, timestamptz, text\);/);
  });

  it("읽기·반영 함수 — 열쇠 + 로그인한 회원만(비회원 anon 은 못 부름)", () => {
    for (const name of ["app_store_my_transactions", "app_store_apply_subscription", "app_store_apply_product", "app_store_apply_credits"]) {
      const f = fn(name);
      assert.match(f.body, KEY_CHECK, name);
      assert.match(f.body, /auth\.uid\(\)/, name);
      assert.match(f.after, /from public, anon;/, name);
      assert.ok(!/to anon/.test(f.after), `${name}: anon 에 열림`);
      assert.match(f.after, /to authenticated;/, name);
    }
  });

  it("반영 함수는 부른 회원의 거래에만 — 로그인 없으면 멈추고, 주인이 다르면 주지 않는다", () => {
    for (const name of ["app_store_apply_subscription", "app_store_apply_product", "app_store_apply_credits"]) {
      const { body } = fn(name);
      assert.match(body, /v_uid\s+uuid := auth\.uid\(\);/, name);
      assert.match(body, /if v_uid is null then\s*\n\s*raise exception '로그인이 필요합니다\.' using errcode = '42501';/, name);
      assert.match(body, /if t\.owner is distinct from v_uid then\s*\n\s*return json_build_object\('ok', false, 'reason', 'other_owner'\);/, name);
    }
    const mine = fn("app_store_my_transactions").body;
    assert.equal([...mine.matchAll(/where x\.owner = auth\.uid\(\)/g)].length, 2);
  });

  it("이번 달 몫 기록(pass_grants)이 애플도 받는다", () => {
    assert.match(sql, /add constraint pass_grants_source_check check \(source in \('google_play','app_store'\)\);/);
  });
});

describe("A4 요금제 화면은 아이폰 앱 안에서만 애플 결제 단추를 그린다", () => {
  const plans = read("components/pay/PlansView.tsx");
  it("단추 둘(가족 패스 · 스타트팩), 둘 다 inIos 갈래 안 · 크레딧도 inIos 갈래 안", () => {
    assert.equal([...plans.matchAll(/<AppleBuy\b/g)].length, 2);
    const inIos = /\) : inIos \? \(\s*<div className="mt-5">\s*(?:\{\/\*[\s\S]*?\*\/\}\s*)?<AppleBuy/g;
    assert.equal([...plans.matchAll(inIos)].length, 2);
    assert.equal([...plans.matchAll(/<AppleCredits\b/g)].length, 1);
    assert.match(plans, /\) : inIos \? \(\s*<AppleCredits packs=\{offer\.creditPacks\} \/>\s*\) : \(/);
    assert.match(plans, /const inIos = shell === "ios";/);
  });

  it("가족 패스 단추 바로 아래에 구독 안내(3.1.2)와 구입 복원(3.1.1)", () => {
    assert.match(plans, /<AppleBuy\s+key=\{period\}[\s\S]*?\/>\s*<AppleSubscriptionInfo \/>\s*<div className="mt-2">\s*<AppleRestore \/>/);
    const info = exported(read("components/billing/AppleBuy.tsx"), "AppleSubscriptionInfo");
    for (const s of ['href="/terms"', 'href="/privacy"', "자동 갱신", "24시간", "구독"]) assert.ok(info.includes(s), s);
  });

  it("결제 창 앞에는 어른 확인 — 맞혀야 결제 창(가족 패스·스타트팩·크레딧 모두)", () => {
    const src = read("components/billing/AppleBuy.tsx");
    assert.match(src, /onClick=\{\(\) => \{\s*if \(!busy\) setQuestion\(newParentQuestion\(\)\);/);
    assert.match(src, /<ParentCheck[\s\S]*?onPass=\{\(\) => \{\s*setQuestion\(null\);\s*void buy\(\);/);
    assert.match(src, /onClick=\{\(\) => \{\s*if \(!busy\) setAsk\(\{ product, credits: p\.credits, question: newParentQuestion\(\) \}\);/);
    assert.match(src, /<ParentCheck[\s\S]*?onPass=\{\(\) => \{\s*const \{ product, credits \} = ask;\s*setAsk\(null\);\s*void buy\(product, credits\);/);
    assert.equal([...src.matchAll(/\bbuyOnApple\(/g)].length, 2);
    assert.ok(!/onClick=\{(?:\(\) => )?(?:void )?buy\b/.test(src), "단추가 바로 결제 창을 열면 안 된다");
    // 카드의 흐림 효과가 fixed 창을 가둔다 — 어른 확인 창은 body 에
    assert.equal([...src.matchAll(/createPortal\(\s*<ParentCheck[\s\S]*?\/>,\s*document\.body,\s*\)/g)].length, 2);
  });

  it("'내 결제·구독'(아이폰 앱 안)은 애플 구독 카드 — 구독 관리·구입 복원", () => {
    const billing = read("components/pay/BillingDemo.tsx");
    assert.match(billing, /if \(shell === "ios"\) \{[\s\S]*?<AppleManageCard \/>/);
    const card = exported(read("components/billing/AppleBuy.tsx"), "AppleManageCard");
    assert.ok(card.includes("<ManageButton />") && card.includes("<AppleRestore />"));
  });
});
