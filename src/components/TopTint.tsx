"use client";

/**
 * 안드로이드 앱 안에서만 — <meta name="theme-color"> 를 '지금 화면 맨 위 색'으로 맞춘다(2026-12-04).
 * 크롬 158 이 전체화면 앱 위쪽에 띠를 남기고 theme-color 로 칠해(까닭은 lib/top-tint) 카메라 자리가 검은 띠가 됐다.
 * 색을 맞춰 두면 띠가 생겨도 배경이 그대로 이어진 것처럼 보이고, 띠가 없을 때는 theme-color 가 쓰이는 곳이 없어 아무것도 안 바뀐다.
 * 띠가 있을 때는 배경 그림 맨 위도 띠 색에서 그림으로 부드럽게 이어 준다(무늬가 있는 배경에서 경계가 보이지 않게 — 글·단추보다 아래에 깔린다).
 * 크롬이 이 결함을 고치면 이 파일·lib/top-tint·data-top-tint(AppIntro·BookViewer)는 지워도 된다.
 *
 * 맨 위 색을 아는 법: 화면 맨 위 가운데에 겹친 것들을 아래에서 위로 차례로 칠해 본다.
 *  · 나라 배경 그림(object-cover) → 그림에서 맨 위 자리의 평균 색(다른 서버 그림은 읽을 수 없어 건너뛴다)
 *  · 흰 베일·흰 바탕·가림막 → 바탕색(투명도까지)
 *  · data-top-tint="#색" 을 단 것과 그 안 → 적힌 색(그러데이션·다른 서버 그림처럼 읽을 수 없는 바탕)
 *  · body 바탕은 화면 전체(캔버스)에 칠해지므로 늘 맨 아래로 본다.
 */
import { useEffect, useRef } from "react";
import { useAppShell } from "@/lib/app-shell-client";
import { alphaIn, averageRgb, coverTopCrop, hexOf, stripHeight } from "@/lib/top-tint";

const SAMPLE_W = 24;
/** 화면이 바뀐 뒤 이만큼 모았다가 한 번 잰다 */
const SETTLE_MS = 150;
/** 이보다 진하면 그 아래는 안 보인다 */
const SOLID = 0.995;

type Layer = { css: string; alpha: number };

function makeReader(): (() => string | null) | null {
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_W;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const pictures = new Map<string, string>();

  const average = (): [number, number, number] | null => {
    try {
      return averageRgb(ctx.getImageData(0, 0, SAMPLE_W, 1).data);
    } catch {
      return null;
    }
  };

  /** 그림에서 화면 맨 위 자리의 평균 색 — 아직 안 왔거나, 다른 서버 그림이거나, 꽉 채운 그림이 아니면 null */
  const pictureTop = (img: HTMLImageElement): string | null => {
    if (!img.complete || img.naturalWidth === 0) return null;
    const src = img.currentSrc || img.src;
    const fit = getComputedStyle(img).objectFit;
    if (fit !== "cover") return null;
    try {
      if (new URL(src, location.href).origin !== location.origin) return null;
    } catch {
      return null;
    }
    const box = img.getBoundingClientRect();
    const crop = coverTopCrop(box, img.naturalWidth, img.naturalHeight, window.innerWidth);
    if (!crop) return null;
    const key = [src, ...[box.left, box.top, box.width, box.height].map(Math.round)].join("|");
    const known = pictures.get(key);
    if (known) return known;
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, SAMPLE_W, 1);
    try {
      ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, SAMPLE_W, 1);
    } catch {
      return null;
    }
    const rgb = average();
    if (!rgb) return null;
    const hex = hexOf(rgb);
    if (pictures.size > 40) pictures.clear();
    pictures.set(key, hex);
    return hex;
  };

  /** 조상까지 곱한 투명도 — 서서히 나타나는 소개 화면(AppIntro) 때문에 본다 */
  const alphaOf = (el: Element): number => {
    let a = 1;
    for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
      a *= Number(getComputedStyle(e).opacity) || 0;
      if (a < 0.01) return 0;
    }
    return a;
  };

  /** 적어 둔 색(data-top-tint) — 그 안에 있는 것도 이 색으로 본다 */
  const markOf = (el: Element | null) => el?.closest<HTMLElement>("[data-top-tint]") ?? null;

  return () => {
    // 동화 보기는 화면을 꽉 덮고 색도 적혀 있다 — 겹친 쪽 수십 장을 훑으면 낭독 글자가 바뀔 때마다 무겁다
    const full = document.querySelector<HTMLElement>("[data-top-tint-full]");
    if (full?.dataset.topTint) return full.dataset.topTint;

    const x = Math.floor(window.innerWidth / 2);
    const layers: Layer[] = []; // 위 → 아래
    const marked = new Set<Element>();
    for (const el of document.elementsFromPoint(x, 1)) {
      if (el === document.body || el === document.documentElement) continue;
      const mark = markOf(el);
      if (mark && marked.has(mark)) continue;
      if (mark) marked.add(mark);
      const css = mark
        ? (mark.dataset.topTint ?? "")
        : el instanceof HTMLImageElement
          ? pictureTop(el)
          : getComputedStyle(el).backgroundColor;
      const own = css ? alphaIn(css) : 0;
      if (!css || own <= 0) continue;
      const alpha = alphaOf(mark ?? el);
      if (alpha <= 0) continue;
      layers.push({ css, alpha });
      if (own * alpha >= SOLID) break;
    }
    const base = getComputedStyle(document.body).backgroundColor;
    ctx.globalAlpha = 1;
    ctx.fillStyle = alphaIn(base) > 0 ? base : "#ffffff";
    ctx.fillRect(0, 0, SAMPLE_W, 1);
    for (const { css, alpha } of layers.reverse()) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, SAMPLE_W, 1);
    }
    const rgb = average();
    return rgb ? hexOf(rgb) : null;
  };
}

function watchTopTint(fade: HTMLElement | null): () => void {
  const read = makeReader();
  if (!read) return () => {};
  let timer: number | null = null;
  const apply = () => {
    timer = null;
    if (document.hidden) return;
    const hex = read();
    if (!hex) return;
    // 화면을 옮기면 Next 가 다시 쓴다 — 그때마다 다시 맞춘다
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
      if (m.content !== hex) m.content = hex;
    });
    if (!fade) return;
    const strip = stripHeight(window.screen.height, window.innerHeight) > 0;
    const paint = strip ? `linear-gradient(to bottom, ${hex}, transparent)` : "";
    if (fade.dataset.paint !== paint) {
      fade.dataset.paint = paint;
      fade.style.backgroundImage = paint;
    }
  };
  const soon = () => {
    if (timer === null) timer = window.setTimeout(apply, SETTLE_MS);
  };
  // 화면 이동·팝업·나라 바꾸기(그림 주소)·소개 화면 — theme-color 의 content 는 보지 않는다(스스로 바꾼 것에 다시 돌지 않게)
  const changes = new MutationObserver(soon);
  changes.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "src", "data-app-intro"],
  });
  // 그림이 늦게 오거나(load), 서서히 바뀌는 것이 끝났을 때(transitionend)
  const onDoc = ["load", "transitionend", "scroll"] as const;
  onDoc.forEach((t) => document.addEventListener(t, soon, { capture: true, passive: true }));
  window.addEventListener("resize", soon);
  document.addEventListener("visibilitychange", soon);
  soon();
  return () => {
    if (timer !== null) window.clearTimeout(timer);
    changes.disconnect();
    onDoc.forEach((t) => document.removeEventListener(t, soon, { capture: true }));
    window.removeEventListener("resize", soon);
    document.removeEventListener("visibilitychange", soon);
  };
}

export function TopTint() {
  const shell = useAppShell();
  const fade = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (shell !== "android") return;
    return watchTopTint(fade.current);
  }, [shell]);
  // 배경 그림(-z-10)과 같은 층에서 뒤에 놓여 그림 바로 위, 글·단추 아래에 깔린다. 웹에는 그리지 않는다
  return shell === "android" ? (
    <div ref={fade} aria-hidden className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-20" />
  ) : null;
}
