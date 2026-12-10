import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { Components } from "react-markdown";
import { memo } from "react";
import { cn } from "../lib/cn";

// Không tải ảnh từ ngoài: tài liệu tải lên có thể chứa lệnh khiến AI chèn ảnh dùng để gửi dữ liệu ra ngoài.
const components: Components = {
  img: ({ src, alt }) => (typeof src === "string" && src.startsWith("data:image/") ? <img src={src} alt={alt ?? ""} /> : <span className="text-muted">[hình: {alt || "không hiển thị"}]</span>),
};

/** Bọc memo: trang buổi học vẽ lại nhiều lần mỗi giây khi chữ nháp tới, bài cũ không cần dựng Markdown/KaTeX lại. */
export const Markdown = memo(function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("prose-lesson", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex, rehypeHighlight]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
});

/** Markdown một dòng cho câu hỏi và lựa chọn (giữ công thức, bỏ lề đoạn). */
export function InlineMarkdown({ children, className }: { children: string; className?: string }) {
  return (
    <span className={cn("[&_p]:inline [&_.katex]:text-[1.02em]", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={components}>
        {children}
      </ReactMarkdown>
    </span>
  );
}
