/**
 * 관리실 '한국 | English' 보기 — 어느 고객을 보고 있나 (사장님 2026-12-21).
 *
 * 관리실을 두 벌로 만들지 않는다. 같은 화면이 위쪽 단추 하나로 한국 고객·영어 고객을 나눠 보여 준다.
 *  · 기준은 회원 정보의 lang 칸('ko' · 'en', 25번 SQL). 칸이 생기기 전 회원과 지금 회원은 모두 한국이다.
 *  · 기본은 한국. 모르는 값도 한국으로 본다 — 영어 고객 화면이 잘못 열려 '고객이 없다'고 오해하지 않게.
 *  · 25번을 돌리기 전에도 한국 보기는 예전 그대로 나온다(서버 경로가 lang 칸 없이 다시 읽는다).
 * 순수 값·함수만 둔다(node --test 가 그대로 읽는다).
 */
import type { AdminNavKey } from "./admin-console.ts";

export type AdminLang = "ko" | "en";

export const ADMIN_LANGS: readonly { value: AdminLang; label: string; title: string; flag: string }[] = [
  { value: "ko", label: "한국", title: "한국 고객 보기", flag: "/flags/kr.png" },
  { value: "en", label: "English", title: "영어 고객 보기", flag: "/flags/us.png" },
];

export function parseAdminLang(v: unknown): AdminLang {
  return v === "en" ? "en" : "ko";
}

/** 서버 주소에 보기를 붙인다. 한국은 기본이라 붙이지 않는다. */
export function withAdminLang(path: string, lang: AdminLang): string {
  if (lang === "ko") return path;
  return `${path}${path.includes("?") ? "&" : "?"}lang=${lang}`;
}

/** 한국·영어를 나눠 보여 주는 화면. 나머지는 영어 보기에서도 전체를 보여 주고, 겉틀이 그렇다고 알린다. */
const SPLIT: ReadonlySet<AdminNavKey> = new Set<AdminNavKey>(["dashboard", "members", "library"]);

export function isLangSplit(key: AdminNavKey | null): boolean {
  return key !== null && SPLIT.has(key);
}

/**
 * 책·장부·사고·의견 줄 가운데 지금 보기의 것만. 이 줄들에는 언어 칸이 없어 주인으로 가른다.
 * 주인을 모르는 줄(탈퇴한 회원)은 한국 쪽에 둔다 — 어느 쪽에서도 안 보이면 놓친다.
 */
export function keepLangRows<R>(
  rows: readonly R[],
  ownerOf: (r: R) => string | null | undefined,
  enIds: ReadonlySet<string>,
  lang: AdminLang,
): R[] {
  return rows.filter((r) => enIds.has((ownerOf(r) ?? "").toLowerCase()) === (lang === "en"));
}
