import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { Components } from "react-markdown";
import { memo } from "react";
import { cn } from "../lib/cn";
import { fixMathEscapes } from "../mathText";

// Không tải ảnh từ ngoài: tài liệu tải lên có thể chứa lệnh khiến AI chèn ảnh dùng để gửi dữ liệu ra ngoài.
const components: Components = {
  img: ({ src, alt }) => (typeof src === "string" && src.startsWith("data:image/") ? <img src={src} alt={alt ?? ""} /> : <span className="text-muted">[hình: {alt || "không hiển thị"}]</span>),
  // Link ra ngoài mở ở tab/trình duyệt khác, không thay trang app (mất bài đang viết); chỉ nhận http(s).
  a: ({ href, children }) => (typeof href === "string" && /^https?:\/\//i.test(href)
    ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    : <span>{children}</span>),
};
// strict: false để KaTeX không báo cảnh báo với chữ có dấu trong công thức.
const KATEX = [rehypeKatex, { strict: false }] as const;

/** Bọc memo: trang buổi học vẽ lại nhiều lần mỗi giây khi chữ nháp tới, bài cũ không cần dựng Markdown/KaTeX lại. */
export const Markdown = memo(function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("prose-lesson", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[KATEX as never, rehypeHighlight]} components={components}>
        {fixMathEscapes(children)}
      </ReactMarkdown>
    </div>
  );
});

/** Markdown một dòng cho câu hỏi và lựa chọn (giữ công thức, bỏ lề đoạn). */
export const InlineMarkdown = memo(function InlineMarkdown({ children, className }: { children: string; className?: string }) {
  return (
    <span className={cn("[&_p]:inline [&_.katex]:text-[1.02em]", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[KATEX as never]} components={components}>
        {fixMathEscapes(children)}
      </ReactMarkdown>
    </span>
  );
});
