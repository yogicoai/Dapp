"use client";

/**
 * 공개 동화의 English 보기 — 영어판 명작 목록(lib/english-books). 아직 앱에 넣기 전이라 보기만 한다.
 * 공개·숨김 고르기는 앱에 영어 책장이 생길 때 붙인다 — 지금 두면 눌러도 아무 일이 없는 단추가 된다.
 */
import { Badge, Banner, DataTable, type Column } from "@/components/admin/kit";
import { ENGLISH_BOOKS, type EnglishBook } from "@/lib/english-books";

const columns: Column<EnglishBook>[] = [
  { key: "title", header: "영어 제목", mobile: "title", cell: (b) => <span className="font-bold" lang="en">{b.title}</span> },
  { key: "ko", header: "한국어 제목", cell: (b) => b.titleKo },
  { key: "pages", header: "쪽", align: "right", cell: (b) => `${b.pages}쪽` },
  { key: "time", header: "낭독", align: "right", cell: (b) => `${Math.floor(b.seconds / 60)}분 ${b.seconds % 60}초` },
  { key: "voice", header: "해설", cell: (b) => <span lang="en">{b.narrator}</span> },
  {
    key: "status",
    header: "상태",
    mobile: "badge",
    cell: (b) => (b.status === "live" ? <Badge tone="green">공개 중</Badge> : <Badge tone="gray">앱에 넣기 전</Badge>),
  },
];

export function EnglishBooks() {
  return (
    <>
      <Banner tone="info" title="영어판은 아직 앱에 없어요">
        원고와 낭독까지 만든 책이에요. 앱에 영어 책장이 생기면 여기서 공개할 책을 골라요.
      </Banner>
      <DataTable caption="영어판 동화 목록" columns={columns} rows={[...ENGLISH_BOOKS]} rowKey={(b) => b.id} loading={false} empty={null} />
    </>
  );
}
