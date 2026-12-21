"use client";

/** 머리의 '한국 | English' — 어느 고객을 볼지 고른다(기본 한국). 폰에서는 국기만 보인다. */
import Image from "next/image";
import { ADMIN_LANGS, type AdminLang } from "@/lib/admin-lang";

export function LangSwitch({ value, onChange }: { value: AdminLang; onChange: (v: AdminLang) => void }) {
  return (
    <div role="group" aria-label="어느 고객을 볼까요" className="inline-flex rounded-xl bg-[#f2f4f6] p-1">
      {ADMIN_LANGS.map((l) => {
        const on = l.value === value;
        return (
          <button
            key={l.value}
            type="button"
            aria-pressed={on}
            aria-label={l.title}
            title={l.title}
            onClick={() => onChange(l.value)}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-bold transition-colors ${
              on ? "bg-white text-[#191f28] shadow-sm" : "text-[#8b95a1] hover:text-[#4e5968]"
            }`}
          >
            <Image src={l.flag} alt="" width={20} height={14} className={`h-3.5 w-5 rounded-[2px] object-cover ${on ? "" : "opacity-50"}`} />
            <span className="hidden sm:inline">{l.label}</span>
          </button>
        );
      })}
    </div>
  );
}
