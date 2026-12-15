// Đồng bộ hai chiều với vault Obsidian.
// Chiều ra: ghi note buổi học và note mệnh đề như ObsidianExporter, nhớ mã băm nội dung đã ghi.
// Chiều về: note mệnh đề có mã băm khác bản đã ghi là do người học sửa; app đọc lại câu mệnh đề,
// liên kết Tiền đề/Dẫn tới và phần "Ghi chú của tôi". Note bị xóa thì chờ người học xác nhận trong app.
// Vault trên ổ Windows (/mnt/c) không có inotify, nên app quét định kỳ và chỉ đọc file có mtime đổi.
import { createHash, randomUUID } from "node:crypto";
import { constants, copyFile, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { conclusionsOf, inferenceKey, inferencesOf, premisesOf, removeClaims, wouldCycle, type Claim, type Edge, type GraphData, type Inference } from "../shared/graph";
import type { Calibration, LearnerProfile, Session } from "../shared/schemas";
import {
  DIR, KNOWLEDGE, NOTES, NoteChanged, PROFILE_FILE, SESSIONS, noteOwner,
  claimFileName, isManaged, noteFileName, notesStart, readOrNull, renderClaimNote, renderProfileNote, renderSessionNote, splitFrontmatter, writeManaged,
} from "./obsidian";
import type { Exporter } from "./orchestrator";
import type { CardStore } from "./store/cards";
import { readJson, writeJsonAtomic } from "./store/files";
import type { GraphStore } from "./store/graph";

/**
 * pre/post: id tiền đề và kết luận app đã ghi vào note lần cuối, để biết người học thêm/bớt link nào. steps: các bước dẫn
 * tới mệnh đề này (inferenceKey) app đã ghi lần cuối, mỗi bước một dòng trong mục "Tiền đề"; thiếu ở state cũ.
 */
const Entry = z.strictObject({
  file: z.string(), hash: z.string(), mtime: z.number(), pre: z.array(z.string()).default([]), post: z.array(z.string()).default([]),
  steps: z.array(z.string()).optional(),
});
const StateFile = z.strictObject({
  version: z.literal(1),
  /** Vault ứng với các mục dưới đây; đổi vault thì các mục cũ không còn nghĩa. */
  vaultPath: z.string().nullable().default(null),
  /** Định danh thư mục note của vault đó ở lần lưu gần nhất (folderId): đường dẫn mới viết khác mà cùng định danh thì vẫn vault này. */
  vaultId: z.string().nullable().default(null),
  /** Note app đã ghi hoặc đã đọc: tên file, mã băm nội dung, mtime lúc đó. */
  claims: z.record(z.string(), Entry).default({}),
  sessions: z.record(z.string(), Entry).default({}),
  sessionNotes: z.record(z.string(), z.string()).default({}),
  /** Mệnh đề có note bị xóa trong Obsidian, chờ người học chọn xóa hẳn hay khôi phục. */
  pendingDeletes: z.array(z.string()).default([]),
  /** Mệnh đề có note cần ghi lại mà chưa ghi được (lượt quét chưa trọn, note đọc lỗi, ghi lỗi): ghi ở lượt sau. */
  dirty: z.array(z.string()).default([]),
  /** Mệnh đề đã chọn xóa hẳn mà việc xóa chưa xong (gỡ khỏi đồ thị, gỡ thẻ): lượt đồng bộ sau làm nốt. */
  deleting: z.array(z.string()).default([]),
  /** Buổi học có note chưa ghi được (lượt quét note buổi chưa trọn, nhiều bản cùng id, ghi lỗi): lượt quét sau ghi lại. */
  sessionExports: z.array(z.string()).default([]),
  /** Note hồ sơ chưa ghi được (vault chưa kiểm được, ghi lỗi): lượt quét sau ghi lại từ hồ sơ mới nhất. */
  profilePending: z.boolean().default(false),
  lastSync: z.string().nullable().default(null),
  errors: z.array(z.string()).default([]),
});
type State = z.infer<typeof StateFile>;
/** Các bước dẫn tới một mệnh đề, dạng inferenceKey (để biết người học sửa dòng tiền đề nào). */
const stepKeys = (edges: Edge[], id: string): string[] => inferencesOf(edges.filter((e) => e.to === id)).map((x) => inferenceKey(x.premises, id));
/**
 * Kết quả kéo chỉnh sửa note mệnh đề: touched (mệnh đề cần ghi lại, đã gồm cả hai đầu của cạnh đổi), unreadable (note đọc
 * lỗi, không được ghi ở lượt này), complete (đã đọc trọn thư mục; false thì lượt này không ghi note nào).
 */
type Pulled = { touched: string[]; unreadable: Set<string>; complete: boolean };
const emptyState = (): State => StateFile.parse({ version: 1 });
/**
 * Kết quả quét note buổi học: unsure (buổi chắc chắn chưa được ghi note: nhiều bản cùng id, note app biết đọc lỗi),
 * incomplete (chưa đọc trọn thư mục), confirmed (buổi đã xác nhận được note của nó ở lượt này).
 */
type SessionScan = { unsure: Set<string>; incomplete: boolean; confirmed: Set<string> };
/** Buổi này chưa được ghi note: chưa biết chắc note nào là của nó (lượt quét chưa trọn thì mọi buổi chưa xác nhận đều chờ). */
const mustWait = (scan: SessionScan, id: string) => scan.unsure.has(id) || (scan.incomplete && !scan.confirmed.has(id));

export const MAX_CLAIM_TEXT = 500;
export const SYNC_FILE = "obsidian-sync.json";
const hash = (t: string) => createHash("sha1").update(t).digest("hex");
type SessionMeta = Map<string, { title: string; createdAt: string }>;
/** Danh sách buổi học chỉ tải khi thật sự ghi note (đọc mọi file buổi học tốn kém với vài nghìn buổi); tải một lần mỗi lượt. */
type LoadSessions = () => Promise<SessionMeta>;
const once = (load: () => Promise<SessionMeta>): LoadSessions => {
  let p: Promise<SessionMeta> | null = null;
  return () => (p ??= load());
};

const ID = /^[A-Za-z0-9_-]+$/;

function idIn(fm: string | null): string | null {
  const id = fm?.match(/^lh_id:\s*"?([^"\n]+?)"?\s*$/m)?.[1];
  return id && ID.test(id) ? id : null;
}

/** lh_id trong frontmatter của note do app tạo; null nếu thiếu hoặc không phải id hợp lệ. */
export const frontmatterId = (raw: string): string | null => idIn(splitFrontmatter(raw).fm);

/** premiseLines: đích link của từng dòng trong mục Tiền đề; một dòng nhiều link nối bằng ∧ là một bước nhiều tiền đề. */
/** premiseSteps: mỗi dòng có link trong mục "Tiền đề" là một bước (một link: một tiền đề; "[[A]] ∧ [[B]]": nhiều tiền đề). */
export type ParsedClaimNote = { id: string | null; text: string; premises: string[]; premiseLines?: string[][]; premiseSteps?: string[][]; conclusions: string[]; note: string };

/** Đích của mọi [[wikilink]] trong một đoạn (bỏ #heading và |bí danh). */
function linkTargets(lines: string[]): string[] {
  const out: string[] = [];
  for (const l of lines) for (const m of l.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)) out.push(m[1].trim());
  return out;
}

/** Đọc ngược một note mệnh đề do renderClaimNote tạo (có thể đã bị người học sửa). */
export function parseClaimNote(raw: string): ParsedClaimNote {
  const { fm, body } = splitFrontmatter(raw);
  const ni = notesStart(body);
  const main = ni >= 0 ? body.slice(0, ni) : body;
  const text: string[] = [];
  const sections = new Map<string, string[]>();
  let section: string | null = null;
  for (const line of main.split("\n")) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) {
      section = h[1];
      if (!sections.has(section)) sections.set(section, []);
      continue;
    }
    if (section !== null) sections.get(section)!.push(line);
    else if (/^Câu kiểm tra:/.test(line.trim())) section = "";
    else text.push(line);
  }
  return {
    id: idIn(fm),
    text: text.join(" ").replace(/\s+/g, " ").trim(),
    premises: linkTargets(sections.get("Tiền đề") ?? []),
    premiseLines: (sections.get("Tiền đề") ?? []).filter((l) => l.includes("∧")).map((l) => linkTargets([l])).filter((xs) => xs.length > 1),
    premiseSteps: (sections.get("Tiền đề") ?? []).map((l) => linkTargets([l])).filter((xs) => xs.length > 0),
    conclusions: linkTargets(sections.get("Dẫn tới") ?? []),
    note: userNotesOf(body),
  };
}

/** Phần người học tự viết (sau "## Ghi chú của tôi") của một note bất kỳ do app tạo. */
export function userNotesOf(raw: string): string {
  const t = raw.replace(/\r\n/g, "\n");
  const i = notesStart(t);
  return i >= 0 ? t.slice(i + NOTES.length).trim() : "";
}

/** Tìm id mệnh đề từ đích wikilink: ưu tiên hậu tố "(6 ký tự id)", rồi tới tên file đầy đủ. */
function claimResolver(g: GraphData, files: Record<string, string> = {}): (target: string) => string | null {
  const byPrefix = new Map<string, string[]>();
  const byName = new Map<string, string>();
  for (const c of g.claims) {
    const p = c.id.slice(0, 6);
    byPrefix.set(p, [...(byPrefix.get(p) ?? []), c.id]);
    byName.set(claimFileName(c).replace(/\.md$/i, ""), c.id);
  }
  // Tên file thật (giữ cố định, hoặc người học đã đổi tên trong Obsidian) thắng tên tính từ câu.
  for (const [id, file] of Object.entries(files)) byName.set(file.replace(/\.md$/i, ""), id);
  return (target) => {
    const base = target.split("/").pop()!.replace(/\.md$/i, "").trim();
    const m = base.match(/\(([A-Za-z0-9_-]{6})\)$/);
    const ids = m ? byPrefix.get(m[1]) : undefined;
    if (ids?.length === 1) return ids[0];
    return byName.get(base) ?? null;
  };
}

/**
 * Cấu trúc một note đang hiện (dòng tiền đề và link "Dẫn tới" nhận ra được), phân giải như applyClaimNote: dòng có link lạ
 * hay link tới chính mệnh đề bị bỏ qua. Dùng làm mốc cho note lần đầu thấy, để lần sửa sau so với đúng những gì note hiện.
 */
function noteStructure(p: ParsedClaimNote, resolve: (target: string) => string | null): { pre: string[]; post: string[]; steps: string[] } {
  const id = p.id!;
  const lines = (p.premiseSteps ?? p.premises.map((x) => [x])).map((targets) => targets.map(resolve))
    .filter((ids): ids is string[] => ids.every((x) => !!x) && !ids.includes(id))
    .map((ids) => [...new Set(ids)]);
  return {
    pre: [...new Set(lines.flat())],
    post: [...new Set(p.conclusions.map(resolve).filter((x): x is string => !!x && x !== id))],
    steps: [...new Set(lines.map((ids) => inferenceKey(ids, id)))],
  };
}

/**
 * Áp các chỗ người học sửa trong note của mệnh đề `p.id` vào đồ thị (hàm thuần).
 * Câu mệnh đề theo note. Với cạnh vào (Tiền đề) và cạnh ra (Dẫn tới), chỉ áp phần người học đổi so với lần app ghi note
 * (`last`): link bị bỏ thì xóa cạnh, link mới thì thêm cạnh. Cạnh app thêm sau lần ghi đó được giữ nguyên.
 * Cạnh tạo vòng hoặc link lạ bị bỏ qua.
 * touched: các mệnh đề cần ghi lại note (chính nó và đầu kia của cạnh đổi).
 */
export function applyClaimNote(
  g: GraphData, p: ParsedClaimNote, now: string, last: { pre: string[]; post: string[]; steps?: string[] } = { pre: [], post: [] },
  files: Record<string, string> = {},
): { graph: GraphData; touched: string[]; errors: string[]; shown?: { pre: string[]; post: string[]; steps: string[] } } {
  const id = p.id;
  const c = id ? g.claims.find((x) => x.id === id) : undefined;
  if (!id || !c) return { graph: g, touched: [], errors: [] };
  const errors: string[] = [];
  const touched = new Set<string>();
  const next = { ...c, userNote: p.note || null };
  if (!p.text) errors.push(`Note "${claimFileName(c)}": câu mệnh đề bị xóa trống, giữ câu cũ.`);
  else if (p.text.length > MAX_CLAIM_TEXT) errors.push(`Note "${claimFileName(c)}": câu mệnh đề dài quá ${MAX_CLAIM_TEXT} ký tự, giữ câu cũ.`);
  else if (p.text !== c.text) {
    next.text = p.text;
    next.updatedAt = now;
    touched.add(id);
  }

  const resolve = claimResolver(g, files);
  const want = (targets: string[]) => [...new Set(targets.map(resolve).filter((x): x is string => !!x && x !== id))];
  const name = (x: string) => g.claims.find((k) => k.id === x)?.text ?? x;
  let edges: Edge[] = [...g.edges];
  const stepsTo = (to: string) => inferencesOf(edges.filter((e) => e.to === to));
  const keyOf = (premises: string[]) => inferenceKey(premises, id);
  /** Bỏ trọn một bước: mọi cạnh của nó (cùng inf và cùng kết luận; bước một tiền đề là một cạnh không có inf). */
  const drop = (x: Inference) => {
    edges = edges.filter((e) => !(e.to === x.conclusion && (e.inf ? e.inf === x.id : x.premises.length === 1 && e.from === x.premises[0] && `${e.from}>${e.to}` === x.id)));
    for (const f of x.premises) touched.add(f);
    touched.add(x.conclusion);
  };

  // Mục "Dẫn tới" trước: bỏ link tới t thì bỏ trọn mọi bước tới t có mệnh đề này làm tiền đề. Làm trước khi kiểm vòng của
  // các dòng tiền đề, để chuyển một link từ "Dẫn tới" sang "Tiền đề" (đảo chiều suy luận) không bị coi là tạo vòng.
  const post = want(p.conclusions);
  for (const t of last.post) {
    if (post.includes(t)) continue;
    for (const x of stepsTo(t)) if (x.premises.includes(id)) drop(x);
  }

  // Mục "Tiền đề": mỗi dòng là một bước. So tập bước trong note với tập bước app ghi lần trước (theo inferenceKey):
  // bước người học bỏ thì gỡ trọn, bước mới thì thêm đúng như dòng viết. Bước app thêm sau lần ghi trước thì giữ.
  const lines = (p.premiseSteps ?? p.premises.map((x) => [x])).map((targets) => {
    const ids = targets.map(resolve);
    return { ids: [...new Set(ids.filter((x): x is string => !!x && x !== id))], unresolved: ids.some((x) => !x), self: ids.includes(id), bad: false };
  });
  const lastKeys = new Set(last.steps ?? stepsTo(id).filter((x) => x.premises.every((f) => last.pre.includes(f))).map((x) => keyOf(x.premises)));
  // Kiểm từng dòng mới trước khi gỡ bất kỳ bước nào: dòng không áp được (có link tới chính mệnh đề này, hay sẽ tạo vòng)
  // bị bỏ, và bước nó định thay vẫn được giữ.
  const current = new Set(stepsTo(id).map((x) => keyOf(x.premises)));
  lines.forEach((l, i) => {
    if (l.unresolved) return;
    if (l.self) {
      l.bad = true;
      errors.push(`Bỏ qua dòng tiền đề thứ ${i + 1}: có link tới chính mệnh đề "${name(id)}".`);
    } else if (l.ids.length && !lastKeys.has(keyOf(l.ids)) && !current.has(keyOf(l.ids)) && l.ids.some((f) => wouldCycle(edges, f, id))) {
      // Một tiền đề tạo vòng thì bỏ cả dòng: thêm một phần của bước thì các tiền đề còn lại không đủ ra kết luận.
      l.bad = true;
      errors.push(l.ids.length > 1 ? `Bỏ qua dòng tiền đề thứ ${i + 1} có ∧: sẽ tạo vòng tiền đề.` : `Bỏ qua liên kết "${name(l.ids[0])}" → "${name(id)}": sẽ tạo vòng tiền đề.`);
    }
  });
  const noteKeys = new Set(lines.filter((l) => !l.unresolved && !l.bad && l.ids.length).map((l) => keyOf(l.ids)));
  // Dòng có link không nhận ra: không suy ra được bước của dòng đó, nên không gỡ bước nào có thể là nó.
  const unsure = lines.filter((l) => l.unresolved).map((l) => l.ids);
  // Có dòng bị bỏ: không biết người học định thay bước nào bằng dòng đó, nên lượt này không gỡ bước tiền đề nào (note được
  // ghi lại theo đồ thị, người học thấy và sửa lại).
  const refused = lines.some((l) => l.bad);
  // State cũ không lưu danh sách bước: không biết chắc note đã ghi những bước nào, nên chỉ gỡ bước khi note không còn nhắc
  // tới tiền đề nào của nó (đồ thị có thể đã thêm bước sau lần ghi note đó).
  const mentioned = new Set(lines.flatMap((l) => l.ids));
  for (const x of stepsTo(id)) {
    const k = keyOf(x.premises);
    if (!lastKeys.has(k) || noteKeys.has(k)) continue;
    if (unsure.some((ids) => ids.every((f) => x.premises.includes(f)))) continue;
    if (refused) continue;
    if (!last.steps && x.premises.some((f) => mentioned.has(f))) continue;
    drop(x);
  }

  const have = new Set(stepsTo(id).map((x) => keyOf(x.premises)));
  lines.forEach((l, i) => {
    if (l.unresolved || l.bad || !l.ids.length) return;
    const k = keyOf(l.ids);
    if (lastKeys.has(k) || have.has(k)) return;
    const inf = l.ids.length > 1 ? `${id}:${now}:${i}` : undefined;
    for (const f of l.ids) {
      edges.push(inf ? { from: f, to: id, inf } : { from: f, to: id });
      touched.add(f);
    }
    touched.add(id);
    have.add(k);
  });
  for (const t of post) {
    if (last.post.includes(t) || stepsTo(t).some((x) => x.premises.includes(id))) continue;
    if (wouldCycle(edges, id, t)) {
      errors.push(`Bỏ qua liên kết "${name(id)}" → "${name(t)}": sẽ tạo vòng tiền đề.`);
      continue;
    }
    edges.push({ from: id, to: t });
    touched.add(id).add(t);
  }
  // Cấu trúc thật có trong note này (các dòng tiền đề và link "Dẫn tới" áp được): lưu cùng hash của note, để lần sửa sau so
  // với đúng những gì người học đang thấy, không với cả đồ thị (có thể có bước app thêm mà note chưa hiện).
  const shown = { pre: [...new Set(lines.filter((l) => !l.unresolved && !l.bad).flatMap((l) => l.ids))], post, steps: [...noteKeys] };
  return { graph: { ...g, claims: g.claims.map((x) => (x.id === id ? next : x)), edges }, touched: [...touched], errors, shown };
}

/**
 * Ghi note do app quản lý vào dir/file; trả tên file đã ghi. Tên đổi (tiêu đề buổi học đổi; note mệnh đề giữ tên từ lần ghi
 * đầu) thì dời chính note cũ sang tên mới, để giữ phần ghi chú của người học. Không bao giờ ghi đè một file khác đang nằm ở
 * tên mới, cũng không xóa note cũ: tên mới đã có file khác, hay không kiểm được tên mới, thì ghi tiếp vào tên cũ lần này.
 */
async function writeRenamed(dir: string, file: string, prevFile: string | undefined, render: (existing: string | null) => string, id?: string, unchanged?: (existing: string) => boolean): Promise<{ file: string; text: string; mtime: number }> {
  // own: ghi vào chính note app biết (tên cũ, hay note vừa dời): kiểm nó còn đúng bản đã quét.
  const write = async (name: string, own = true) => {
    const path = join(dir, name);
    const text = await writeManaged(path, render, id, own ? unchanged : undefined);
    return { file: name, text, mtime: (await stat(path)).mtimeMs };
  };
  if (!prevFile || prevFile === file) return write(file);
  // Lần dời trước còn dở mà không hoàn tất được (có cả hai bản): không dời nữa, ghi vào tên cũ, để yên bản tạm.
  if (!(await finishRename(dir, prevFile))) return write(prevFile);
  const from = join(dir, prevFile);
  const old = await readOrNull(from);
  // Note cũ không còn (người học đã xóa), không phải của app, hay giờ là note của mục khác: ghi tên mới như một note mới, không
  // dời hay đụng file cũ.
  if (old === null || !isManaged(old) || (id && noteOwner(old) !== id)) return write(file, false);
  const to = join(dir, file);
  const [a, b] = await Promise.all([stat(from), stat(to).catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : e))]);
  // Không kiểm được tên mới, hay tên mới đã là một file khác: giữ tên cũ lần này.
  if (b instanceof Error || (b && (a.ino !== b.ino || a.dev !== b.dev))) return write(prevFile);
  // Tên mới còn trống, hoặc là chính file này (ổ không phân biệt hoa thường, hay chỉ khác dạng Unicode).
  return write((await moveNote(dir, prevFile, file)) ? file : prevFile);
}

/**
 * Dời file sang tên mới mà không bao giờ thay thế một file đã có ở đó (sao chép kèm cờ "không ghi đè", rồi xóa bản cũ).
 * Đã chép xong mà không xóa được bản cũ (ổ bận): leftover true (bản cũ là file tạm ẩn) thì vẫn là đã dời, bản cũ chỉ được
 * báo, không đưa về, kẻo thành hai note; false (bản cũ là note thật) thì bỏ bản chép và báo lỗi, note ở nguyên chỗ cũ.
 */
async function moveNoClobber(from: string, to: string, leftover = true): Promise<boolean> {
  try {
    await copyFile(from, to, constants.COPYFILE_EXCL);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  }
  try {
    await unlink(from);
  } catch (e) {
    if (!leftover) {
      await unlink(to).catch(() => {});
      throw e;
    }
    console.warn(`Obsidian: đã dời note sang "${to}" nhưng chưa xóa được bản cũ "${from}": ${(e as Error).message}`);
  }
  return true;
}

/** Tên tạm khi dời note: suy được từ tên cũ, để lần sau nhận ra và đưa về nếu app tắt giữa hai bước. Không đuôi .md nên lần quét bỏ qua. */
const renameTmp = (dir: string, prevFile: string) => join(dir, `.${prevFile}.doi-ten.tmp`);

/**
 * Dời note qua một tên tạm (để ổ không phân biệt hoa thường cũng nhận cách viết mới). Bước hai không bao giờ thay thế file
 * đã có ở tên mới (người học có thể vừa tạo file đó): vướng file thì đưa note về tên cũ và trả false. Bước hai lỗi cũng đưa
 * về tên cũ: để nguyên ở tên tạm thì vault không còn note, lần xuất sau tạo note mới mất phần ghi chú của người học.
 */
async function moveNote(dir: string, prevFile: string, file: string): Promise<boolean> {
  const tmp = renameTmp(dir, prevFile);
  // Bước một cũng không thay thế: một bản tạm còn sót ở đó (của lần dời dở) có thể là bản duy nhất giữ ghi chú của người học.
  // Tên tạm là tên ẩn chỉ app tạo, nên kiểm nó trống rồi đổi tên (nguyên tử): không có khoảng chép-rồi-xóa để một chỉnh sửa
  // vừa lưu vào note bị xóa mất.
  const free = await stat(tmp).then(() => false, (e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return true;
    throw e;
  });
  if (!free) return false;
  await rename(join(dir, prevFile), tmp);
  let moved: boolean;
  try {
    moved = await moveNoClobber(tmp, join(dir, file));
  } catch (e) {
    await moveNoClobber(tmp, join(dir, prevFile)).catch(() => {});
    throw e;
  }
  if (!moved) await moveNoClobber(tmp, join(dir, prevFile));
  return moved;
}

/**
 * Lần dời trước bị cắt giữa hai bước (app tắt): note nằm ở tên tạm mà tên cũ trống thì đưa về tên cũ. Chỉ "không có file"
 * (ENOENT) mới là trống; lỗi khác thì dừng. Có cả hai bản thì giữ nguyên cả hai (không ghi đè bản nào), báo trong log, và
 * trả false: nơi gọi không được dời note lần này (dời sẽ đi qua đúng tên tạm đang giữ bản kia).
 */
async function finishRename(dir: string, prevFile: string): Promise<boolean> {
  const tmp = renameTmp(dir, prevFile);
  const exists = (p: string) => stat(p).then(() => true, (e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return false;
    throw e;
  });
  if (!(await exists(tmp))) return true;
  if (await exists(join(dir, prevFile))) {
    console.warn(`Obsidian: có cả "${prevFile}" và bản tạm của một lần đổi tên dở; giữ nguyên cả hai, hãy gộp tay nếu cần.`);
    return false;
  }
  if (await moveNoClobber(tmp, join(dir, prevFile))) return true;
  console.warn(`Obsidian: không đưa được bản tạm về "${prevFile}" vì tên đó vừa có file.`);
  return false;
}

/**
 * Note .md trong dir có mtime khác lần trước (theo entries). Vault trên /mnt/c chậm, nên stat và đọc song song từng loạt.
 * same: id của note không đổi; changed: note của app có thay đổi (đã đọc nội dung); unreadable: note còn đó mà đọc lỗi
 * (không có quyền, ổ bận…), kèm id nếu app biết note đó, để không bị coi là đã xóa.
 */
async function scanNotes(dir: string, listing: string[], entries: Record<string, { file: string; mtime: number }>) {
  const byFile = new Map(Object.entries(entries).map(([id, e]) => [e.file, id]));
  // Tên chỉ khác hoa/thường hay dạng Unicode (người học đổi tên trên ổ không phân biệt hoa thường): khớp khi chỉ có một note.
  const fold = (n: string) => n.normalize("NFC").toLowerCase();
  const byFold = new Map<string, string[]>();
  for (const [id, e] of Object.entries(entries)) byFold.set(fold(e.file), [...(byFold.get(fold(e.file)) ?? []), id]);
  const idOf = (file: string) => byFile.get(file) ?? (byFold.get(fold(file))?.length === 1 ? byFold.get(fold(file))![0] : undefined);
  const same: string[] = [];
  const changed: { file: string; mtime: number; raw: string }[] = [];
  const unreadable: { file: string; id: string | undefined; error: string }[] = [];
  const files = listing.filter((f) => /\.md$/i.test(f));
  for (let i = 0; i < files.length; i += 16) {
    await Promise.all(files.slice(i, i + 16).map(async (file) => {
      const path = join(dir, file);
      const known = idOf(file);
      // File vừa biến mất (ENOENT) thì coi như không có; lỗi khác thì giữ lại để báo, không coi là đã xóa.
      const mtime = await stat(path).then((x) => x.mtimeMs, (e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : e));
      if (mtime === null) return;
      if (mtime instanceof Error) return void unreadable.push({ file, id: known, error: mtime.message });
      // Không đổi chỉ khi đúng cả tên: khớp theo tên gấp chữ thường (người học đổi hoa/thường, rename giữ mtime) thì đọc lại
      // để cập nhật tên thật, kẻo lần ghi sau tạo lại note ở tên cũ (ổ phân biệt hoa thường: hai note cùng id).
      if (known && entries[known].mtime === mtime && entries[known].file === file) return void same.push(known);
      let raw: string | null;
      try {
        raw = await readOrNull(path);
      } catch (e) {
        return void unreadable.push({ file, id: known, error: (e as Error).message });
      }
      if (raw !== null && isManaged(raw)) changed.push({ file, mtime, raw });
    }));
  }
  return { same, changed, unreadable };
}

/**
 * Note hồ sơ chỉ ghi đè lên chính note hồ sơ (kind: profile, không có lh_id): note mệnh đề hay buổi học bị dời vào đúng tên
 * đó thì giữ nguyên, báo lỗi.
 */
async function writeProfile(vault: string, p: LearnerProfile, c: Calibration): Promise<void> {
  const path = join(vault, DIR, PROFILE_FILE);
  await writeManaged(path, (ex) => renderProfileNote(p, c, ex), undefined, (ex) => {
    const { fm } = splitFrontmatter(ex);
    if (noteOwner(ex) || !/^kind:\s*"?profile"?\s*$/m.test(fm ?? "")) throw new Error(`Không ghi đè ${path}: đó không phải note hồ sơ (có thể là note khác bị dời vào đây).`);
    return true;
  });
}

/** File trong thư mục note của app ghi mã riêng của vault: nhận ra cùng vault dù đường dẫn viết khác, ổ không cho inode. */
const MARKER = ".lh-vault-id";
const isMissing = (e: unknown) => ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "");
/**
 * Mã vault đọc từ file đánh dấu, theo đúng đường dẫn mọi lần đọc ghi dùng (join bỏ ".." theo chữ). Vault có đó mà chưa có file
 * đánh dấu thì null. Chính thư mục vault chưa thấy (ổ chưa gắn) hay lỗi khác (ổ mạng chập chờn, vòng symlink) thì ném: chưa
 * biết đó là vault nào.
 */
async function vaultMarker(vault: string): Promise<string | null> {
  try {
    return (await readFile(join(vault, DIR, MARKER), "utf8")).trim() || null;
  } catch (e) {
    if (!isMissing(e)) throw e;
  }
  await stat(join(vault));
  return null;
}

export type SyncStatus = {
  enabled: boolean; lastSync: string | null; waitingSessions: number; pendingDeletes: { id: string; text: string }[]; errors: string[];
  /** Chỉ có ở kết quả của một lần xóa/khôi phục: lỗi của đúng thao tác đó (errors còn gồm lỗi đồng bộ trước đó). */
  actionErrors?: string[];
  /** Chỉ có ở kết quả của một lần xóa/khôi phục: số mệnh đề đã thực sự được xóa hay khôi phục. */
  done?: number;
};

export class ObsidianSync implements Exporter {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: {
    dir: string;
    vaultPath: () => Promise<string | null>;
    graph: GraphStore;
    cards: CardStore;
    /** Tiêu đề và ngày tạo của mọi buổi học, để dựng link tới note buổi học. */
    sessions: () => Promise<SessionMeta>;
    /** Một buổi học đầy đủ, để ghi lại note buổi đã bị hoãn; thiếu thì không ghi lại được. */
    session?: (id: string) => Promise<Session | null>;
    /** Hồ sơ mới nhất kèm độ tự tin, để ghi lại note hồ sơ đã bị hoãn; null: chưa có hồ sơ. */
    profile?: () => Promise<{ p: LearnerProfile; c: Calibration } | null>;
    now?: () => string;
  }) {}

  private now(): string {
    return this.d.now?.() ?? new Date().toISOString();
  }

  private async load(): Promise<State> {
    return (await readJson(join(this.d.dir, SYNC_FILE), StateFile)) ?? emptyState();
  }

  /**
   * Trạng thái của đúng vault này; vault đổi thì quên các note của vault cũ (không coi là bị xóa), kể cả giờ quét cuối. So mã
   * trong file đánh dấu của vault với mã đã lưu, cả khi đường dẫn không đổi (link có thể đã trỏ sang vault khác).
   */
  private async loadFor(vault: string): Promise<State> {
    const st = await this.load();
    let id: string | null;
    try {
      // Kể cả lần đầu: thư mục vault phải có sẵn (Cài đặt tạo nó lúc người học đặt đường dẫn). Ổ chưa gắn thì không ghi gì, kẻo
      // tạo một vault mới ở chỗ khác.
      id = await vaultMarker(vault);
    } catch (e) {
      // Chưa biết là vault nào: không đổi gì, kẻo bỏ mất việc còn dở của vault cũ (note chờ ghi, chờ xóa).
      throw new Error(`Chưa kiểm được thư mục vault "${vault}" (${(e as Error).message}); giữ nguyên trạng thái đồng bộ, sẽ thử lại.`);
    }
    if (st.vaultPath === null) return { ...st, vaultPath: vault };
    // Trạng thái từ bản cũ chưa có mã (hay mã theo inode): như trước, cùng đường dẫn là cùng vault; lần lưu sau ghi mã.
    const legacy = !st.vaultId || st.vaultId.includes(":");
    if (id ? id === st.vaultId : legacy && resolve(st.vaultPath) === resolve(vault)) return { ...st, vaultPath: vault };
    // Đổi vault: bỏ mọi dấu vết theo dõi note của vault cũ, nhưng giữ việc còn dở không gắn với vault nào: dọn đồ thị và thẻ,
    // note của app còn phải ghi (ghi vào vault đang dùng).
    return { ...emptyState(), vaultPath: vault, deleting: st.deleting, dirty: st.dirty, sessionExports: st.sessionExports, profilePending: st.profilePending };
  }

  private async save(st: State): Promise<void> {
    // Ghi file đánh dấu vào vault (chưa có thì tạo mã mới), để lần sau nhận ra cùng vault dù đường dẫn viết khác. Vault chưa đọc
    // được thì giữ mã cũ: lần sau loadFor vẫn so được.
    if (st.vaultPath) {
      const vault = st.vaultPath;
      st.vaultId = await vaultMarker(vault).then(async (id) => {
        if (id) return id;
        const mine = st.vaultId && !st.vaultId.includes(":") ? st.vaultId : randomUUID();
        await mkdir(join(vault, DIR), { recursive: true });
        await writeFile(join(vault, DIR, MARKER), mine);
        return mine;
      }).catch(() => st.vaultId);
    }
    return writeJsonAtomic(join(this.d.dir, SYNC_FILE), st);
  }

  /** Vault chưa kiểm được: vẫn ghi nhận việc phải ghi vào trạng thái đã lưu, để lượt sau (khi kiểm được) làm nốt. */
  private async remember(add: { sessions?: string[]; claims?: string[]; profile?: boolean }): Promise<void> {
    const st = await this.load();
    if (add.profile) st.profilePending = true;
    st.sessionExports = [...new Set([...st.sessionExports, ...(add.sessions ?? [])])];
    st.dirty = [...new Set([...st.dirty, ...(add.claims ?? [])])];
    await writeJsonAtomic(join(this.d.dir, SYNC_FILE), st);
  }

  /** Mọi thao tác với vault và file trạng thái chạy nối đuôi nhau. */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.queue.then(fn);
    this.queue = r.catch(() => {});
    return r;
  }

  /**
   * Ghi note hồ sơ. Kiểm vault trước như mọi lần ghi khác: ổ chưa gắn thì không tạo lại thư mục vault ở chỗ khác, chỉ ghi
   * nhận để lượt quét sau ghi lại.
   */
  exportProfile(p: LearnerProfile, c: Calibration): Promise<void> {
    return this.run(async () => {
      const vault = await this.d.vaultPath();
      if (!vault) return;
      const st = await this.loadFor(vault).catch(async (e) => { await this.remember({ profile: true }); throw e; });
      st.profilePending = true;
      try {
        await writeProfile(vault, p, c);
        st.profilePending = false;
      } finally {
        await this.save(st);
      }
    });
  }

  profileLater(): Promise<void> {
    return this.run(() => this.remember({ profile: true }));
  }

  /** Lượt quét: ghi lại note hồ sơ còn nợ từ hồ sơ mới nhất. */
  private async retryProfile(vault: string, st: State, errors: string[]): Promise<void> {
    if (!st.profilePending || !this.d.profile) return;
    try {
      const got = await this.d.profile();
      if (got) await writeProfile(vault, got.p, got.c);
      st.profilePending = false;
    } catch (e) {
      errors.push(`Chưa ghi được note hồ sơ: ${(e as Error).message}. Sẽ thử lại.`);
    }
  }

  /** Chờ mọi thao tác đang xếp hàng với vault xong (lúc tắt server). */
  flush(): Promise<void> {
    return this.run(async () => {});
  }

  /** Phần "Ghi chú của tôi" của các buổi học, đọc từ vault đang dùng: tắt hay đổi vault thì không đưa ghi chú của vault cũ vào prompt. */
  async sessionNotes(): Promise<Record<string, string>> {
    const vault = await this.d.vaultPath();
    return vault ? (await this.loadFor(vault)).sessionNotes : {};
  }

  exportSession(s: Session): Promise<void> {
    return this.run(async () => {
      const vault = await this.d.vaultPath();
      if (!vault || s.kind !== "learn") return;
      const st = await this.loadFor(vault).catch(async (e) => { await this.remember({ sessions: [s.id] }); throw e; });
      const errors: string[] = [];
      try {
        await this.writeSession(vault, st, s, errors);
      } finally {
        if (errors.length) st.errors = errors;
        await this.save(st);
      }
    });
  }

  /**
   * Ghi note của một buổi học. Chưa ghi được an toàn (note app biết đọc lỗi hay đã mất mà lượt quét chưa trọn, nhiều note cùng
   * id) thì để id trong sessionExports cho lượt quét sau ghi lại; ghi xong mới bỏ ra. scanned: các buổi chưa ghi được theo
   * lượt quét vừa làm (không quét lại).
   */
  private async writeSession(vault: string, st: State, s: Session, errors: string[], scanned?: SessionScan): Promise<void> {
    // Ghi nhận việc phải ghi trước mọi thao tác với vault: lỗi ở bất kỳ bước nào (kể cả tạo thư mục) thì lượt sau làm nốt.
    st.sessionExports = [...new Set([...st.sessionExports, s.id])];
    const dir = join(vault, DIR, SESSIONS);
    await mkdir(dir, { recursive: true });
    let wait: boolean;
    if (scanned) wait = mustWait(scanned, s.id);
    else {
      // Note app biết còn đó, do app quản lý và vẫn là note của buổi này: ghi thẳng vào đó, không quét cả thư mục mỗi lần lưu
      // buổi. Còn lại (người học có thể vừa đổi tên note, hay bỏ lh_managed của nó, mà lượt quét chưa thấy) thì quét trước,
      // kẻo ghi lại một note mới ở tên cũ.
      const prev = st.sessions[s.id];
      const known = prev ? await readOrNull(join(dir, prev.file)).catch(() => null) : null;
      wait = known !== null && isManaged(known) && frontmatterId(known) === s.id ? false : mustWait(await this.pullSessions(vault, st, errors), s.id);
    }
    if (wait) return;
    const file = noteFileName(s.title, s.createdAt, s.id);
    const w = await writeRenamed(dir, file, st.sessions[s.id]?.file, (ex) => renderSessionNote(s, ex, st.sessionNotes[s.id]), s.id);
    const note = userNotesOf(w.text);
    if (note) st.sessionNotes[s.id] = note;
    else delete st.sessionNotes[s.id];
    const before = st.sessions[s.id]?.file;
    st.sessions[s.id] = { file: w.file, hash: hash(w.text), mtime: w.mtime, pre: [], post: [] };
    await this.sessionRenamed(st, s.id, before, w.file);
    st.sessionExports = st.sessionExports.filter((x) => x !== s.id);
  }


  /** Trước khi ghi đè, kéo các chỗ người học vừa sửa về; rồi ghi note của các mệnh đề và hàng xóm. */
  exportClaims(ids: string[]): Promise<void> {
    return this.run(async () => {
      const vault = await this.d.vaultPath();
      if (!vault || !ids.length) return;
      const st = await this.loadFor(vault).catch(async (e) => { await this.remember({ claims: ids }); throw e; });
      const errors: string[] = [];
      const owe = (xs: string[]) => { st.dirty = [...new Set([...st.dirty, ...xs.filter((id) => !st.pendingDeletes.includes(id))])]; };
      // Ghi nợ xuống đĩa trước mọi bước có thể lỗi (đọc đồ thị, thao tác với vault): lỗi ở đâu thì lượt sau vẫn ghi nốt.
      owe(ids);
      await this.save(st);
      try {
        // Hàng xóm (cần ghi lại link) thêm vào nợ khi đọc được đồ thị.
        const g = await this.d.graph.load();
        owe(g.edges.filter((e) => ids.includes(e.from) || ids.includes(e.to)).flatMap((e) => [e.from, e.to]));
        const pulled = await this.pullClaims(vault, st, errors);
        await this.writeRound(vault, st, once(this.d.sessions), errors, pulled, ids);
      } catch (e) {
        errors.push(`Chưa ghi được note mệnh đề: ${(e as Error).message}. Sẽ thử lại.`);
        throw e;
      } finally {
        if (errors.length) st.errors = errors;
        await this.save(st);
      }
    });
  }

  /** Quét vault: áp các note mệnh đề người học đã sửa, ghi nhận note bị xóa, đọc ghi chú của các buổi học. */
  pull(): Promise<SyncStatus> {
    return this.run(async () => {
      const vault = await this.d.vaultPath();
      if (!vault) return this.statusOf(emptyState(), false);
      const st = await this.loadFor(vault);
      const errors: string[] = [];
      try {
        const pulled = await this.pullClaims(vault, st, errors);
        await this.writeRound(vault, st, once(this.d.sessions), errors, pulled);
        await this.retryProfile(vault, st, errors);
        const scan = await this.pullSessions(vault, st, errors);
        // Note buổi học đã bị hoãn ghi: ghi lại khi lượt quét này đã chắc note nào là của buổi đó.
        for (const id of [...st.sessionExports]) {
          if (mustWait(scan, id)) continue;
          let s: Session | null | undefined;
          try {
            s = await this.d.session?.(id);
          } catch (e) {
            errors.push(`Chưa ghi được note của một buổi học: không đọc được buổi học (${(e as Error).message}). Sẽ thử lại.`);
            continue;
          }
          if (!s || s.kind !== "learn") {
            if (this.d.session) st.sessionExports = st.sessionExports.filter((x) => x !== id);
            continue;
          }
          await this.writeSession(vault, st, s, errors, scan).catch((e: Error) => errors.push(`Chưa ghi được note buổi học "${s.title}": ${e.message}. Sẽ thử lại.`));
        }
      } catch (e) {
        errors.push(`Không đọc được vault: ${(e as Error).message}`);
      }
      st.lastSync = this.now();
      st.errors = errors;
      await this.save(st);
      return this.statusOf(st, true);
    });
  }

  /** Trạng thái đồng bộ của vault đang dùng. Tắt Obsidian thì rỗng: note chờ xóa của vault cũ không hiện, cũng không xử lý được. */
  async status(): Promise<SyncStatus> {
    const vault = await this.d.vaultPath();
    return vault ? this.statusOf(await this.loadFor(vault), true) : this.statusOf(emptyState(), false);
  }

  private async statusOf(st: State, enabled: boolean): Promise<SyncStatus> {
    const g = await this.d.graph.load();
    const byId = new Map(g.claims.map((c) => [c.id, c.text]));
    // Buổi đã bị xóa (hay không phải buổi học) thì thôi chờ; buổi đọc lỗi vẫn đang chờ, lượt sau ghi lại.
    const waiting = await Promise.all(st.sessionExports.map((id) => this.d.session?.(id).then((s) => s?.kind === "learn", () => true) ?? true));
    return {
      enabled,
      waitingSessions: waiting.filter(Boolean).length,
      lastSync: st.lastSync,
      pendingDeletes: st.pendingDeletes.filter((id) => byId.has(id)).map((id) => ({ id, text: byId.get(id)! })),
      errors: st.errors,
    };
  }

  /** Xóa hẳn khỏi đồ thị (kèm cạnh; thẻ ôn giữ lại nhưng bỏ liên kết) hoặc ghi lại note cho các mệnh đề đang chờ. */
  resolveDeletes(ids: string[], action: "delete" | "restore"): Promise<SyncStatus> {
    return this.run(async () => {
      const vault = await this.d.vaultPath();
      if (!vault) return this.statusOf(emptyState(), false);
      const st = await this.loadFor(vault);
      const errors: string[] = [];
      // Khôi phục mệnh đề mà lần xóa trước chưa gỡ được khỏi đồ thị: hủy ý định xóa đó trước khi làm nốt các lần xóa dở.
      if (action === "restore" && st.deleting.some((id) => ids.includes(id))) {
        const inGraph = new Set((await this.d.graph.load()).claims.map((c) => c.id));
        st.deleting = st.deleting.filter((id) => !(ids.includes(id) && inGraph.has(id)));
        await this.save(st);
      }
      // Kéo chỉnh sửa mới trong vault về trước khi ghi bất kỳ note nào, để không ghi đè lên chúng.
      const pulled = await this.pullClaims(vault, st, errors);
      const sessions = once(this.d.sessions);
      if (!pulled.complete) {
        // Chưa đọc trọn thư mục: không biết chắc note nào còn, note nào mất, nên chưa xóa hay khôi phục gì.
        errors.push("Chưa đọc trọn thư mục note trong vault; chưa xóa hay khôi phục, hãy thử lại sau.");
        await this.writeRound(vault, st, sessions, errors, pulled);
        st.errors = errors;
        await this.save(st);
        return { ...(await this.statusOf(st, true)), actionErrors: errors, done: 0 };
      }
      await this.writeRound(vault, st, sessions, errors, pulled);
      const chosen = ids.filter((id) => st.pendingDeletes.includes(id));
      // Mệnh đề đã bị xóa khỏi đồ thị ở lần trước nhưng bước gỡ thẻ bị cắt ngang: gỡ nốt (gỡ lại cũng vô hại).
      const inGraph = new Set((await this.d.graph.load()).claims.map((c) => c.id));
      const leftover = ids.filter((id) => !inGraph.has(id));
      if (action === "delete" && leftover.length) await this.d.cards.unlinkClaims(leftover);
      // Trang còn hiện danh sách cũ, trong khi lượt quét nền đã làm nốt một lần xóa dở: nói rõ là không khôi phục được nữa.
      if (action === "restore" && leftover.length) errors.push(`${leftover.length} mệnh đề đã bị xóa hẳn khỏi đồ thị (lần xóa đã chọn trước đó đã làm xong), không khôi phục được nữa.`);
      if (chosen.length && action === "delete") {
        const gone = new Set(chosen);
        // Ghi lại việc sắp làm trước khi làm: bị cắt ngang ở bước nào (ghi đồ thị, gỡ thẻ, ghi note hàng xóm) thì lượt đồng
        // bộ sau vẫn biết để làm nốt, kể cả khi người học đã tải lại trang và không còn thấy mệnh đề trong danh sách chờ.
        const neighbors = removeClaims(await this.d.graph.load(), gone).touched.filter((id) => !gone.has(id));
        st.deleting = [...new Set([...st.deleting, ...chosen])];
        st.dirty = [...new Set([...st.dirty, ...neighbors])];
        await this.save(st);
        await this.finishDeletes(st);
        st.pendingDeletes = st.pendingDeletes.filter((id) => !gone.has(id));
        // Chỉ ghi lại đúng các note có liên kết đổi; không lan sang hàng xóm của chúng.
        if (neighbors.length) await this.writeClaims(vault, st, [], sessions, errors, { skip: pulled.unreadable, exact: neighbors });
      } else if (chosen.length) {
        // Bỏ khỏi danh sách chờ trước khi ghi, để chính các note này được ghi lại; hàng xóm còn chờ xóa thì vẫn không ghi.
        st.pendingDeletes = st.pendingDeletes.filter((id) => !chosen.includes(id));
        await this.writeClaims(vault, st, chosen, sessions, errors, { skip: pulled.unreadable });
      }
      if (errors.length) st.errors = errors;
      await this.save(st);
      return { ...(await this.statusOf(st, true)), actionErrors: errors, done: chosen.length };
    });
  }

  /**
   * Đọc note mệnh đề có mtime đổi; trả các mệnh đề cần ghi lại (touched) và các mệnh đề có note đọc lỗi ở lượt này
   * (unreadable): lượt này không được ghi đè note đó, vì có thể chứa chỉnh sửa chưa kéo về được. Cập nhật st tại chỗ.
   */
  /**
   * Làm nốt các lần xóa hẳn còn dở (st.deleting): gỡ mệnh đề (kèm trọn bước suy luận mất tiền đề) khỏi đồ thị, gỡ liên kết
   * thẻ, quên note của chúng. Làm lại một bước đã xong thì vô hại.
   */
  private async finishDeletes(st: State): Promise<void> {
    if (!st.deleting.length) return;
    const gone = new Set(st.deleting);
    await this.d.graph.change((g) => {
      if (!g.claims.some((c) => gone.has(c.id))) return { graph: g, out: null };
      const r = removeClaims(g, gone);
      return { graph: { ...g, claims: r.claims, edges: r.edges }, out: null };
    });
    await this.d.cards.unlinkClaims([...gone]);
    for (const id of gone) delete st.claims[id];
    st.deleting = [];
    await this.save(st);
  }

  private async pullClaims(vault: string, st: State, errors: string[]): Promise<Pulled> {
    await this.finishDeletes(st).catch((e: Error) => errors.push(`Chưa xóa xong mệnh đề đã chọn xóa: ${e.message}. Sẽ thử lại.`));
    const none = new Set<string>();
    const dir = join(vault, DIR, KNOWLEDGE);
    let listing: string[];
    try {
      listing = await readdir(dir);
    } catch (e) {
      // Thiếu cả thư mục (vault chưa mở, ổ chưa gắn…) thì không coi là người học xóa hết note.
      const fresh = (e as NodeJS.ErrnoException).code === "ENOENT" && !Object.keys(st.claims).length;
      if (!fresh) errors.push(`Không đọc được thư mục ${dir}: ${(e as Error).message}`);
      return { touched: [], unreadable: none, complete: fresh };
    }
    const { same, changed, unreadable } = await scanNotes(dir, listing, st.claims);
    const seen = new Set(same);
    // Note đọc lỗi vẫn còn trong vault: giữ nguyên lần này, không ghi đè, thử lại ở lần quét sau. Note đọc lỗi mà chưa biết
    // của mệnh đề nào (người học vừa đổi tên file) thì không kết luận được note nào đã bị xóa.
    const skip = new Set<string>();
    let unknownUnreadable = false;
    for (const u of unreadable) {
      errors.push(`Không đọc được note "${u.file}": ${u.error}. Giữ nguyên, sẽ thử lại ở lần quét sau.`);
      if (u.id) {
        seen.add(u.id);
        skip.add(u.id);
      } else {
        unknownUnreadable = true;
      }
    }
    const edited: { parsed: ParsedClaimNote; mtime: number; last: { pre: string[]; post: string[]; steps?: string[] } }[] = [];
    const firstSeen: ParsedClaimNote[] = [];
    // Mốc "đã đọc" của từng note chỉ được ghi vào st sau khi đồ thị đã nhận chỉnh sửa; ghi đồ thị lỗi thì lần sau đọc lại.
    const updates: Record<string, State["claims"][string]> = {};
    // Gom theo lh_id: nhiều note cùng một mệnh đề (người học nhân bản note, file xung đột của dịch vụ đồng bộ) thì chỉ theo
    // note app biết; không có note app biết mà có nhiều bản thì không đoán, giữ nguyên đồ thị và báo. Không thì mỗi lượt áp
    // một bản, đồ thị đổi qua đổi lại.
    const byId = new Map<string, { file: string; mtime: number; raw: string; parsed: ParsedClaimNote }[]>();
    for (const n of changed) {
      const parsed = parseClaimNote(n.raw);
      if (parsed.id) byId.set(parsed.id, [...(byId.get(parsed.id) ?? []), { ...n, parsed }]);
    }
    const picked: { file: string; mtime: number; raw: string; parsed: ParsedClaimNote }[] = [];
    for (const [id, notes] of byId) {
      // Note app biết của mệnh đề này đọc lỗi ở lượt này: chưa biết nó còn là note thật không, nên không theo bản nào khác.
      if (skip.has(id)) continue;
      const prev = st.claims[id];
      const own = prev && notes.find((n) => n.file === prev.file);
      const extra = notes.filter((n) => n !== own);
      const ownUnchanged = same.includes(id);
      if (own || (!ownUnchanged && notes.length === 1)) picked.push(own ?? notes[0]);
      else if (!ownUnchanged) {
        seen.add(id);
        skip.add(id);
      }
      const known = ownUnchanged || own;
      const dupes = known ? extra : notes.length > 1 ? notes : [];
      if (dupes.length) {
        const what = dupes.map((n) => `"${n.file}"`).join(", ");
        errors.push(known
          ? `Có note trùng mệnh đề với "${prev!.file}" (${what}): chỉ theo "${prev!.file}", bỏ qua bản trùng. Hãy gộp tay và xóa bản thừa.`
          : `Có ${dupes.length} note cùng một mệnh đề (${what}): không biết bản nào là note thật, giữ nguyên đồ thị. Hãy giữ một bản, xóa các bản thừa.`);
      }
    }
    const renamed: string[] = [];
    for (const { file, mtime, raw, parsed } of picked) {
      if (!parsed.id) continue;
      seen.add(parsed.id);
      const prev = st.claims[parsed.id];
      if (prev && prev.file !== file) renamed.push(parsed.id);
      const h = hash(raw);
      if (!prev) firstSeen.push(parsed);
      else if (prev.hash !== h) edited.push({ parsed, mtime, last: { pre: prev.pre, post: prev.post, steps: prev.steps } });
      updates[parsed.id] = { file, hash: h, mtime, pre: prev?.pre ?? [], post: prev?.post ?? [], ...(prev?.steps ? { steps: prev.steps } : {}) };
    }
    const files = Object.fromEntries([...Object.entries(st.claims), ...Object.entries(updates)].map(([id, e]) => [id, e.file]));

    // Note sửa sau cùng thắng khi hai note nói khác nhau về cùng một cạnh.
    edited.sort((a, b) => a.mtime - b.mtime);
    const now = this.now();
    // Không có note nào đổi thì không ghi lại graph.json (lần quét mỗi phút thường là vậy).
    const shown = new Map<string, { pre: string[]; post: string[]; steps: string[] }>();
    const touched = !edited.length && !firstSeen.length ? [] : await this.d.graph.change((g) => {
      let graph = g;
      const out = new Set<string>();
      for (const { parsed, last } of edited) {
        const r = applyClaimNote(graph, parsed, now, last, files);
        if (r.shown && parsed.id) shown.set(parsed.id, r.shown);
        graph = r.graph;
        r.touched.forEach((x) => out.add(x));
        errors.push(...r.errors);
        // Phần sửa không áp được (câu trống, link tạo vòng…) thì ghi lại note về đúng đồ thị, để note và đồ thị không lệch nhau.
        if (r.errors.length && parsed.id) out.add(parsed.id);
      }
      // Note có từ trước khi bật đồng bộ: chỉ lấy phần ghi chú, không coi phần còn lại là sửa đổi.
      for (const p of firstSeen) graph = { ...graph, claims: graph.claims.map((c) => (c.id === p.id ? { ...c, userNote: p.note || null } : c)) };
      return { graph, out: [...out] };
    });

    Object.assign(st.claims, updates);
    const g = await this.d.graph.load();
    // Note đổi tên: note của các mệnh đề nối với nó còn link tên cũ (link gãy, lần đọc sau tưởng người học bỏ link); ghi lại chúng.
    // Đầu kia của mọi cạnh có một đầu đổi tên, kể cả khi đầu kia cũng vừa đổi tên (note của nó vẫn link tên cũ của đầu này).
    const near = g.edges.flatMap((e) => [...(renamed.includes(e.from) ? [e.to] : []), ...(renamed.includes(e.to) ? [e.from] : [])]).filter((x) => st.claims[x]);
    st.dirty = [...new Set([...st.dirty, ...near])];
    // Note vừa nhập: mốc hash là của nội dung note này, nên cấu trúc bước đi kèm cũng phải là cấu trúc có trong chính note đó
    // (không phải của lần ghi note trước, cũng không phải cả đồ thị). Ghi lại note lỗi thì lần sau so với đúng bản người học
    // đang thấy: hoàn tác vẫn nhận ra, và bước app thêm mà note chưa hiện vẫn được giữ.
    for (const [id, s] of shown) {
      const e = st.claims[id];
      if (e) st.claims[id] = { ...e, ...s };
    }
    // Note có từ trước khi bật đồng bộ (hay vault vừa chuyển chỗ): ghi nhận cấu trúc chính note đó hiện, để lần sau người học
    // xóa link thì xóa được bước, còn bước đồ thị có mà note chưa hiện (thêm khi đồng bộ tắt) không bị coi là người học xóa.
    // Bảng tra tên note dựng một lần cho cả lượt (vault vừa chuyển chỗ: mọi note đều là lần đầu thấy).
    const resolve = firstSeen.length ? claimResolver(g, files) : null;
    for (const p of firstSeen) {
      const e = p.id ? st.claims[p.id] : undefined;
      if (e) st.claims[p.id!] = { ...e, ...noteStructure(p, resolve!) };
    }
    const exists = new Set(g.claims.map((c) => c.id));
    // Note đã xuất hiện lại (người học khôi phục từ thùng rác) thì thôi chờ xóa, trước mọi nhánh dừng sớm bên dưới.
    st.pendingDeletes = st.pendingDeletes.filter((id) => exists.has(id) && !seen.has(id));
    const known = Object.keys(st.claims).filter((id) => exists.has(id));
    if (known.length >= 3 && !known.some((id) => seen.has(id))) {
      // Không thấy note nào app từng ghi: nhiều khả năng thư mục bị chuyển chỗ hoặc thay cả, không phải người học xóa từng note.
      // Chưa trọn (complete: false): lượt này không ghi note và không xác nhận xóa từ danh sách chờ cũ.
      errors.push(`Không thấy note nào app đã ghi trong ${dir}; bỏ qua việc phát hiện note bị xóa ở lần quét này.`);
      return { touched, unreadable: skip, complete: false };
    }
    if (unknownUnreadable) {
      // Không biết file đọc lỗi là note nào: có thể chính là một note sắp được ghi. Lượt này không ghi và không xóa gì.
      errors.push("Có note không đọc được mà chưa biết thuộc mệnh đề nào; lượt này không ghi note và không phát hiện note bị xóa.");
      return { touched, unreadable: skip, complete: false };
    }
    for (const id of Object.keys(st.claims)) {
      if (seen.has(id)) continue;
      if (!exists.has(id)) delete st.claims[id];
      else if (!st.pendingDeletes.includes(id)) st.pendingDeletes.push(id);
    }
    return { touched, unreadable: skip, complete: true };
  }

  /** Note buổi đổi tên (app đổi, hay người học đổi trong Obsidian): các note mệnh đề có nguồn từ buổi này đang link tên cũ, đưa vào danh sách ghi lại. */
  private async sessionRenamed(st: State, id: string, before: string | undefined, after: string): Promise<void> {
    if (!before || before === after) return;
    const from = (await this.d.graph.load()).claims.filter((c) => c.sources.some((x) => x.sessionId === id)).map((c) => c.id);
    st.dirty = [...new Set([...st.dirty, ...from.filter((x) => st.claims[x])])];
  }

  /**
   * Đọc các note buổi học có thay đổi: phần ghi chú của người học, và tên thật của note (người học đổi tên trong Obsidian).
   * Gom theo id buổi: note app biết còn nguyên, hay còn là note của buổi này, thì bản trùng id (bản sao, file xung đột của
   * dịch vụ đồng bộ) bị bỏ qua. Note app biết không còn là note của buổi (đã đổi tên, tên cũ nay là file khác) thì theo note
   * cùng id duy nhất còn lại. Nhiều bản, hay lượt quét chưa trọn: giữ nguyên (nhiều bản thì báo lỗi), và trả id đó để lượt ghi
   * note buổi chờ (kẻo tạo thêm một note nữa).
   */
  private async pullSessions(vault: string, st: State, errors: string[]): Promise<SessionScan> {
    const dir = join(vault, DIR, SESSIONS);
    let listingFailed = false;
    const listing = await readdir(dir).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT" || Object.keys(st.sessions).length) {
        errors.push(`Không đọc được thư mục ${dir}: ${e.message}`);
        listingFailed = true;
      }
      return [] as string[];
    });
    const { same, changed, unreadable } = await scanNotes(dir, listing, st.sessions);
    for (const u of unreadable) errors.push(`Không đọc được note "${u.file}": ${u.error}. Giữ nguyên, sẽ thử lại ở lần quét sau.`);
    const unreadableFiles = new Set(unreadable.map((u) => u.file));
    // Note đọc lỗi mà nhận ra được là của buổi nào (theo tên, kể cả tên chỉ khác hoa/thường).
    const unreadableIds = new Set(unreadable.flatMap((u) => (u.id ? [u.id] : [])));
    // Chưa đọc trọn thư mục (liệt kê lỗi, có file đọc lỗi chưa biết là note của buổi nào): note của một buổi có thể nằm trong
    // phần chưa đọc, nên chưa theo note nào khác ngoài note app biết.
    const incomplete = listingFailed || unreadable.some((u) => !u.id);
    const byId = new Map<string, typeof changed>();
    for (const n of changed) {
      const id = frontmatterId(n.raw);
      if (id) byId.set(id, [...(byId.get(id) ?? []), n]);
    }
    const unsure = new Set<string>();
    const confirmed = new Set(same);
    for (const [id, notes] of byId) {
      const prev = st.sessions[id];
      // Note app biết còn nguyên: bản kia là bản trùng, không đổi gì.
      if (prev && same.includes(id)) continue;
      // Note app biết đọc lỗi: chưa biết nó còn là note của buổi này không, chờ lượt sau.
      if (prev && (unreadableFiles.has(prev.file) || unreadableIds.has(id))) {
        unsure.add(id);
        continue;
      }
      const own = prev && notes.find((n) => n.file === prev.file);
      if (!own && (incomplete || notes.length > 1)) {
        // Nhiều bản cùng id mà không có note app biết (hay chưa đọc trọn thư mục): không đoán bản nào là thật, kể cả theo nội
        // dung (bản sao có từ trước vẫn mang đúng nội dung cũ) hay theo tên.
        unsure.add(id);
        if (notes.length > 1) errors.push(`Có ${notes.length} note cùng một buổi học (${notes.map((n) => `"${n.file}"`).join(", ")}): không biết bản nào là note thật. Giữ một bản, xóa các bản thừa.`);
        continue;
      }
      const pick = own || notes[0];
      const note = userNotesOf(pick.raw);
      if (note) st.sessionNotes[id] = note;
      else delete st.sessionNotes[id];
      st.sessions[id] = { file: pick.file, hash: hash(pick.raw), mtime: pick.mtime, pre: [], post: [] };
      confirmed.add(id);
      await this.sessionRenamed(st, id, prev?.file, pick.file);
    }
    // Note app biết không còn (hay đọc lỗi) mà không thấy note nào khác của buổi: lượt quét chưa trọn thì có thể nó nằm trong
    // phần chưa đọc, nên chưa ghi note mới cho buổi đó.
    for (const [id, e] of Object.entries(st.sessions)) {
      if (same.includes(id) || byId.has(id)) continue;
      if (incomplete || unreadableFiles.has(e.file) || unreadableIds.has(id)) unsure.add(id);
    }
    return { unsure, incomplete, confirmed };
  }


  /**
   * Ghi note của các mệnh đề `ids` và hàng xóm của chúng. Tên file giữ nguyên từ lần ghi đầu, kể cả khi câu mệnh đề đổi.
   * Mệnh đề đang chờ xác nhận xóa không bao giờ được ghi lại: người học đã xóa note đó và chưa quyết định.
   */
  /**
   * Ghi note sau khi đã kéo chỉnh sửa (pulled): `ids` kèm hàng xóm (thay đổi từ app), cùng pulled.touched và các note còn nợ
   * (st.dirty) đúng như vậy, không kèm hàng xóm. Lượt quét chưa trọn thì không ghi gì, chỉ ghi nợ cho lượt sau.
   */
  private async writeRound(vault: string, st: State, sessions: LoadSessions, errors: string[], pulled: Pulled, ids: string[] = []): Promise<void> {
    if (!pulled.complete) {
      // Nợ được ghi đúng từng mệnh đề (không lan sang hàng xóm), nên tính sẵn hàng xóm của ids ngay bây giờ: note ở đầu kia
      // của cạnh mới cũng cần ghi lại link.
      const g = ids.length ? await this.d.graph.load() : null;
      const near = g ? g.edges.filter((e) => ids.includes(e.from) || ids.includes(e.to)).flatMap((e) => [e.from, e.to]) : [];
      st.dirty = [...new Set([...st.dirty, ...ids, ...near, ...pulled.touched])];
      if (st.dirty.length) errors.push("Chưa đọc trọn thư mục note trong vault; hoãn ghi note tới lần đồng bộ sau.");
      return;
    }
    await this.writeClaims(vault, st, ids, sessions, errors, { skip: pulled.unreadable, exact: [...pulled.touched, ...st.dirty] });
  }

  /**
   * opts.exact: ghi đúng các mệnh đề này, không kèm hàng xóm. opts.skip: không được ghi ở lượt này (note đọc lỗi, có thể chứa
   * chỉnh sửa chưa kéo về); chúng vào danh sách nợ (st.dirty), cũng như note ghi lỗi.
   */
  private async writeClaims(vault: string, st: State, ids: string[], sessions: LoadSessions, errors: string[], opts: { skip?: Set<string>; exact?: string[] } = {}): Promise<void> {
    const exact = opts.exact ?? [];
    if (!ids.length && !exact.length) return;
    const dir = join(vault, DIR, KNOWLEDGE);
    const g = await this.d.graph.load();
    const want = new Set([...ids, ...exact]);
    for (const e of g.edges) if (ids.includes(e.from) || ids.includes(e.to)) want.add(e.from).add(e.to);
    // Mọi note sắp ghi vào nợ trước; ghi xong note nào mới bỏ note đó ra (tạo thư mục lỗi thì vẫn còn nợ cả).
    const dirty = new Set([...st.dirty, ...[...want].filter((id) => !st.pendingDeletes.includes(id))]);
    st.dirty = [...dirty];
    for (const id of opts.skip ?? []) want.delete(id);
    await mkdir(dir, { recursive: true });
    // Tên file cố định sau lần ghi đầu: câu mệnh đề đổi thì note vẫn giữ tên (câu mới vào aliases), link trong ghi chú
    // riêng của người học không bị gãy. Mệnh đề chưa có note thì đặt tên theo câu hiện tại.
    const fileOf = (x: Claim) => st.claims[x.id]?.file ?? claimFileName(x);
    // Link tới note buổi học theo tên file thật đã ghi (có thể là tên cũ), không suy lại từ tiêu đề.
    // Chỉ tải danh sách buổi khi thật sự có note cần ghi (mọi mệnh đề cần ghi có thể đang chờ xóa hay bị bỏ qua lượt này).
    let meta: Map<string, { title: string; createdAt: string; file: string | undefined }> | null = null;
    const metaOf = async () => (meta ??= new Map([...(await sessions())].map(([id, m]) => [id, { ...m, file: st.sessions[id]?.file }])));
    for (const c of g.claims) {
      if (!want.has(c.id) || st.pendingDeletes.includes(c.id)) continue;
      const file = fileOf(c);
      try {
        const known = st.claims[c.id]?.hash;
        const m = await metaOf();
        const w = await writeRenamed(dir, file, st.claims[c.id]?.file, (ex) => renderClaimNote(c, g, m, ex, fileOf), c.id, known ? (ex) => hash(ex) === known : undefined);
        st.claims[c.id] = {
          file: w.file, hash: hash(w.text), mtime: w.mtime,
          pre: premisesOf(g.edges, c.id), post: conclusionsOf(g.edges, c.id), steps: stepKeys(g.edges, c.id),
        };
        dirty.delete(c.id);
      } catch (e) {
        errors.push((e as Error).message);
        dirty.add(c.id);
        // Note vừa được sửa: quên mốc mtime để lần quét sau chắc chắn đọc lại nó (kể cả khi trình sửa giữ nguyên mtime).
        if (e instanceof NoteChanged && st.claims[c.id]) st.claims[c.id] = { ...st.claims[c.id], mtime: 0 };
      }
    }
    const exists = new Set(g.claims.map((c) => c.id));
    st.dirty = [...dirty].filter((id) => exists.has(id));
  }
}
