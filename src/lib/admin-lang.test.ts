import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isLangSplit, keepLangRows, parseAdminLang, withAdminLang } from "./admin-lang.ts";
import { ENGLISH_BOOKS } from "./english-books.ts";

describe("관리실 한국·영어 보기", () => {
  it("모르는 값은 모두 한국", () => {
    for (const v of [null, undefined, "", "EN", "us", 1]) assert.equal(parseAdminLang(v), "ko");
    assert.equal(parseAdminLang("en"), "en");
  });
  it("주소에는 영어일 때만 붙는다", () => {
    assert.equal(withAdminLang("/a", "ko"), "/a");
    assert.equal(withAdminLang("/a", "en"), "/a?lang=en");
    assert.equal(withAdminLang("/a?mine=1", "en"), "/a?mine=1&lang=en");
  });
  it("주인으로 가르고, 두 보기를 합치면 전체다(주인 모르는 줄은 한국)", () => {
    const rows = [{ o: "A" }, { o: "b" }, { o: null }];
    const en = new Set(["a"]);
    assert.deepEqual(keepLangRows(rows, (r) => r.o, en, "en"), [{ o: "A" }]);
    assert.deepEqual(keepLangRows(rows, (r) => r.o, en, "ko"), [{ o: "b" }, { o: null }]);
  });
  it("아직 나누지 않은 화면을 나눴다고 하지 않는다", () => {
    assert.equal(isLangSplit("members"), true);
    assert.equal(isLangSplit("billing"), false);
    assert.equal(isLangSplit(null), false);
  });
  it("영어 책은 한국어 책과 쪽수가 같다", () => {
    const ko = JSON.parse(readFileSync(new URL("../data/classic-books.json", import.meta.url), "utf8")) as { id: string; title: string; pages: unknown[] }[];
    for (const b of ENGLISH_BOOKS) {
      const k = ko.find((x) => x.id === b.id);
      assert.ok(k, b.id);
      assert.equal(k.pages.length, b.pages, b.id);
      assert.equal(k.title, b.titleKo);
    }
  });
});
