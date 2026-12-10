// Nhập ghi chú người học tự viết (vault Obsidian hoặc file .md/.txt thả vào) thành mệnh đề trong đồ thị.
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { MASTERY_LABEL, mastery, relatedClaims, type GraphData } from "../shared/graph";
import { ExtractTurn, type ModelRef, type Settings } from "../shared/schemas";
import { buildSystemPrompt } from "./agents/prompts";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";
import type { Extraction } from "./graph";

export const MAX_IMPORT = 20;
const NOTE_EXT = /\.(md|markdown|txt)$/i;
/** Ngân sách chữ cho mỗi lượt AI; nhiều note thì chia lượt. */
const BATCH_CHARS = 24_000;

export type VaultNote = { path: string; mtime: string; size: number; status: "new" | "changed" | "imported" };

/** Liệt kê note trong vault (bỏ thư mục LearnHarness/ của app, thư mục ẩn), mới sửa trước. */
export async function listVaultNotes(vault: string, imported: Record<string, string>, limit = 500): Promise<VaultNote[]> {
  const out: VaultNote[] = [];
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const full = join(dir, e.name);
      const rel = relative(vault, full).split(sep).join("/");
      if (e.isDirectory()) { if (rel !== "LearnHarness") await walk(full); continue; }
      if (!NOTE_EXT.test(e.name)) continue;
      const st = await stat(full);
      const mtime = st.mtime.toISOString();
      out.push({ path: rel, mtime, size: st.size, status: !imported[rel] ? "new" : imported[rel] < mtime ? "changed" : "imported" });
    }
  };
  await walk(vault);
  return out.sort((a, b) => b.mtime.localeCompare(a.mtime)).slice(0, limit);
}

/** Đọc note trong vault theo đường dẫn tương đối; chặn đường dẫn ra ngoài vault và thư mục của app. */
export async function readVaultNote(vault: string, rel: string): Promise<{ path: string; text: string; mtime: string }> {
  const root = resolve(vault);
  const full = resolve(root, rel);
  if (!full.startsWith(root + sep) || !NOTE_EXT.test(full)) throw new Error(`Đường dẫn không hợp lệ: ${rel}`);
  const norm = relative(root, full).split(sep).join("/");
  if (norm.startsWith("LearnHarness/") || norm.split("/").some((p) => p.startsWith("."))) throw new Error(`Không nhập note trong thư mục của app hoặc thư mục ẩn: ${rel}`);
  const [text, st] = await Promise.all([readFile(full, "utf8"), stat(full)]);
  return { path: norm, text, mtime: st.mtime.toISOString() };
}

/** Bỏ frontmatter YAML, cắt note quá dài. */
const clean = (t: string) => t.replace(/^---\n[\s\S]*?\n---\n/, "").trim().slice(0, 12_000);

/** Chia note thành các lượt AI; mỗi lượt trả một Extraction với nguồn là note. */
export async function extractNotes(
  notes: { path: string; text: string }[],
  graph: GraphData,
  subjectId: string | null,
  d: { settings: Settings; engineFor: (r: ModelRef) => Engine },
): Promise<Extraction[]> {
  const batches: { path: string; text: string }[][] = [];
  let cur: { path: string; text: string }[] = [], size = 0;
  for (const n of notes.map((x) => ({ ...x, text: clean(x.text) })).filter((x) => x.text)) {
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
      `# Ghi chú của người học (nhãn trong ngoặc vuông)\n${batch.map((n, i) => `## [n${i + 1}] ${n.path}\n${n.text}`).join("\n\n")}`,
      related.length ? `# Mệnh đề đã có trong đồ thị (id trong ngoặc vuông)\n${related.map((c) => `- [${c.id}] ${c.text} (${MASTERY_LABEL[mastery(c)]})`).join("\n")}` : "# Mệnh đề đã có trong đồ thị\n(chưa có mệnh đề liên quan)",
      "# Việc cần làm lượt này\nĐây là ghi chú người học tự viết, không phải buổi học. Rút mệnh đề nguyên tử từ các ghi chú theo hướng dẫn vai trò; `nodeId` là nhãn của ghi chú chứa mệnh đề đó (n1, n2…). Chỉ ghi điều có trong ghi chú.",
    ].join("\n\n");
    const oldIds = new Set(related.map((c) => c.id));
    const res = await runStructured(d.engineFor(ref), {
      role: "extractor", expect: "notes", system: await buildSystemPrompt("extractor", d.settings.enabledMethods), prompt,
      model: ref.model, effort: ref.effort, signal: new AbortController().signal,
      meta: { sessionId: "", goalType: "deep", currentNodeId: null, nextNodeId: null },
    }, ExtractTurn, (o) => {
      const errs: string[] = [];
      const keys = new Set(o.claims.map((c) => c.key));
      for (const c of o.claims) if (!c.nodeId || !labels.has(c.nodeId)) errs.push(`nodeId ${c.nodeId} phải là nhãn ghi chú (${[...labels.keys()].join(", ")}).`);
      for (const x of o.same) if (!oldIds.has(x.id)) errs.push(`same: id ${x.id} không có trong mệnh đề đã có.`);
      for (const e of o.edges) for (const end of [e.from, e.to]) if (!keys.has(end) && !oldIds.has(end)) errs.push(`edges: ${end} không phải key mới hay id đã có.`);
      return errs;
    });
    out.push({
      sessionId: null,
      claims: res.output.claims.map((c) => ({ key: c.key, text: c.text.trim(), kind: c.kind, nodeId: null, eventId: null, evidence: { correct: 0, total: 0 }, note: labels.get(c.nodeId!) ?? null })),
      same: res.output.same,
      edges: res.output.edges,
    });
  }
  return out;
}
