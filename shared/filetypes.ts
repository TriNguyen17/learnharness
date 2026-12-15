// Bảng đuôi file → loại tài liệu, dùng chung cho server (lấy chữ) và giao diện (lọc file khi thả).
export type MaterialKind =
  "text" | "pdf" | "docx" | "document" | "slides" | "sheet" | "ebook" | "web" | "code" | "notebook" | "image" | "scan" | "archive"
  | "audio" | "video";

const CODE_LANG: Record<string, string> = {
  ".py": "python", ".js": "javascript", ".ts": "typescript", ".tsx": "tsx", ".jsx": "jsx", ".java": "java", ".c": "c", ".cpp": "cpp",
  ".h": "c", ".hpp": "cpp", ".cs": "csharp", ".go": "go", ".rs": "rust", ".rb": "ruby", ".php": "php", ".sql": "sql", ".sh": "bash",
  ".kt": "kotlin", ".swift": "swift", ".r": "r", ".m": "matlab", ".scala": "scala", ".lua": "lua", ".dart": "dart",
  ".css": "css", ".scss": "scss", ".less": "less", ".vue": "vue", ".svelte": "svelte", ".ps1": "powershell", ".bat": "bat", ".cmd": "bat",
  ".pl": "perl", ".hs": "haskell", ".ex": "elixir", ".exs": "elixir", ".erl": "erlang", ".clj": "clojure", ".jl": "julia", ".zig": "zig",
  ".asm": "asm", ".s": "asm", ".f90": "fortran", ".ml": "ocaml", ".fs": "fsharp", ".groovy": "groovy", ".gradle": "groovy", ".proto": "protobuf",
  ".graphql": "graphql", ".sol": "solidity", ".v": "verilog", ".vhd": "vhdl", ".tf": "hcl", ".nix": "nix", ".lisp": "lisp", ".scm": "scheme",
  ".rkt": "racket", ".pas": "pascal", ".vb": "vbnet", ".mjs": "javascript", ".cjs": "javascript", ".zsh": "bash", ".fish": "fish",
};

const KIND: Record<string, MaterialKind> = {
  ".txt": "text", ".md": "text", ".markdown": "text", ".csv": "text", ".tsv": "text", ".json": "text", ".yaml": "text", ".yml": "text", ".xml": "text", ".tex": "text",
  ".log": "text", ".ini": "text", ".toml": "text", ".cfg": "text", ".conf": "text", ".rst": "text", ".org": "text", ".adoc": "text", ".asciidoc": "text",
  ".srt": "text", ".vtt": "text", ".bib": "text", ".textile": "text", ".properties": "text", ".jsonl": "text", ".ndjson": "text",
  ".pdf": "pdf", ".docx": "docx", ".epub": "ebook", ".html": "web", ".htm": "web", ".xhtml": "web", ".svg": "web", ".ipynb": "notebook",
  // Văn bản, slide, bảng tính các đời và các bộ Office (Microsoft, OpenDocument, WPS Office, Apple iWork), XPS.
  ".doc": "document", ".docm": "document", ".dot": "document", ".dotx": "document", ".dotm": "document", ".odt": "document", ".ott": "document",
  ".fodt": "document", ".rtf": "document", ".wps": "document", ".wpt": "document", ".pages": "document", ".sxw": "document",
  ".xps": "document", ".oxps": "document",
  ".pptx": "slides", ".pptm": "slides", ".ppt": "slides", ".pps": "slides", ".ppsx": "slides", ".pot": "slides", ".potx": "slides",
  ".odp": "slides", ".otp": "slides", ".fodp": "slides", ".odg": "slides", ".key": "slides", ".dps": "slides", ".dpt": "slides",
  ".xlsx": "sheet", ".xlsm": "sheet", ".xls": "sheet", ".xlsb": "sheet", ".xlt": "sheet", ".xltx": "sheet", ".xltm": "sheet",
  ".ods": "sheet", ".ots": "sheet", ".fods": "sheet", ".numbers": "sheet", ".et": "sheet", ".ett": "sheet",
  ".png": "image", ".jpg": "image", ".jpeg": "image", ".jfif": "image", ".webp": "image", ".gif": "image",
  ".bmp": "image", ".tif": "image", ".tiff": "image", ".heic": "image", ".heif": "image", ".avif": "image",
  ".zip": "archive", ".rar": "archive", ".7z": "archive", ".tar": "archive", ".gz": "archive", ".tgz": "archive", ".bz2": "archive",
  ".xz": "archive", ".cab": "archive",
  // Âm thanh, video: chép lời ngay trên máy (Whisper), video thì đọc thêm chữ trên các khung hình chính.
  ".mp3": "audio", ".wav": "audio", ".m4a": "audio", ".m4b": "audio", ".aac": "audio", ".flac": "audio", ".ogg": "audio", ".oga": "audio",
  ".opus": "audio", ".wma": "audio", ".amr": "audio", ".aif": "audio", ".aiff": "audio", ".weba": "audio",
  ".mp4": "video", ".mkv": "video", ".mov": "video", ".avi": "video", ".webm": "video", ".wmv": "video", ".flv": "video", ".m4v": "video",
  ".3gp": "video", ".mpg": "video", ".mpeg": "video", ".m2ts": "video", ".ogv": "video",
  ...Object.fromEntries(Object.keys(CODE_LANG).map((e) => [e, "code" as const])),
};

/** Loại app không đọc được, theo đuôi: dùng khi nội dung file không nhận ra, để báo cách xử lý thay vì lỗi chung chung. */
const UNSUPPORTED: Record<string, string> = Object.fromEntries([
  ...[".mobi", ".azw", ".azw3", ".kfx", ".djvu", ".djv", ".lit"]
    .map((e) => [e, "App chưa đọc được định dạng sách này. Hãy chuyển sang EPUB hoặc PDF (ví dụ bằng Calibre) rồi gửi lại."]),
  [".psd", "App chưa đọc được file Photoshop. Hãy xuất sang PNG hoặc JPG."],
  [".wpd", "App chưa đọc được file WordPerfect. Hãy lưu sang .docx hoặc PDF."],
]);
/** File chắc chắn không phải tài liệu (chương trình, file tạm…): bỏ qua khi thả cả thư mục. */
const JUNK = new Set([
  ".exe", ".dll", ".so", ".dylib", ".o", ".obj", ".a", ".lib", ".class", ".pyc", ".pyo", ".msi", ".iso", ".dmg", ".img", ".bin",
  ".lock", ".tmp", ".temp", ".swp", ".part", ".crdownload", ".lnk", ".ds_store", ".db", ".sqlite", ".ttf", ".otf", ".woff", ".woff2",
]);
const JUNK_NAMES = new Set(["thumbs.db", "desktop.ini", ".ds_store"]);

export const extOf = (name: string) => {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i).toLowerCase();
};
export const fileKind = (name: string): MaterialKind | null => KIND[extOf(name)] ?? null;
export const codeLang = (name: string) => CODE_LANG[extOf(name)] ?? "";
/** Lý do app không đọc được loại file này theo đuôi, nếu biết trước; null: không biết trước (server nhận dạng theo nội dung). */
export const unsupportedReason = (name: string): string | null => UNSUPPORTED[extOf(name)] ?? null;
/**
 * Có nên lấy file này khi thả không. App nhận mọi loại tài liệu (đuôi lạ thì server nhận dạng theo nội dung), chỉ bỏ
 * file chắc chắn không phải tài liệu như chương trình hay file tạm của hệ điều hành.
 */
export const isAccepted = (name: string) => !JUNK.has(extOf(name)) && !JUNK_NAMES.has(name.toLowerCase());
/** File âm thanh/video: tải lên theo đường riêng (file lớn, chép lời mất vài phút, có tiến độ). */
export const isMediaFile = (name: string, mime = "") => {
  const k = fileKind(name);
  return k === "audio" || k === "video" || /^(audio|video)\//.test(mime);
};
export const KIND_LABEL: Record<MaterialKind, string> = {
  text: "Văn bản", pdf: "PDF", docx: "Word", document: "Tài liệu văn phòng", slides: "Slide", sheet: "Bảng tính", ebook: "Sách điện tử",
  web: "Trang web", code: "Code", notebook: "Notebook", image: "Ảnh", scan: "PDF scan", archive: "File nén", audio: "Âm thanh", video: "Video",
};

export const MAX_MATERIALS_PER_SESSION = 30;
/** Số file tối đa trong kho tài liệu của một môn. */
export const MAX_SUBJECT_MATERIALS = 200;
/** Số ghi chú tối đa trong một lần nhập vào đồ thị, và các file được coi là ghi chú. */
export const MAX_IMPORT_NOTES = 20;
export const isNoteFile = (name: string): boolean => /\.(md|markdown|txt)$/i.test(name);
export const MAX_FILE_MB = 20;
/** Âm thanh/video: cỡ và thời lượng tối đa của một file. */
export const MAX_MEDIA_MB = 2048;
export const MAX_MEDIA_MINUTES = 240;
