/**
 * 화면 맨 위 색 — 안드로이드 앱 위쪽(카메라 자리)에 띠가 생겨도 검게 보이지 않게(2026-12-04 사장님 "위에 카메라 공간이 다시 블랙처리").
 *
 * 왜 생기나: 크롬 158(2026-12-04 전체 배포)에 '창이 초점을 잃은 동안 상태 막대가 숨겨지면 보이는 것으로 친다'는 기능이 새로 들어갔다
 *   (InsetObserver · AndroidPreserveStatusBarInsetsWhenUnfocused, 기본 켬). 전체화면 앱(TWA)이 뜨는 순간은 초점을 얻기 전이라
 *   상태 막대가 있는 줄 알고 페이지를 그 높이(갤럭시 S24 울트라 149px)만큼 아래로 밀고, 빈 자리를 페이지의 theme-color 로 칠한다.
 *   우리 theme-color 가 #0a0a0a 라 검은 띠로 보였다. 페이지 바깥이라 그 자리를 없앨 방법은 웹에도 앱 틀에도 없다(158·159·개발판 확인).
 * 그래서: theme-color 를 '지금 화면 맨 위 색'으로 맞춘다 — 띠가 생겨도 배경이 이어진 것처럼 보인다. 앱 안에서만(components/TopTint).
 *
 * 순수 파일 — node --test 가 그대로 읽는다(화면에서 읽는 일은 components/TopTint).
 */

/** 화면 맨 위 몇 px 를 재나(CSS px) */
export const TOP_BAND_PX = 6;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * object-fit: cover(가운데 맞춤)로 그린 그림에서 '화면 맨 위 띠'에 해당하는 원본 자리. 화면과 겹치지 않으면 null.
 * @param box 그림 칸(getBoundingClientRect)
 */
export function coverTopCrop(
  box: Box,
  naturalWidth: number,
  naturalHeight: number,
  viewWidth: number,
  band = TOP_BAND_PX,
): { sx: number; sy: number; sw: number; sh: number } | null {
  if (!(naturalWidth > 0 && naturalHeight > 0 && box.width > 0 && box.height > 0 && viewWidth > 0)) return null;
  const scale = Math.max(box.width / naturalWidth, box.height / naturalHeight);
  const offX = (box.width - naturalWidth * scale) / 2;
  const offY = (box.height - naturalHeight * scale) / 2;
  // 화면에서 그림 칸과 겹치는 맨 위 띠
  const x0 = Math.max(0, box.left);
  const x1 = Math.min(viewWidth, box.left + box.width);
  const y0 = Math.max(0, box.top);
  const y1 = Math.min(band, box.top + box.height);
  if (x1 - x0 < 1 || y1 - y0 < 0.5) return null;
  const sx = Math.max(0, (x0 - box.left - offX) / scale);
  const sy = Math.max(0, (y0 - box.top - offY) / scale);
  const sw = Math.min(naturalWidth - sx, (x1 - x0) / scale);
  const sh = Math.min(naturalHeight - sy, Math.max(1, (y1 - y0) / scale));
  return sw > 0 && sh > 0 ? { sx, sy, sw, sh } : null;
}

/** getImageData 로 읽은 화소들의 평균 — 다 투명하면 null */
export function averageRgb(data: ArrayLike<number>): [number, number, number] | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let weight = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const a = data[i + 3] / 255;
    r += data[i] * a;
    g += data[i + 1] * a;
    b += data[i + 2] * a;
    weight += a;
  }
  if (weight <= 0) return null;
  return [Math.round(r / weight), Math.round(g / weight), Math.round(b / weight)];
}

export function hexOf([r, g, b]: readonly [number, number, number]): string {
  const two = (n: number) => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, "0");
  return `#${two(r)}${two(g)}${two(b)}`;
}

/** CSS 색의 투명도(0~1) — 크롬은 'rgba(0, 0, 0, 0.45)' 나 'oklab(1 0 0 / 0.25)' 로 준다. 적혀 있지 않으면 1 */
export function alphaIn(css: string): number {
  const s = css.trim();
  if (s === "" || s === "transparent") return 0;
  const a = /^rgba\((?:[^,]+,){3}\s*([\d.]+)\s*\)$/.exec(s)?.[1] ?? /\/\s*([\d.]+)\s*\)$/.exec(s)?.[1];
  if (a === undefined) return 1;
  const n = Number(a);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
}

/**
 * 앱 위쪽에 남은 띠의 높이(CSS px) — 띠가 없거나, 화면 나누기처럼 창이 아예 작아진 것이면 0.
 * 전체화면 앱에서는 화면 높이와 페이지 높이가 같다. 다르면 그만큼 밀린 것이다.
 */
export function stripHeight(screenHeight: number, innerHeight: number): number {
  const gap = Math.round(screenHeight - innerHeight);
  return gap >= 12 && gap <= 160 ? gap : 0;
}
