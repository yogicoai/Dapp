/**
 * 영어판(Familitale) 명작 — 관리실 '공개 동화'의 English 보기가 쓴다 (2026-12-21).
 * 원고·낭독은 만들었지만 아직 앱에 넣지 않았다. 앱에 넣으면 status 를 'live' 로 바꾼다.
 */
export type EnglishBook = {
  /** 같은 이야기의 한국어 책 id (data/classic-books.json) */
  id: string;
  title: string;
  titleKo: string;
  pages: number;
  /** 낭독 길이(초) */
  seconds: number;
  narrator: string;
  status: "ready" | "live";
};

export const ENGLISH_BOOKS: readonly EnglishBook[] = [
  { id: "classic-redridinghood", title: "Little Red Riding Hood", titleKo: "빨간 모자", pages: 14, seconds: 225, narrator: "Grace", status: "ready" },
  { id: "classic-cinderella", title: "Cinderella", titleKo: "신데렐라", pages: 22, seconds: 333, narrator: "Grace", status: "ready" },
  { id: "classic-threepigs", title: "The Three Little Pigs", titleKo: "돼지 삼형제", pages: 18, seconds: 334, narrator: "Grace", status: "ready" },
  { id: "classic-jack", title: "Jack and the Beanstalk", titleKo: "잭과 콩나무", pages: 17, seconds: 362, narrator: "Grace", status: "ready" },
];
