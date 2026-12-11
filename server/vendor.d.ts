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
