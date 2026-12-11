// Bảng đuôi file → loại tài liệu, dùng chung cho server (lấy chữ) và giao diện (lọc file khi thả).
export type MaterialKind = "text" | "pdf" | "docx" | "slides" | "ebook" | "web" | "code" | "notebook" | "image" | "scan";

const CODE_LANG: Record<string, string> = {
  ".py": "python", ".js": "javascript", ".ts": "typescript", ".tsx": "tsx", ".jsx": "jsx", ".java": "java", ".c": "c", ".cpp": "cpp",
  ".h": "c", ".hpp": "cpp", ".cs": "csharp", ".go": "go", ".rs": "rust", ".rb": "ruby", ".php": "php", ".sql": "sql", ".sh": "bash",
  ".kt": "kotlin", ".swift": "swift", ".r": "r", ".m": "matlab", ".scala": "scala", ".lua": "lua", ".dart": "dart",
};

const KIND: Record<string, MaterialKind> = {
  ".txt": "text", ".md": "text", ".markdown": "text", ".csv": "text", ".tsv": "text", ".json": "text", ".yaml": "text", ".yml": "text", ".xml": "text", ".tex": "text",
  ".pdf": "pdf", ".docx": "docx", ".pptx": "slides", ".epub": "ebook", ".html": "web", ".htm": "web", ".ipynb": "notebook",
  ".png": "image", ".jpg": "image", ".jpeg": "image", ".webp": "image", ".gif": "image",
  ...Object.fromEntries(Object.keys(CODE_LANG).map((e) => [e, "code" as const])),
};

export const extOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i).toLowerCase();
};
export const fileKind = (name: string): MaterialKind | null => KIND[extOf(name)] ?? null;
export const codeLang = (name: string) => CODE_LANG[extOf(name)] ?? "";
export const isAccepted = (name: string) => fileKind(name) !== null;
export const ACCEPTED_EXTENSIONS = Object.keys(KIND);
/** Giá trị cho thuộc tính accept của <input type="file">. */
export const ACCEPT_ATTR = ACCEPTED_EXTENSIONS.join(",");
export const KIND_LABEL: Record<MaterialKind, string> = {
  text: "Văn bản", pdf: "PDF", docx: "Word", slides: "Slide", ebook: "Sách điện tử", web: "Trang web", code: "Code", notebook: "Notebook", image: "Ảnh", scan: "PDF scan",
};

export const MAX_MATERIALS_PER_SESSION = 30;
/** Số file tối đa trong kho tài liệu của một môn. */
export const MAX_SUBJECT_MATERIALS = 200;
/** Số ghi chú tối đa trong một lần nhập vào đồ thị, và các file được coi là ghi chú. */
export const MAX_IMPORT_NOTES = 20;
export const isNoteFile = (name: string): boolean => /\.(md|markdown|txt)$/i.test(name);
export const MAX_FILE_MB = 20;
