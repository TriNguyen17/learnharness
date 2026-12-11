// Lọc SVG do AI vẽ theo danh sách cho phép: chỉ giữ phần tử và thuộc tính để vẽ, không giữ gì chạy được hay tải ra ngoài.

const ELEMENTS = new Set([
  "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "text", "tspan", "textPath", "defs", "marker",
  "linearGradient", "radialGradient", "stop", "title", "desc", "clipPath", "use", "symbol",
]);
/** Bỏ cả phần tử lẫn nội dung bên trong. */
const DROP_WITH_CONTENT = new Set(["script", "style", "foreignObject", "iframe", "object", "embed", "image", "audio", "video", "animate", "set", "animateTransform", "animateMotion", "handler", "listener"]);
const ATTRS = new Set([
  "xmlns", "viewBox", "preserveAspectRatio", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "d", "points",
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin",
  "opacity", "transform", "font-size", "font-family", "font-weight", "font-style", "text-anchor", "dominant-baseline", "letter-spacing",
  "id", "marker-start", "marker-mid", "marker-end", "markerWidth", "markerHeight", "markerUnits", "refX", "refY", "orient",
  "offset", "stop-color", "stop-opacity", "gradientUnits", "gradientTransform", "fx", "fy", "clip-path", "clipPathUnits", "dx", "dy", "rotate", "href", "xlink:href",
]);
export const MAX_ILLUSTRATION = 60_000;

const escapeText = (t: string) => t.replace(/&(?!(?:#\d+|#x[0-9a-f]+|[a-z]+);)/gi, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function cleanAttrs(raw: string): string {
  const out: string[] = [];
  for (const m of raw.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    const name = m[1];
    const value = m[3] ?? m[4] ?? "";
    if (!ATTRS.has(name)) continue;
    if (/javascript:|data:|expression\(|@import/i.test(value)) continue;
    if ((name === "href" || name === "xlink:href") && !value.startsWith("#")) continue;
    if (/url\(/i.test(value) && !/^url\(#[\w-]+\)$/i.test(value.trim())) continue;
    out.push(`${name}="${value.replace(/"/g, "&quot;").replace(/</g, "&lt;")}"`);
  }
  return out.length ? ` ${out.join(" ")}` : "";
}

/** Trả SVG đã lọc, hoặc null nếu đầu vào không phải SVG. */
export function sanitizeSvg(input: string): string | null {
  let s = input.replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "").replace(/<\?[\s\S]*?\?>/g, "").replace(/<!DOCTYPE[^>]*>/gi, "");
  for (const tag of DROP_WITH_CONTENT) s = s.replace(new RegExp(`<${tag}\\b[\\s\\S]*?(?:<\\/${tag}\\s*>|\\/>)`, "gi"), "");
  const start = s.search(/<svg\b/i);
  if (start < 0) return null;
  s = s.slice(start);
  const out: string[] = [];
  let i = 0;
  for (const m of s.matchAll(/<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g)) {
    out.push(escapeText(s.slice(i, m.index)));
    i = m.index! + m[0].length;
    const [, close, name, attrs, self] = m;
    if (!ELEMENTS.has(name)) continue;
    out.push(close ? `</${name}>` : `<${name}${cleanAttrs(attrs)}${self ? "/" : ""}>`);
  }
  const result = out.join("").trim();
  return result.startsWith("<svg") && result.length <= MAX_ILLUSTRATION ? result : null;
}

/**
 * Script chạy trước demo: CSP không chặn WebRTC (Chromium chưa có chỉ thị nào cho nó), nên gỡ RTCPeerConnection khỏi
 * trang demo. Demo vẫn lách được bằng một khung con srcdoc có script riêng. CSP và x-dns-prefetch-control cũng không
 * chặn được <link rel="dns-prefetch"> (đã đo bằng NetLog trên Electron 45): tên miền do demo đặt vẫn được tra DNS.
 * Lớp chặn đủ nằm ở app desktop (lockRendererNetwork trong desktop/lib.cjs); lớp này che trường hợp thường gặp, kể cả
 * khi mở app bằng trình duyệt.
 */
export const NO_WEBRTC = `<script>for(const k of ["RTCPeerConnection","webkitRTCPeerConnection"])try{delete window[k]}catch(e){}</script>`;

/** Demo tương tác chạy trong iframe sandbox; CSP chặn fetch, tải tài nguyên ngoài và chuyển trang, NO_WEBRTC gỡ WebRTC. */
export function wrapInteractive(html: string): string {
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:">`;
  const dns = `<meta http-equiv="x-dns-prefetch-control" content="off">`;
  const base = `<style>html,body{margin:0;background:#0d0f13;color:#bfc4cd;font:14px system-ui,sans-serif}</style>`;
  return `<!doctype html><html><head><meta charset="utf-8">${csp}${dns}${NO_WEBRTC}${base}</head><body>${html.replace(/<meta[^>]*http-equiv[^>]*>/gi, "")}</body></html>`;
}
