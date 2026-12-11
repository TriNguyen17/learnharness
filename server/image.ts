// Ảnh gửi cho AI chép chữ. Claude nhận PNG, JPEG, GIF, WebP dưới 5 MB; ảnh khác (HEIC, TIFF, BMP, AVIF…) hay quá lớn được
// đổi sang JPEG ngay trong app bằng sharp và heic-decode (BMP thì tự giải mã). TIFF nhiều trang (bản scan) thành một PDF
// để AI đọc như PDF scan.
import { PDFDocument } from "pdf-lib";
import sharp, { type Sharp } from "sharp";
import type { Format } from "./formats";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Cạnh dài nhất của ảnh đã đổi: đủ đọc chữ, nhẹ hơn nhiều so với ảnh chụp điện thoại. */
const MAX_SIDE = 2400;
/** Claude từ chối ảnh có cạnh dài hơn mức này. */
const CLAUDE_MAX_SIDE = 8000;
const DIRECT: Partial<Record<Format, string>> = { png: "image/png", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

export type PreparedImage =
  | { type: "image"; mediaType: string; data: Uint8Array }
  | { type: "pdf"; data: Uint8Array; pages: number; total: number };

/** Ảnh JPEG thu nhỏ, xoay đúng chiều theo EXIF, nền trắng thay chỗ trong suốt; nhỏ dần cho tới khi dưới 5 MB. */
async function toJpeg(img: Sharp): Promise<Uint8Array> {
  for (const [side, quality] of [[MAX_SIDE, 85], [1600, 75], [1200, 65]]) {
    const out = await img.clone().rotate().resize({ width: side, height: side, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" }).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (out.length <= MAX_IMAGE_BYTES) return new Uint8Array(out);
  }
  throw new Error("ảnh vẫn lớn hơn 5 MB sau khi thu nhỏ");
}

const raw = (p: { width: number; height: number; data: Uint8Array | Uint8ClampedArray }) =>
  sharp(Buffer.from(p.data.buffer, p.data.byteOffset, p.data.byteLength), { raw: { width: p.width, height: p.height, channels: 4 } });

/**
 * Chuẩn bị ảnh để gửi: PNG/JPEG/GIF/WebP vừa cỡ thì gửi nguyên; còn lại đổi sang JPEG. TIFF nhiều trang thành PDF gồm
 * `maxPages` trang đầu.
 */
export async function prepareImage(bytes: Uint8Array, format: Format, maxPages: number): Promise<PreparedImage> {
  const direct = DIRECT[format];
  if (direct && bytes.length <= MAX_IMAGE_BYTES) {
    // sharp không đọc được (ảnh lạ nhưng đúng chữ ký) thì vẫn gửi nguyên, để AI thử. Ảnh chụp điện thoại chỉ ghi
    // hướng xoay trong EXIF thì đổi (toJpeg xoay thẳng), để AI không phải đọc chữ nằm ngang.
    const meta = await sharp(bytes).metadata().catch(() => null);
    const upright = (meta?.orientation ?? 1) === 1;
    if (!meta || (upright && Math.max(meta.width ?? 0, meta.height ?? 0) <= CLAUDE_MAX_SIDE)) return { type: "image", mediaType: direct, data: bytes };
  }
  if (format === "tiff") {
    const total = (await sharp(bytes).metadata()).pages ?? 1;
    if (total > 1) {
      const pdf = await PDFDocument.create();
      const pages = Math.min(total, maxPages);
      for (let i = 0; i < pages; i++) {
        const jpg = await pdf.embedJpg(await toJpeg(sharp(bytes, { page: i })));
        pdf.addPage([jpg.width, jpg.height]).drawImage(jpg, { x: 0, y: 0, width: jpg.width, height: jpg.height });
      }
      return { type: "pdf", data: await pdf.save(), pages, total };
    }
  }
  // heic-decode kéo theo libheif (WebAssembly, vài MB): chỉ nạp khi thật sự gặp ảnh HEIC.
  const heic = async () => raw(await (await import("heic-decode")).default({ buffer: bytes }));
  const img = format === "heic" ? await heic() : format === "bmp" ? raw(decodeBmp(bytes)) : sharp(bytes);
  return { type: "image", mediaType: "image/jpeg", data: await toJpeg(img) };
}

/** Giá trị một kênh màu theo mặt nạ bit, đưa về thang 0–255. */
function channel(value: number, mask: number): number {
  if (!mask) return 0;
  let shift = 0;
  while (!((mask >>> shift) & 1)) shift++;
  const max = mask >>> shift;
  return Math.round((((value & mask) >>> shift) * 255) / max);
}

/** Giải mã BMP (1/4/8 bit có bảng màu, kể cả nén RLE; 16/24/32 bit, cả kiểu mặt nạ bit) thành điểm ảnh RGBA. */
export function decodeBmp(b: Uint8Array): { width: number; height: number; data: Uint8Array } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    const offset = v.getUint32(10, true);
    const header = v.getUint32(14, true);
    const core = header === 12;
    const width = core ? v.getUint16(18, true) : v.getInt32(18, true);
    const height = core ? v.getInt16(20, true) : v.getInt32(22, true);
    const bpp = v.getUint16(core ? 24 : 28, true);
    const compression = core ? 0 : v.getUint32(30, true);
    const rle = (compression === 1 && bpp === 8) || (compression === 2 && bpp === 4);
    if (compression !== 0 && compression !== 3 && compression !== 6 && !rle) throw new Error("ảnh BMP nén kiểu app chưa đọc được");
    const w = width;
    const h = Math.abs(height);
    if (w <= 0 || h <= 0 || w * h > 100_000_000) throw new Error("kích thước ảnh BMP không hợp lệ");
    const masked = compression === 3 || compression === 6;
    const [rm, gm, bm, am] = masked
      ? [v.getUint32(54, true), v.getUint32(58, true), v.getUint32(62, true), compression === 6 || header >= 56 ? v.getUint32(66, true) : 0]
      : bpp === 16 ? [0x7c00, 0x03e0, 0x001f, 0] : [0xff0000, 0xff00, 0xff, 0];
    const paletteAt = 14 + header + (header === 40 && masked ? 12 : 0);
    const entry = core ? 3 : 4;
    const colors = core ? 1 << bpp : v.getUint32(46, true) || 1 << bpp;
    const palette = bpp <= 8 ? Array.from({ length: colors }, (_, i) => paletteAt + i * entry) : [];
    const rowSize = Math.floor((bpp * w + 31) / 32) * 4;
    // Ảnh nén RLE: giải ra chỉ số màu của từng điểm (hàng 0 là hàng dưới cùng, như mọi BMP nén RLE).
    const indices = rle ? unRle(b, offset, w, h, bpp) : null;
    const data = new Uint8Array(w * h * 4);
    let anyAlpha = false;
    for (let y = 0; y < h; y++) {
      const row = offset + (height < 0 ? y : h - 1 - y) * rowSize;
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        let r: number, g: number, bl: number, a = 255;
        if (bpp <= 8) {
          const bit = x * bpp;
          const idx = indices ? indices[(h - 1 - y) * w + x] : (b[row + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
          const p = palette[idx] ?? palette[0];
          [bl, g, r] = [v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2)];
        } else if (bpp === 24) {
          [bl, g, r] = [v.getUint8(row + x * 3), v.getUint8(row + x * 3 + 1), v.getUint8(row + x * 3 + 2)];
        } else {
          const val = bpp === 16 ? v.getUint16(row + x * 2, true) : v.getUint32(row + x * 4, true);
          [r, g, bl] = [channel(val, rm), channel(val, gm), channel(val, bm)];
          if (am) {
            a = channel(val, am);
            if (a) anyAlpha = true;
          }
        }
        data.set([r, g, bl, a], o);
      }
    }
    // Mặt nạ trong suốt mà mọi điểm đều 0: nhiều chương trình ghi vậy cho ảnh không trong suốt.
    if (am && !anyAlpha) for (let i = 3; i < data.length; i += 4) data[i] = 255;
    return { width: w, height: h, data };
  } catch (e) {
    if (e instanceof RangeError) throw new Error("ảnh BMP bị hỏng");
    throw e;
  }
}

/** Giải nén RLE8/RLE4 của BMP thành chỉ số màu từng điểm; hàng 0 là hàng dưới cùng. */
function unRle(b: Uint8Array, start: number, w: number, h: number, bpp: number): Uint8Array {
  const out = new Uint8Array(w * h);
  let x = 0;
  let y = 0;
  let p = start;
  const put = (idx: number) => {
    if (x < w && y < h) out[y * w + x] = idx;
    x++;
  };
  while (p + 1 < b.length && y < h) {
    const count = b[p];
    const value = b[p + 1];
    p += 2;
    if (count > 0) {
      // Lặp: RLE8 lặp một màu, RLE4 lặp xen kẽ hai màu ở hai nửa byte.
      for (let i = 0; i < count; i++) put(bpp === 8 ? value : i % 2 ? value & 0x0f : value >> 4);
    } else if (value === 0) {
      x = 0;
      y++;
    } else if (value === 1) {
      break;
    } else if (value === 2) {
      x += b[p];
      y += b[p + 1];
      p += 2;
    } else {
      // Nguyên văn: `value` điểm theo sau, đệm cho tròn số byte chẵn.
      const bytes = bpp === 8 ? value : Math.ceil(value / 2);
      for (let i = 0; i < value; i++) put(bpp === 8 ? b[p + i] : i % 2 ? b[p + (i >> 1)] & 0x0f : b[p + (i >> 1)] >> 4);
      p += bytes + (bytes % 2);
    }
  }
  return out;
}
