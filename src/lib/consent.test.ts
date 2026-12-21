import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { AI_RECIPIENTS, allAgreed, CONSENT_ITEMS, CONSENT_VERSION, consentExempt, docsLive, NO_CHECKS, needsConsent, setAll } from "./consent.ts";
import { PHOTO_AI_NOTE } from "./family-photo.ts";
import { LEGAL_DRAFT_EFFECTIVE, LEGAL_DRAFTS } from "./legal-drafts.ts";

describe("약관 동의 화면 — 누구에게·언제", () => {
  it("필수 네 가지를 모두 체크해야 시작한다 · '모두 동의'는 넷을 한꺼번에", () => {
    assert.equal(allAgreed(NO_CHECKS), false);
    assert.equal(allAgreed({ age14: true, terms: true }), false);
    assert.equal(allAgreed({ age14: true, terms: true, privacy: true }), false, "AI 회사로 보내기에 동의하지 않으면 시작하지 않는다");
    assert.equal(allAgreed(setAll(true)), true);
    assert.equal(allAgreed(setAll(false)), false);
  });
  it("지금 판에 동의한 줄이 없거나 판이 다르면 띄운다", () => {
    assert.equal(needsConsent(null), true);
    assert.equal(needsConsent({ version: "2026-01-01" }), true);
    assert.equal(needsConsent({ version: CONSENT_VERSION }), false);
  });
  it("판은 날짜 모양이고(agree_terms) 첫 약관 시행일보다 앞서지 않는다 · 예전 판에 동의한 회원에게 다시 뜬다", () => {
    assert.match(CONSENT_VERSION, /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
    assert.ok(CONSENT_VERSION >= LEGAL_DRAFT_EFFECTIVE);
    assert.equal(needsConsent({ version: "2026-10-19" }), true, "AI 항목이 없던 판");
  });
  it("AI 회사로 보내기 — 회사 이름과 보내는 것을 화면에 적고, 처리방침에도 있는 회사다(애플 5.1.2(i))", () => {
    assert.ok(CONSENT_ITEMS.some((i) => i.key === "ai"));
    const shown = AI_RECIPIENTS.map((r) => `${r.makes} ${r.company} ${r.sends}`).join("\n");
    const policy = LEGAL_DRAFTS.privacy.body;
    for (const [onScreen, inPolicy] of [["Anthropic", "Anthropic"], ["구글", "Google"], ["네오사피엔스", "네오사피엔스"]]) {
      assert.ok(shown.includes(onScreen), onScreen);
      assert.ok(policy.includes(inPolicy), `처리방침: ${inPolicy}`);
    }
    assert.match(AI_RECIPIENTS.find((r) => r.company.startsWith("구글"))?.sends ?? "", /사진/);
    assert.match(PHOTO_AI_NOTE, /구글 AI/);
  });
  it("로그인·약관 세 화면·관리실에서는 띄우지 않는다", () => {
    for (const p of ["/login", "/terms", "/privacy", "/refund", "/account-deletion", "/admin", "/admin/members/x"]) assert.equal(consentExempt(p), true, p);
    for (const p of ["/", "/create", "/family", "/book/my-1", "/settings", "/administrator"]) assert.equal(consentExempt(p), false, p);
  });
  it("약관과 개인정보처리방침이 둘 다 시행 중이어야 동의를 받는다", () => {
    assert.equal(docsLive({ terms: { ready: true }, privacy: { ready: true } }), true);
    assert.equal(docsLive({ terms: { ready: true }, privacy: { ready: false } }), false);
    assert.equal(docsLive(null), false);
  });
});
