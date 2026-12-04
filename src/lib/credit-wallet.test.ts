import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { EMPTY_WALLET, canBuyBook, canBuyDraw, creditCostsOf, expiringSoon, walletFromRows, walletNote } from "./credit-wallet.ts";
import { CREDIT_VALID_MONTHS, DEFAULT_CREDIT_COSTS } from "./plans.ts";

const NOW = Date.parse("2026-12-04T03:00:00Z");
const day = (n: number) => new Date(NOW + n * 86_400_000).toISOString();

describe("산 크레딧 주머니", () => {
  it("끝났거나 막힌 묶음은 세지 않고, 먼저 끝나는 것부터", () => {
    const w = walletFromRows(
      [
        { left_credits: 105, expires_at: day(300), revoked_at: null },
        { left_credits: 30, expires_at: day(20), revoked_at: null },
        { left_credits: 50, expires_at: day(-1), revoked_at: null },
        { left_credits: 50, expires_at: day(100), revoked_at: day(-2) },
        { left_credits: 0, expires_at: day(100), revoked_at: null },
        null,
        { left_credits: "x", expires_at: 3 },
      ],
      {},
      NOW,
    );
    assert.equal(w.left, 135);
    assert.deepEqual(w.lots.map((l) => l.left), [30, 105]);
    assert.deepEqual(w.costs, { book: 50, character: 20, draw: 5 });
  });
  it("모양이 다른 답은 빈 주머니", () => {
    assert.equal(walletFromRows(null, null, NOW).left, 0);
    assert.equal(walletFromRows("x", 3, NOW).left, 0);
    assert.equal(EMPTY_WALLET.left, 0);
  });
  it("동화 1권·그리기를 할 수 있나 — 모자라거나 값이 0이면 못 쓴다", () => {
    const w = (left: number, costs = creditCostsOf({})) => ({ left, lots: [{ left, expiresAt: day(300) }], costs });
    assert.equal(canBuyBook(w(50)), true);
    assert.equal(canBuyBook(w(49)), false);
    assert.equal(canBuyBook(w(500, { book: 0, character: 20, draw: 5 })), false);
    assert.equal(canBuyDraw(w(5)), true);
    assert.equal(canBuyDraw(w(4)), false);
  });
  it("30일 안에 사라지는 것을 먼저 알린다", () => {
    const rows = [
      { left_credits: 30, expires_at: day(20) },
      { left_credits: 10, expires_at: day(29) },
      { left_credits: 105, expires_at: day(300) },
    ];
    const w = walletFromRows(rows, {}, NOW);
    assert.deepEqual(expiringSoon(w, NOW), { credits: 40, at: day(20) });
    assert.match(walletNote(w, NOW) ?? "", /^40크레딧이 곧 사라져요/);
    const late = walletFromRows([rows[2]], {}, NOW);
    assert.equal(expiringSoon(late, NOW), null);
    assert.match(walletNote(late, NOW) ?? "", /까지 쓸 수 있어요$/);
    assert.equal(walletNote(EMPTY_WALLET, NOW), null);
  });
});

describe("DB(22번 SQL)와 같은 값", () => {
  const sql = readFileSync(new URL("../../supabase-credit-packs.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  it("쓰는 값 기본", () => {
    const c = DEFAULT_CREDIT_COSTS;
    assert.ok(sql.includes(`= (${c.book}, ${c.character}, ${c.draw}) as "쓰는_값_기본"`));
  });
  it("쓸 수 있는 기간(달)", () => {
    assert.ok(sql.includes(`interval '${CREDIT_VALID_MONTHS} months'`));
  });
});
