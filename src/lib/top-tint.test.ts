import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { alphaIn, averageRgb, coverTopCrop, hexOf, stripHeight } from "./top-tint.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("화면 맨 위 색 — 크롬 158 이 앱 위쪽에 남기는 띠가 검게 보이지 않게(2026-12-04)", () => {
  it("세로 화면에 꽉 채운 가로 그림 — 가운데만 보이고, 맨 위 줄부터 잰다", () => {
    // 1200×896 그림을 384×792 화면에 cover → 높이에 맞춰 커지고 좌우가 잘린다
    const c = coverTopCrop({ left: 0, top: 0, width: 384, height: 792 }, 1200, 896, 384, 6);
    assert.ok(c);
    const scale = 792 / 896;
    assert.ok(Math.abs(c.sw - 384 / scale) < 0.01);
    assert.ok(Math.abs(c.sx - (1200 - 384 / scale) / 2) < 0.01, "좌우 가운데");
    assert.equal(c.sy, 0);
    assert.ok(Math.abs(c.sh - 6 / scale) < 0.01);
  });
  it("가로 화면 — 위아래가 잘리면 보이는 자리부터 잰다", () => {
    const c = coverTopCrop({ left: 0, top: 0, width: 1280, height: 600 }, 1200, 896, 1280, 6);
    assert.ok(c);
    const scale = 1280 / 1200;
    assert.ok(Math.abs(c.sy - (896 - 600 / scale) / 2) < 0.01);
    assert.equal(c.sx, 0);
  });
  it("화면 위로 밀려 올라간 그림은 보이는 자리부터, 화면 맨 위에 없는 그림은 재지 않는다", () => {
    const c = coverTopCrop({ left: 0, top: -100, width: 400, height: 400 }, 400, 400, 400, 6);
    assert.ok(c);
    assert.equal(c.sy, 100);
    assert.equal(coverTopCrop({ left: 0, top: 50, width: 400, height: 400 }, 400, 400, 400, 6), null);
    assert.equal(coverTopCrop({ left: 0, top: 0, width: 400, height: 400 }, 0, 0, 400), null, "아직 안 온 그림");
  });
  it("평균 — 투명한 화소는 빼고, 다 투명하면 모름", () => {
    assert.deepEqual(averageRgb([0, 0, 0, 255, 200, 100, 50, 255]), [100, 50, 25]);
    assert.deepEqual(averageRgb([10, 20, 30, 255, 250, 250, 250, 0]), [10, 20, 30]);
    assert.equal(averageRgb([1, 2, 3, 0]), null);
  });
  it("색 적기", () => {
    assert.equal(hexOf([10, 10, 10]), "#0a0a0a");
    assert.equal(hexOf([184, 236, 250]), "#b8ecfa");
    assert.equal(hexOf([300, -5, 12.6]), "#ff000d");
  });
  it("투명도 — 크롬이 주는 여러 적는 법", () => {
    for (const s of ["", "transparent", "rgba(0, 0, 0, 0)", "oklab(0.999 0.00004 0.00002 / 0)", "color(srgb 1 1 1 / 0)"]) assert.equal(alphaIn(s), 0, s);
    for (const s of ["#b3eefe", "rgb(0, 0, 0)", "lab(2.75381 0 0)", "oklch(0.145 0 0)"]) assert.equal(alphaIn(s), 1, s);
    assert.equal(alphaIn("rgba(0, 0, 0, 0.45)"), 0.45);
    assert.equal(alphaIn("oklab(1 0 0 / 0.25)"), 0.25);
    assert.equal(alphaIn("lab(100 0 0 / 0.5)"), 0.5);
  });
  it("띠 높이 — 화면과 페이지 높이의 차이, 화면 나누기는 띠가 아니다", () => {
    assert.equal(stripHeight(832, 792), 40, "갤럭시 S24 울트라 149px");
    assert.equal(stripHeight(833, 833), 0);
    assert.equal(stripHeight(833, 832), 0, "반올림 차이");
    assert.equal(stripHeight(832, 400), 0, "화면 나누기");
    assert.equal(stripHeight(384, 360), 24, "가로");
  });
});

describe("띠 색 맞추기는 안드로이드 앱 안에서만", () => {
  const src = read("../components/TopTint.tsx");
  it("웹에서는 돌지 않는다", () => {
    assert.ok(src.includes('if (shell !== "android") return;'));
    assert.ok(read("../app/layout.tsx").includes("<TopTint />"));
  });
  it("스스로 바꾼 theme-color 에 다시 돌지 않는다 — content 는 지켜보지 않는다", () => {
    assert.ok(src.includes('attributeFilter: ["class", "src", "data-app-intro"]'));
  });
  it("다른 서버 그림은 읽지 않는다 — 한 번 읽으면 캔버스가 잠겨 그 뒤로 아무 색도 못 읽는다", () => {
    const origin = src.indexOf(".origin !== location.origin");
    assert.ok(origin > 0 && origin < src.indexOf("ctx.drawImage"));
  });
  it("body 바탕은 화면 전체에 칠해진다 — 배경 그림보다 위로 보지 않는다", () => {
    assert.ok(src.includes("if (el === document.body || el === document.documentElement) continue;"));
  });
  it("색을 읽을 수 없는 화면(밤하늘 그러데이션·다른 서버 쪽 그림)은 맨 위 색을 적어 둔다", () => {
    assert.ok(/intro-sky absolute inset-0" data-top-tint="#[0-9a-f]{6}"/.test(read("../components/AppIntro.tsx")));
    assert.ok(/data-top-tint="#[0-9a-f]{6}"/.test(read("../components/BookViewer.tsx")));
  });
  it("동화 보기는 겹친 쪽을 훑지 않는다 — 낭독 글자가 바뀔 때마다 무거워진다", () => {
    assert.ok(read("../components/BookViewer.tsx").includes('data-top-tint-full=""'));
    const quick = src.indexOf("[data-top-tint-full]");
    assert.ok(quick > 0 && quick < src.indexOf("document.elementsFromPoint("));
  });
  it("배경을 잇는 막은 눌리지 않고, 글·단추보다 아래, 웹에는 없다", () => {
    assert.ok(src.includes('return shell === "android" ? ('));
    assert.ok(/className="pointer-events-none fixed inset-x-0 top-0 -z-10 /.test(src));
  });
});
