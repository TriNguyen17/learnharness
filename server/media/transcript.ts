// Ghép bản chép lời (các đoạn lời có mốc giờ) với chữ đọc được trên màn hình thành tài liệu Markdown theo dòng thời gian.

/** Một đoạn lời, mốc giờ tính bằng mili giây. */
export type Segment = { t0: number; t1: number; text: string };
/** Chữ đọc được trên một khung hình. */
export type ScreenText = { tMs: number; text: string };

/** Mốc giờ dạng mm:ss, hoặc h:mm:ss khi dài từ một giờ. */
export function hms(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const two = (n: number) => String(n).padStart(2, "0");
  const rest = `${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
  return h ? `${h}:${rest}` : rest;
}

const LANGS: Record<string, string> = {
  vi: "tiếng Việt", en: "tiếng Anh", fr: "tiếng Pháp", de: "tiếng Đức", ja: "tiếng Nhật", zh: "tiếng Trung", ko: "tiếng Hàn",
  es: "tiếng Tây Ban Nha", ru: "tiếng Nga", th: "tiếng Thái", it: "tiếng Ý", pt: "tiếng Bồ Đào Nha",
};
export const languageName = (code: string) => LANGS[code] ?? code;

/** Lời nói gom thành đoạn dài khoảng chừng này, mỗi đoạn mở bằng mốc giờ. */
const BLOCK_MS = 60_000;

/**
 * Bản chép lời Markdown: dòng đầu ghi tên file, thời lượng, ngôn ngữ; lời nói theo đoạn `## [mm:ss]`; chữ trên màn hình
 * là mục `### Trên màn hình [mm:ss]` đặt đúng chỗ trong dòng thời gian (trước phần lời nói sau nó).
 */
export function buildTranscript(i: { name: string; durationMs: number | null; language: string | null; segments: Segment[]; screen: ScreenText[] }): string {
  const meta = [
    i.durationMs ? `dài ${hms(i.durationMs)}` : null,
    i.language ? `lời nói ${languageName(i.language)}` : null,
    "chép tự động trên máy bằng Whisper, có thể sai vài chữ",
  ].filter(Boolean).join(" · ");
  const out: string[] = [`# Bản chép lời: ${i.name}`, `_${meta}_`];
  const segments = i.segments.filter((s) => s.text.trim()).sort((a, b) => a.t0 - b.t0);
  const screen = [...i.screen].sort((a, b) => a.tMs - b.tMs);
  if (!segments.length) out.push("_(Không nghe thấy lời nói.)_");
  let start = 0;
  let words: string[] = [];
  const flush = () => {
    if (words.length) out.push(`## [${hms(start)}]\n${words.join(" ").replace(/\s+/g, " ").trim()}`);
    words = [];
  };
  let k = 0;
  const showScreen = (until: number) => {
    for (; k < screen.length && screen[k].tMs <= until; k++) {
      flush();
      out.push(`### Trên màn hình [${hms(screen[k].tMs)}]\n${screen[k].text.trim()}`);
    }
  };
  for (const s of segments) {
    showScreen(s.t0);
    if (words.length && s.t0 - start >= BLOCK_MS) flush();
    if (!words.length) start = s.t0;
    words.push(s.text.trim());
  }
  flush();
  showScreen(Infinity);
  return out.join("\n\n");
}

/** Khúc dài nhất đưa cho Whisper một lần (cửa sổ của nó là 30 giây). */
export const CHUNK_MS = 25_000;

/**
 * Gom các đoạn có tiếng người (VAD, đơn vị 10 ms) thành khúc tối đa CHUNK_MS. Whisper chép từng khúc riêng: đưa cả file
 * thì ở đoạn lặng hay nhạc đầu bài nó hay "bịa" (nhất là tiếng Việt), còn chép theo khúc có tiếng người thì đúng hơn nhiều.
 */
export function speechChunks(speech: { t0: number; t1: number }[]): [number, number][] {
  const chunks: [number, number][] = [];
  for (const v of speech) {
    const [a, b] = [Math.round(v.t0 * 10), Math.round(v.t1 * 10)];
    const last = chunks.at(-1);
    if (last && b - last[0] <= CHUNK_MS) last[1] = Math.max(last[1], b);
    else chunks.push([a, b]);
  }
  return chunks;
}
