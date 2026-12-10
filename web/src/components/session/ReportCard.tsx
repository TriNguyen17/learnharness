import type { Assessment } from "../../../../shared/schemas";
import { LEVEL, TOPIC_STATUS } from "../../labels";
import { cn } from "../../lib/cn";
import { InlineMarkdown } from "../Markdown";

const STATUS_TONE = { solid: "text-good bg-good/10 border-good/30", shaky: "text-star bg-star-dim border-star/30", misconception: "text-bad bg-bad/10 border-bad/30", unknown: "text-muted border-line" } as const;
const LEVELS: Assessment["level"][] = ["beginner", "basic", "solid", "advanced"];

export function ReportCard({ a }: { a: Assessment }) {
  const idx = LEVELS.indexOf(a.level);
  return (
    <div className="rounded-xl border border-star/30 bg-[linear-gradient(160deg,#d2a85b14,transparent_50%)] p-6">
      <p className="text-sm text-muted">Kết quả kiểm tra</p>
      <div className="mt-1 flex items-end gap-5">
        <h3 className="text-[28px] leading-none font-semibold tracking-tight text-star">{LEVEL[a.level]}</h3>
        <div className="mb-1 flex gap-1" aria-hidden>
          {LEVELS.map((l, i) => <span key={l} className={cn("h-1.5 w-8 rounded-full", i <= idx ? "bg-star" : "bg-raised")} />)}
        </div>
      </div>
      <p className="mt-3 max-w-[70ch] font-serif leading-relaxed"><InlineMarkdown>{a.summary}</InlineMarkdown></p>
      <table className="mt-5 w-full text-sm">
        <thead><tr className="text-left text-xs text-muted"><th className="pb-2 font-normal">Chủ đề</th><th className="pb-2 font-normal">Mức</th><th className="pb-2 font-normal">Dựa vào</th></tr></thead>
        <tbody className="divide-y divide-line">
          {a.topics.map((t) => (
            <tr key={t.name}>
              <td className="py-2 pr-4 font-medium"><InlineMarkdown>{t.name}</InlineMarkdown></td>
              <td className="py-2 pr-4"><span className={cn("rounded-full border px-2 py-0.5 text-xs", STATUS_TONE[t.status])}>{TOPIC_STATUS[t.status]}</span></td>
              <td className="py-2 text-muted"><InlineMarkdown>{t.evidence}</InlineMarkdown></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-5 grid grid-cols-2 gap-5">
        <div>
          <p className="text-xs text-muted">Nên học tiếp từ</p>
          <p className="mt-1 font-semibold"><InlineMarkdown>{a.continueFrom}</InlineMarkdown></p>
        </div>
        <div>
          <p className="text-xs text-muted">Gợi ý</p>
          <ul className="mt-1 list-disc pl-4 text-sm">{a.suggestions.map((s) => <li key={s}><InlineMarkdown>{s}</InlineMarkdown></li>)}</ul>
        </div>
      </div>
    </div>
  );
}
