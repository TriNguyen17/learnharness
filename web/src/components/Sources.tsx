import { BookMarked, ExternalLink, Loader2, Search } from "lucide-react";
import { useState } from "react";
import type { Source } from "../../../shared/schemas";
import { cn } from "../lib/cn";
import { Button } from "./ui/button";

const TYPE = { book: "Sách", paper: "Bài báo", article: "Bài viết", video: "Video", course: "Khóa học", docs: "Tài liệu" } as const;
const PRIORITY = { 1: "Phải đọc", 2: "Nên đọc", 3: "Đọc thêm" } as const;

/** Danh sách nguồn đáng đọc kèm trạng thái link, và nút nhờ AI tìm trên web. */
export function SourceList({ sources, onSearch, compact, background }: { sources: Source[]; onSearch: () => Promise<unknown>; compact?: boolean; background?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try { await onSearch(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-2.5">
      {sources.length > 0 && (
        <ul className="flex flex-col gap-1">
          {sources.map((s, i) => (
            <li key={`${s.url}-${i}`}>
              {/* Link do AI tìm: chỉ mở http(s). */}
              <a href={/^https?:\/\//i.test(s.url) ? s.url : undefined} target="_blank" rel="noopener noreferrer" title={compact ? `${s.why}\n${s.url}` : s.url} className={cn("group block rounded-md px-2 py-1.5 hover:bg-raised", s.link === "dead" && "opacity-50")}>
                <span className="flex items-start gap-1.5 text-[13px] text-text group-hover:text-bright">
                  <span className="min-w-0 flex-1">{s.title}</span>
                  <ExternalLink className="mt-0.5 size-3 shrink-0 text-faint" />
                </span>
                <span className="mt-0.5 block text-xs text-muted">
                  <span className={s.priority === 1 ? "text-star" : ""}>{PRIORITY[s.priority as 1 | 2 | 3]}</span> · {TYPE[s.type]}
                  {s.link === "dead" ? " · link hỏng" : s.link === "unknown" ? " · chưa kiểm được link" : ""}
                </span>
                {!compact && <span className="mt-0.5 block text-xs leading-relaxed text-muted">{s.why}</span>}
              </a>
            </li>
          ))}
        </ul>
      )}
      {background && <p className="flex items-center gap-1.5 text-xs text-muted"><Loader2 className="size-3.5 animate-spin" />AI đang tìm và kiểm nguồn ở nền; bạn cứ học tiếp.</p>}
      <Button size="sm" variant={sources.length ? "ghost" : "secondary"} className="self-start" disabled={busy || background} onClick={run}
        title="AI tìm trên web (chủ đề học được gửi thành câu tìm kiếm), rồi app tự mở kiểm từng link.">
        {busy ? <Loader2 className="animate-spin" /> : sources.length ? <Search /> : <BookMarked />}
        {busy ? "Đang tìm và kiểm link… (khoảng 1 phút)" : sources.length ? "Tìm lại" : "Tìm nguồn đáng đọc"}
      </Button>
      {error && <p className="text-xs text-bad">{error}</p>}
    </div>
  );
}
