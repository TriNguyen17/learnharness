// Kiểu cho các thư viện không kèm sẵn khai báo TypeScript (chỉ phần app dùng).
declare module "word-extractor" {
  type Options = { filterUnicode?: boolean };
  class WordDocument {
    getBody(o?: Options): string;
    getFootnotes(o?: Options): string;
    getEndnotes(o?: Options): string;
    getTextboxes(o?: Options & { includeHeadersAndFooters?: boolean; includeBody?: boolean }): string;
  }
  export default class WordExtractor {
    extract(source: string | Buffer): Promise<WordDocument>;
  }
}

declare module "heic-decode" {
  /** Giải mã ảnh đầu tiên trong file HEIC/HEIF thành điểm ảnh RGBA. */
  export default function decode(input: { buffer: Uint8Array }): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
}

declare module "yauzl" {
  import type { Readable } from "node:stream";
  export interface Entry { fileName: string; uncompressedSize: number }
  export interface ZipFile {
    readEntry(): void;
    openReadStream(entry: Entry, cb: (err: Error | null, stream?: Readable) => void): void;
    close(): void;
    on(event: "entry", cb: (entry: Entry) => void): this;
    on(event: "end", cb: () => void): this;
    on(event: "error", cb: (err: Error) => void): this;
  }
  export function open(path: string, options: { lazyEntries: boolean; autoClose?: boolean }, cb: (err: Error | null, zip?: ZipFile) => void): void;
  const yauzl: { open: typeof open };
  export default yauzl;
}
