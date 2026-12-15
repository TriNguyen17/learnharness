// Nhập ghi chú người học tự viết (vault Obsidian hoặc file .md/.txt thả vào) thành mệnh đề trong đồ thị.
import { MAX_IMPORT_NOTES, isNoteFile } from "../shared/filetypes";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { claimLine, relatedClaims, type GraphData } from "../shared/graph";
import { ExtractTurn, type ModelRef, type Settings } from "../shared/schemas";
import { extractionErrors } from "./agents/extractor";
import { buildSystemPrompt } from "./agents/prompts";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";
import type { Extraction } from "./graph";
import { splitFrontmatter } from "./obsidian";
import { vaultMarker } from "./obsidian-files";

export const MAX_IMPORT = MAX_IMPORT_NOTES;
/** Ngân sách chữ cho mỗi lượt AI; nhiều note thì chia lượt. */
const BATCH_CHARS = 24_000;

export type VaultNote = { path: string; mtime: string; size: number; status: "new" | "changed" | "imported" };

/**
 * Khóa của vault trong lịch sử nhập: mã vault trong file đánh dấu do phần đồng bộ ghi (dời vault sang đường dẫn khác vẫn là
 * cùng vault, các note đã nhập không hiện lại là "mới"); vault chưa có file đánh dấu thì theo đường dẫn tuyệt đối.
 */
export async function vaultKey(vault: string): Promise<string> {
  const id = await vaultMarker(vault).catch(() => null);
  return id ? `vault:${id}` : resolve(vault);
}

/** Khóa của một note trong lịch sử nhập: theo vault, để note cùng đường dẫn ở vault khác không bị coi là đã nhập. */
export const importKey = (key: string, rel: string) => `${key}::${rel}`;

/** Lịch sử nhập của một vault (khóa vaultKey), theo đường dẫn tương đối của note. */
export const historyOf = (notes: Record<string, string>, key: string): Record<string, string> =>
  Object.fromEntries(Object.entries(notes).flatMap(([k, v]) => (k.startsWith(`${key}::`) ? [[k.slice(key.length + 2), v]] : [])));

/**
 * Chuyển lịch sử sang khóa của vault đang dùng: lịch sử từ bản cũ (khóa chỉ là đường dẫn tương đối, bản cũ chỉ nhập từ vault
 * đang dùng), và lịch sử theo đường dẫn của vault này khi vault đã có mã. null: không có gì cần chuyển.
 */
export function migrateImportHistory(notes: Record<string, string>, vault: string, key: string): Record<string, string> | null {
  const path = resolve(vault);
  const rel = (k: string) => (!k.startsWith("/") && !k.startsWith("vault:") ? k : key !== path && k.startsWith(`${path}::`) ? k.slice(path.length + 2) : null);
  const moving = Object.keys(notes).filter((k) => rel(k) !== null);
  if (!moving.length) return null;
  const out = { ...notes };
  for (const k of moving) {
    // Cùng note có cả hai khóa (lần đọc mã vault lỗi nên ghi theo đường dẫn): giữ lần nhập sau.
    const to = importKey(key, rel(k)!);
    if (!out[to] || out[to] < out[k]) out[to] = out[k];
    delete out[k];
  }
  return out;
}

/**
 * Liệt kê note trong vault (bỏ thư mục LearnHarness/ của app, thư mục ẩn), mới sửa trước, từ vị trí offset, tối đa limit note;
 * q lọc theo đường dẫn (không phân biệt hoa thường), note có đường dẫn hay tên đúng bằng q đứng đầu. total: số note khớp.
 */
export async function listVaultNotes(vault: string, imported: Record<string, string>, limit = 500, q = "", offset = 0): Promise<{ notes: VaultNote[]; total: number }> {
  const out: VaultNote[] = [];
  const needle = q.trim().toLowerCase();
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const full = join(dir, e.name);
      const rel = relative(vault, full).split(sep).join("/");
      if (e.isDirectory()) { if (rel !== "LearnHarness") await walk(full); continue; }
      if (!isNoteFile(e.name) || (needle && !rel.toLowerCase().includes(needle))) continue;
      // Lối tắt gãy hay trỏ vào thư mục, file vừa bị xóa hay không đọc được: bỏ qua file đó, không làm hỏng cả danh sách.
      const st = await stat(full).catch(() => null);
      if (!st?.isFile()) continue;
      const mtime = st.mtime.toISOString();
      const at = imported[rel];
      out.push({ path: rel, mtime, size: st.size, status: !at ? "new" : at < mtime ? "changed" : "imported" });
    }
  };
  await walk(vault);
  const exact = (p: string) => {
    const l = p.toLowerCase();
    const name = l.split("/").pop()!;
    return needle && [l, name, name.replace(/\.(md|txt)$/, "")].includes(needle) ? 0 : 1;
  };
  out.sort((a, b) => exact(a.path) - exact(b.path) || b.mtime.localeCompare(a.mtime));
  return { notes: out.slice(offset, offset + limit), total: out.length };
}

/** Đọc note trong vault theo đường dẫn tương đối; chặn đường dẫn ra ngoài vault và thư mục của app. */
export async function readVaultNote(vault: string, rel: string): Promise<{ path: string; text: string; mtime: string }> {
  const root = resolve(vault);
  const full = resolve(root, rel);
  if (!full.startsWith(root + sep) || !isNoteFile(full)) throw new Error(`Đường dẫn không hợp lệ: ${rel}`);
  const norm = relative(root, full).split(sep).join("/");
  if (norm.startsWith("LearnHarness/") || norm.split("/").some((p) => p.startsWith("."))) throw new Error(`Không nhập note trong thư mục của app hoặc thư mục ẩn: ${rel}`);
  const [text, st] = await Promise.all([readFile(full, "utf8"), stat(full)]);
  return { path: norm, text, mtime: st.mtime.toISOString() };
}

/** Cỡ tối đa của một phần note gửi cho AI. */
export const NOTE_PART_CHARS = 12_000;

/** Bỏ frontmatter YAML (kể cả note lưu trên Windows: BOM, CRLF). */
export const cleanNote = (t: string) => splitFrontmatter(t).body.trim();

/**
 * Chia note dài thành các phần không quá max ký tự, cắt ở ranh giới đoạn (dòng trống) khi được, để AI đọc trọn note thay vì
 * bỏ mất phần cuối. Một đoạn dài hơn max thì cắt cứng.
 */
export function splitNote(text: string, max = NOTE_PART_CHARS): string[] {
  const pieces = text.split(/\n{2,}/).flatMap((p) => (p.length <= max ? [p] : hardSplit(p, max)));
  const parts: string[] = [];
  let cur = "";
  for (const piece of pieces) {
    if (cur && cur.length + 2 + piece.length > max) {
      parts.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}\n\n${piece}` : piece;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

/** Cắt cứng thành các khúc tối đa max đơn vị, không cắt giữa một cặp surrogate (emoji, chữ ngoài BMP). */
function hardSplit(p: string, max: number): string[] {
  const out: string[] = [];
  for (let pos = 0; pos < p.length;) {
    let end = Math.min(pos + max, p.length);
    const c = p.charCodeAt(end - 1);
    if (end < p.length && end - pos > 1 && c >= 0xd800 && c <= 0xdbff) end--;
    out.push(p.slice(pos, end));
    pos = end;
  }
  return out;
}

/** Một ghi chú dài hơn mức này thì từ chối (mỗi phần một lượt AI, tốn hạn mức): người học tách note ra. */
export const MAX_NOTE_CHARS = 10 * NOTE_PART_CHARS;

/** Chia note thành các lượt AI; mỗi lượt trả một Extraction với nguồn là note. */
export async function extractNotes(
  notes: { path: string; text: string }[],
  graph: GraphData,
  subjectId: string | null,
  d: { settings: Settings; engineFor: (r: ModelRef) => Engine; signal?: AbortSignal },
): Promise<Extraction[]> {
  // Note dài thành nhiều phần, mỗi phần một mục (cùng đường dẫn): note chỉ được đánh dấu đã nhập khi mọi lượt AI đều xong.
  const parts = notes.flatMap((x) => {
    const ps = splitNote(cleanNote(x.text));
    return ps.map((text, i) => ({ path: x.path, label: ps.length > 1 ? `${x.path} (phần ${i + 1}/${ps.length})` : x.path, text }));
  }).filter((x) => x.text.trim());
  const batches: { path: string; label: string; text: string }[][] = [];
  let cur: { path: string; label: string; text: string }[] = [], size = 0;
  for (const n of parts) {
    if (cur.length && size + n.text.length > BATCH_CHARS) { batches.push(cur); cur = []; size = 0; }
    cur.push(n);
    size += n.text.length;
  }
  if (cur.length) batches.push(cur);
  const ref = d.settings.roles.extractor;
  const out: Extraction[] = [];
  for (const batch of batches) {
    const labels = new Map(batch.map((n, i) => [`n${i + 1}`, n.path]));
    const related = relatedClaims(graph, batch.map((n) => n.text).join(" ").slice(0, 8000), subjectId, 60);
    const prompt = [
      `# Ghi chú của người học (nhãn trong ngoặc vuông)\n${batch.map((n, i) => `## [n${i + 1}] ${n.label}\n${n.text}`).join("\n\n")}`,
      related.length ? `# Mệnh đề đã có trong đồ thị (id trong ngoặc vuông)\n${related.map((c) => claimLine(c, true)).join("\n")}` : "# Mệnh đề đã có trong đồ thị\n(chưa có mệnh đề liên quan)",
      "# Việc cần làm lượt này\nĐây là ghi chú người học tự viết, không phải buổi học. Rút mệnh đề nguyên tử từ các ghi chú theo hướng dẫn vai trò; `nodeId` là nhãn của ghi chú chứa mệnh đề đó (n1, n2…). Chỉ ghi điều có trong ghi chú.",
    ].join("\n\n");
    const oldIds = new Set(related.map((c) => c.id));
    const res = await runStructured(d.engineFor(ref), {
      role: "extractor", expect: "notes", system: await buildSystemPrompt("extractor", d.settings.enabledMethods), prompt,
      model: ref.model, effort: ref.effort, signal: d.signal ?? new AbortController().signal,
      meta: { sessionId: "", goalType: "deep", currentNodeId: null, nextNodeId: null },
    }, ExtractTurn, (o) => {
      const errs: string[] = [];
      for (const c of o.claims) if (!c.nodeId || !labels.has(c.nodeId)) errs.push(`nodeId ${c.nodeId} phải là nhãn ghi chú (${[...labels.keys()].join(", ")}).`);
      return [...errs, ...extractionErrors(o, oldIds)];
    });
    out.push({
      sessionId: null,
      claims: res.output.claims.map((c) => ({ key: c.key, text: c.text.trim(), kind: c.kind, nodeId: null, eventId: null, evidence: { correct: 0, total: 0 }, note: labels.get(c.nodeId!) ?? null })),
      same: res.output.same,
      inferences: res.output.inferences,
    });
  }
  return out;
}
