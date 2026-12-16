// Xuất buổi học và hồ sơ ra note Markdown trong vault Obsidian.
import { link as hardLink, readFile, unlink } from "node:fs/promises";
import { planToMermaid, returnStep, type NodeStatus } from "../shared/plan";
import type { Calibration, LearnerProfile, Question, Session } from "../shared/schemas";
import { LEVEL_LABEL, conclusionsOf, inferencesOf, level, type Claim, type GraphData } from "../shared/graph";
import { writeTextAtomic } from "./store/files";

export const NOTES = "## Ghi chú của tôi";
export const DIR = "LearnHarness";
export const SESSIONS = "Buổi học";
export const PROFILE_FILE = "Hồ sơ của tôi.md";

const LEVEL = { beginner: "Mới bắt đầu", basic: "Cơ bản", solid: "Vững", advanced: "Nâng cao" } as const;
const TOPIC = { solid: "vững", shaky: "lung lay", misconception: "hiểu sai", unknown: "chưa biết" } as const;
const GOAL = { deep: "Hiểu sâu", task: "Đủ để làm việc", review: "Ôn lại", check: "Kiểm tra mức độ" } as const;
const ROLE = { profile: "Hồ sơ", probe: "Dò", predict: "Đoán trước", check: "Kiểm tra", explain_back: "Tổng kết" } as const;
const DIM: Record<string, string> = {
  goals: "Mục tiêu và ý nghĩa", background: "Nền tảng", approach: "Cách tiếp cận cái mới", difficulty: "Khi gặp khó",
  metacognition: "Tự đánh giá", pace: "Nhịp độ và lịch học", representation: "Cách trình bày ưa thích",
  personality: "Tính cách khi học", tone: "Giọng dạy mong muốn", ai_habits: "Thói quen dùng AI",
};

/** Tên note: "<ngày> - <tiêu đề> (<6 ký tự đầu của id>).md"; id giúp hai buổi trùng tên trong một ngày không ghi đè nhau. */
export function noteFileName(title: string, createdAt: string, id?: string): string {
  const clean = title.replace(/[\\/:*?"<>|#^[\]]/g, "-").replace(/\s+/g, " ").trim().slice(0, 80).trim() || "Không tên";
  return `${createdAt.slice(0, 10)} - ${clean}${id ? ` (${id.slice(0, 6)})` : ""}.md`;
}

const yamlStr = (v: string) => (/^[\w.:-]+$/.test(v) ? v : JSON.stringify(v));

function frontmatter(fields: Record<string, string | null>): string {
  const lines = Object.entries(fields).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${k === "tags" || k === "aliases" ? v : yamlStr(v!)}`);
  return `---\nlh_managed: true\n${lines.join("\n")}\n---\n`;
}

/** Dòng mở phần người học tự viết, đúng như app ghi. */
const NOTES_EXACT = /^## Ghi chú của tôi[ \t]*\r?$/m;
/** Cùng dòng đó sau khi người học đổi cấp tiêu đề, hoa thường hay thêm dấu câu cuối: vẫn là phần của họ. */
const NOTES_LOOSE = /^[ \t]*#{1,6}[ \t]*ghi chú của tôi[ \t]*[:.!?…]*[ \t]*\r?$/imu;

/**
 * Dòng tiêu đề phần ghi chú của người học; null nếu không có. Ưu tiên đúng dòng app ghi: note cũ có thể còn dòng
 * "### Ghi chú của tôi" (bản cũ hạ cấp dòng đó trong bài giảng) nằm phía trên tiêu đề thật. Không có dòng đúng hẳn mà có
 * nhiều dòng gần giống thì không đoán (null): đoán nhầm dòng trong bài giảng là coi chữ bài giảng là ghi chú.
 */
export function notesHeading(text: string): { start: number; end: number } | null {
  const loose = NOTES_EXACT.test(text) ? [] : [...text.matchAll(new RegExp(NOTES_LOOSE.source, "gimu"))];
  const m = NOTES_EXACT.exec(text) ?? (loose.length === 1 ? loose[0] : null);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}
/** Không có dòng tiêu đề đúng hẳn mà có nhiều dòng gần giống: lý do notesHeading trả null, để báo cho rõ. */
export const notesHeadingMany = (text: string): boolean =>
  !NOTES_EXACT.test(text) && [...text.matchAll(new RegExp(NOTES_LOOSE.source, "gimu"))].length > 1;
/** Vị trí phần người học tự viết trong một note do app tạo, -1 nếu không có. */
export const notesStart = (text: string): number => notesHeading(text)?.start ?? -1;

/** Note đã có mà không còn tiêu đề ghi chú: không biết đâu là chữ của người học, nên không ghi đè. */
export class NotesHeadingMissing extends Error {
  constructor(many = false) {
    super(many
      ? `có nhiều dòng giống tiêu đề "${NOTES}" nên không biết dòng nào mở phần ghi chú của bạn; giữ nguyên note. Sửa dòng mở phần ghi chú thành đúng "${NOTES}" để app ghi tiếp note này`
      : `không thấy tiêu đề "${NOTES}" nên không biết đâu là ghi chú của bạn; giữ nguyên note. Thêm lại dòng đó phía trên phần ghi chú để app ghi tiếp note này`);
  }
}

/**
 * Giữ phần người học tự ghi (từ "## Ghi chú của tôi" trở xuống); note chưa có thì thêm mục rỗng, note có mà mất tiêu đề
 * thì không ghi (NotesHeadingMissing). Phần app viết (bài giảng, câu trả lời…) có dòng giống tiêu đề đó thì đổi thành chữ
 * đậm, để mốc chỉ có một: không thì lần ghi sau lấy nhầm mốc trong bài giảng, coi phần sau nó là ghi chú của người học, và
 * note phình ra mỗi lần ghi lại.
 */
function withNotes(body: string, existing: string | null, saved?: string | null): string {
  const own = body.replace(new RegExp(NOTES_LOOSE.source, "gimu"), "**Ghi chú của tôi**");
  const i = existing === null ? -1 : notesStart(existing);
  if (i >= 0) return `${own}\n${existing!.slice(i)}`;
  if (existing !== null) throw new NotesHeadingMissing(notesHeadingMany(existing));
  // Note chưa có (tạo lại sau khi bị xóa, khôi phục): điền lại ghi chú app đã đọc được, kẻo lần đọc sau coi là người học xóa nó.
  return `${own}\n${NOTES}\n${existing === null && saved ? `${saved}\n` : ""}`;
}

function answerLine(q: Question, s: Session): string {
  const e = s.events.find((x) => x.type === "answer" && x.answer.questionId === q.id);
  if (!e || e.type !== "answer") return "_(chưa trả lời)_";
  const a = e.answer;
  const what = a.dontKnow ? "Không biết" : q.kind === "choice" ? (q.options?.[a.choiceIndex ?? -1] ?? "?") : (a.text ?? "");
  const mark = e.correct === true ? " ✓" : e.correct === false ? " ✗" : "";
  const bits = [`**Trả lời:** ${what}${mark}`];
  if (a.confidence !== null) bits.push(`tự tin ${a.confidence}%`);
  const out = [`- ${bits.join(" · ")}`];
  if (a.thinking.trim()) out.push(`- _Suy nghĩ:_ ${a.thinking.trim()}`);
  if (e.correct === false && q.correctIndex !== null) out.push(`- _Đáp án đúng:_ ${q.options?.[q.correctIndex]}${q.explanation ? ` (${q.explanation})` : ""}`);
  if (e.assessment?.verdict === "partial") out.push("- _Đúng một phần_");
  if (e.assessment?.misconception) out.push(`- _Chỗ cần sửa:_ ${e.assessment.misconception}`);
  return out.join("\n");
}

export function renderSessionNote(s: Session, existing: string | null, savedNote?: string | null): string {
  const parts: string[] = [
    frontmatter({
      lh_id: s.id, kind: s.kind, goal_type: s.goalType, phase: s.phase, created: s.createdAt, updated: s.updatedAt,
      review_of: s.reviewOf, tags: "[learnharness]",
    }),
    `# ${s.title}`,
    `**Mục tiêu:** ${s.goal}  \n**Kiểu:** ${GOAL[s.goalType]}${s.context ? `  \n**Bối cảnh:** ${s.context}` : ""}`,
  ];
  if (s.materials.length) {
    parts.push(`## Tài liệu\n${s.materials.map((m) => `- ${m.name} (${m.chars.toLocaleString("vi-VN")} ký tự${m.truncated ? ", đã cắt bớt" : ""})`).join("\n")}`);
  }
  if (s.assessment) {
    const a = s.assessment;
    parts.push([
      "## Kết quả kiểm tra",
      `**Mức độ:** ${LEVEL[a.level]}`,
      a.summary,
      a.topics.map((t) => `- ${t.name}: ${TOPIC[t.status]} (${t.evidence})`).join("\n"),
      `Học tiếp từ: ${a.continueFrom}`,
      a.suggestions.map((x) => `- ${x}`).join("\n"),
    ].join("\n\n"));
  }
  if (s.probeSummary) parts.push(`## Hiểu biết ban đầu\n${s.probeSummary}`);
  if (s.plan) {
    const status: Record<string, NodeStatus> = {};
    for (const n of s.plan.nodes) status[n.id] = s.completedNodeIds.includes(n.id) ? "done" : n.id === s.currentNodeId ? "current" : "todo";
    const m = s.plan.metalearning;
    const list = (label: string, xs: string[]) => (xs.length ? `- **${label}:** ${xs.join("; ")}` : "");
    parts.push(`## Bức tranh lớn\n${s.plan.bigPicture}`);
    parts.push(["## Học cách học chủ đề này", `- **Vì sao:** ${m.why}`, list("Khái niệm", m.concepts), list("Sự kiện cần nhớ", m.facts), list("Quy trình", m.procedures), `- **Cách học:** ${m.how}`].filter(Boolean).join("\n"));
    parts.push(`## Lộ trình\n\`\`\`mermaid\n${planToMermaid(s.plan.nodes, status)}\n\`\`\``);
  }
  const log: string[] = [];
  for (const e of s.events) {
    if (e.type === "question" && e.role !== "profile") {
      log.push(`### ${ROLE[e.role]}${e.nodeId ? ` · ${e.nodeId}` : ""}\n${e.question.prompt}\n\n${answerLine(e.question, s)}`);
    } else if (e.type === "explanation") {
      const quotes = e.quotes?.length ? `\n\n**Trích từ tài liệu:**\n${e.quotes.map((q) => `> ${q.text}\n> — _${q.material}_`).join("\n\n")}` : "";
      log.push(`### Bài giảng · ${e.nodeId}${e.isRepair ? " (sửa hiểu sai)" : ""}\n${e.markdown}${quotes}`);
    } else if (e.type === "feedback") {
      log.push(`> ${e.text}`);
    } else if (e.type === "learner_message") {
      log.push(`### Bạn nhắn\n${e.text}`);
    } else if (e.type === "teacher_reply") {
      log.push(`### Gia sư trả lời\n${e.markdown}`);
    }
  }
  if (log.length) parts.push(`## Diễn biến\n\n${log.join("\n\n")}`);
  const open = s.openQuestions.filter((q) => q.status !== "answered");
  if (open.length) parts.push(`## Câu hỏi còn mở\n${open.map((q) => `- ${q.text}${q.status === "parked" ? ` (để sau${returnStep(s, q) ? `, trả lời ở bước "${returnStep(s, q)}"` : ""})` : ""}`).join("\n")}`);
  const fin = [...s.events].reverse().find((e) => e.type === "finish");
  if (fin && fin.type === "finish") {
    parts.push([
      "## Tổng kết", fin.feedback,
      fin.gaps.length ? `**Chỗ hổng:**\n${fin.gaps.map((g) => `- ${g}`).join("\n")}` : "",
      fin.nextSteps.length ? `**Bước tiếp:**\n${fin.nextSteps.map((g) => `- ${g}`).join("\n")}` : "",
    ].filter(Boolean).join("\n\n"));
  }
  return withNotes(parts.join("\n\n") + "\n", existing, savedNote);
}

export function renderProfileNote(p: LearnerProfile, c: Calibration, existing: string | null): string {
  const groups = new Map<string, typeof p.traits>();
  for (const t of p.traits) groups.set(t.dimension, [...(groups.get(t.dimension) ?? []), t]);
  const conf = { low: "thấp", medium: "vừa", high: "cao" } as const;
  const parts = [
    frontmatter({ kind: "profile", updated: p.updatedAt, tags: "[learnharness]" }),
    "# Hồ sơ của tôi",
    p.summary,
    `## Đặc điểm\n\n${[...groups].map(([d, ts]) => `### ${DIM[d] ?? d}\n${ts.map((t) => `- **${t.label}:** ${t.value} _(độ chắc ${conf[t.confidence]}; ${t.evidence})_`).join("\n")}`).join("\n\n")}`,
    `## Cách AI sẽ dạy tôi\n${p.teachingAdjustments.map((a) => `- ${a}`).join("\n")}`,
    c.answered
      ? `## Độ tự tin so với thực tế\n- Đã trả lời ${c.answered} câu được chấm\n- Tự tin trung bình ${c.avgConfidence}%\n- Tỉ lệ đúng ${c.accuracy}%\n- Chênh lệch ${c.gap}`
      : "## Độ tự tin so với thực tế\n_(chưa đủ dữ liệu)_",
  ];
  return withNotes(parts.join("\n\n") + "\n", existing);
}

export const KNOWLEDGE = "Kiến thức";
const KIND_VI = { concept: "khái niệm", fact: "điều cần nhớ", procedure: "cách làm" } as const;

/** Tên note mệnh đề: "<rút gọn> (<6 ký tự id>).md". */
export function claimFileName(c: Pick<Claim, "id" | "text">): string {
  const clean = c.text.replace(/\$[^$]*\$/g, (m) => m.slice(1, -1)).replace(/[\\/:*?"<>|#^[\]$]/g, "-").replace(/\s+/g, " ").trim().slice(0, 60).trim() || "Mệnh đề";
  return `${clean} (${c.id.slice(0, 6)}).md`;
}
const link = (file: string) => `[[${file.replace(/\.md$/i, "")}]]`;

/** Note của một mệnh đề: tiền đề, kết luận và buổi học gốc đều là [[wikilink]], để graph view của Obsidian là mind graph. */
/**
 * fileOf: tên file note của một mệnh đề. Đồng bộ Obsidian giữ tên file cố định sau khi tạo (đổi tên từ ngoài làm gãy
 * link trong ghi chú riêng của người học), nên link phải theo tên file thật chứ không tính lại từ câu mệnh đề.
 */
export function renderClaimNote(
  c: Claim, g: GraphData, sessions: Map<string, { title: string; createdAt: string; file?: string }>, existing: string | null,
  fileOf: (c: Claim) => string = claimFileName,
): string {
  const byId = new Map(g.claims.map((x) => [x.id, x]));
  // Mỗi bước suy luận dẫn tới mệnh đề này là một dòng; bước nhiều tiền đề ghi "[[A]] ∧ [[B]]" (cần cả hai cùng lúc).
  const pre = inferencesOf(g.edges.filter((e) => e.to === c.id))
    .map((x) => x.premises.map((id) => byId.get(id)).filter((k): k is Claim => !!k))
    .filter((xs) => xs.length);
  const post = conclusionsOf(g.edges, c.id).map((id) => byId.get(id)).filter((x): x is Claim => !!x);
  const srcs = [...new Set(c.sources.map((s) => s.sessionId).filter((x): x is string => !!x))].map((id) => {
    const s = sessions.get(id);
    // Tên thật của note buổi học (có thể giữ tên cũ khi tên mới vướng file khác); chưa xuất lần nào thì suy từ tiêu đề.
    return s ? link(s.file ?? noteFileName(s.title, s.createdAt, id)) : null;
  }).filter(Boolean);
  // Ghi chú của chính người học trong vault: link tới note gốc (bỏ đuôi .md).
  for (const n of new Set(c.sources.map((s) => s.note).filter((x): x is string => !!x))) srcs.push(`[[${n.replace(/\.(md|markdown|txt)$/i, "")}]]`);
  const m = level(c);
  const body = [
    frontmatter({
      lh_id: c.id, loai: KIND_VI[c.kind], muc_hieu: LEVEL_LABEL[m], tags: "[learnharness/kien-thuc]",
      // Tên file giữ nguyên khi câu đổi: thêm câu mới làm bí danh để vẫn tìm và link được bằng câu mới trong Obsidian.
      aliases: fileOf(c) === claimFileName(c) ? null : JSON.stringify([c.text]),
    }),
    c.text,
    "",
    pre.length ? `## Tiền đề\n${pre.map((xs) => `- ${xs.map((x) => link(fileOf(x))).join(" ∧ ")}`).join("\n")}\n` : "",
    post.length ? `## Dẫn tới\n${post.map((x) => `- ${link(fileOf(x))}`).join("\n")}\n` : "",
    srcs.length ? `## Học ở buổi\n${srcs.map((x) => `- ${x}`).join("\n")}\n` : "",
    c.evidence.total ? `Câu kiểm tra: đúng ${c.evidence.correct}/${c.evidence.total}.\n` : "",
  ].filter((x) => x !== "").join("\n");
  return withNotes(body, existing, c.userNote);
}

/**
 * Đọc file; chỉ khi file không tồn tại (ENOENT) mới trả null. Lỗi khác (không có quyền, ổ Windows đang bận, lỗi đọc…) thì
 * ném ra: coi một note đọc lỗi là note chưa có thì lần ghi sau sẽ đè mất phần ghi chú người học tự viết.
 */
export async function readOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/**
 * Tách frontmatter (khối --- ở đầu file) khỏi thân note. Bỏ BOM và đổi CRLF thành LF trước, vì trình soạn thảo trên
 * Windows có thể lưu note như vậy. Mọi chỗ đọc frontmatter dùng chung hàm này: chỗ nhận BOM, chỗ không thì một note
 * vừa được coi là của app vừa không đọc được lh_id, nên bị báo là đã xóa. fm là null nếu note không có frontmatter.
 */
export function splitFrontmatter(raw: string): { fm: string | null; body: string } {
  const t = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  // Khối đóng ở dòng "---" đầu tiên sau dòng mở. Phần nội dung (kèm dấu xuống dòng của nó) được thử bỏ qua trước, để
  // khối rỗng ("---" ngay dòng sau) không kéo dài tới một đường kẻ ngang "---" ở thân note.
  const m = t.match(/^---[ \t]*\n(?:([\s\S]*?)\n)??---[ \t]*(?:\n|$)/);
  return m ? { fm: m[1] ?? "", body: t.slice(m[0].length) } : { fm: null, body: t };
}

/** Note do LearnHarness tạo: frontmatter có dòng lh_managed: true; dòng đó ở thân note thì không tính. */
export const isManaged = (text: string): boolean => {
  const { fm } = splitFrontmatter(text);
  return fm !== null && /^lh_managed: true[ \t]*$/m.test(fm);
};

/** Ghi note do app quản lý; trả nội dung đã ghi. Không bao giờ ghi đè file người học tự tạo. */
/** lh_id trong frontmatter của note (mục mà note thuộc về); null nếu không có. */
export function noteOwner(text: string): string | null {
  return splitFrontmatter(text).fm?.match(/^lh_id:\s*"?([^"\n]+?)"?\s*$/m)?.[1] ?? null;
}

/** Note đã khác bản app quét được: không ghi, chờ lần đồng bộ sau đọc chỉnh sửa vào. */
export class NoteChanged extends Error {}

/** Ổ không có hard link (một số ổ mạng, FAT): không giữ được bản cũ theo cách này. */
const NO_LINKS = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "ENOSYS"]);

/**
 * Giữ bản hiện tại của note bằng một hard link ở tên "(xung đột)" chưa có ai dùng (đã có bản xung đột cũ thì "(xung đột 2)"…):
 * người học lưu tại chỗ đúng lúc app thay note thì nội dung mới vẫn còn ở đó. Trả tên đã giữ; ổ không hỗ trợ hard link thì null
 * (chỉ còn bước đọc lại ngay trước khi thay). Lỗi khác (quyền, ổ bận) thì ném: không thay note khi không giữ được bản cũ.
 */
export async function keepAside(path: string): Promise<string | null> {
  for (let i = 1; i <= 50; i++) {
    const name = path.replace(/(\.md)?$/i, ` (xung đột${i > 1 ? ` ${i}` : ""})$1`);
    try {
      await hardLink(path, name);
      return name;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? "";
      if (code === "EEXIST") continue;
      if (NO_LINKS.has(code)) return null;
      throw new NoteChanged(`Chưa ghi ${path}: không giữ được bản cũ của note (${(e as Error).message}); sẽ thử lại ở lần đồng bộ sau.`);
    }
  }
  throw new NoteChanged(`Chưa ghi ${path}: đã có quá nhiều bản "(xung đột)" bên cạnh; hãy gộp và xóa bớt rồi đồng bộ lại.`);
}

export async function writeManaged(path: string, render: (existing: string | null) => string, id?: string, unchanged?: (existing: string) => boolean): Promise<string> {
  const existing = await readOrNull(path);
  if (existing !== null && !isManaged(existing)) {
    throw new Error(`Không ghi đè ${path}: file không có lh_managed: true (không phải note do LearnHarness tạo).`);
  }
  // Note của app nhưng thuộc mục khác (lh_id khác), hay không có lh_id (app luôn ghi lh_id nên đó không phải note của mục
  // này): không ghi đè, kẻo mất nội dung và ghi chú của nó.
  const owner = existing === null ? null : noteOwner(existing);
  if (id && existing !== null && owner !== id) {
    throw new Error(owner ? `Không ghi đè ${path}: đó là note của mục khác (lh_id ${owner}).` : `Không ghi đè ${path}: note không có lh_id nên không biết là của mục nào.`);
  }
  // Note đã khác bản app vừa quét (người học lưu một chỉnh sửa giữa lúc quét và lúc ghi): không dựng lại từ đồ thị cũ đè lên,
  // để lần đồng bộ sau đọc chỉnh sửa đó vào.
  if (existing !== null && unchanged && !unchanged(existing)) {
    throw new NoteChanged(`Chưa ghi ${path}: note vừa được sửa sau lần quét; giữ nguyên, sẽ đọc ở lần đồng bộ sau.`);
  }
  let text: string;
  try {
    text = render(existing);
  } catch (e) {
    if (e instanceof NotesHeadingMissing) throw new Error(`Chưa ghi ${path}: ${e.message}.`);
    throw e;
  }
  // Người học lưu note trong lúc app ghi: ngay trước khi thay, đọc lại; đã khác bản vừa đọc thì không thay. Còn một khe rất
  // nhỏ giữa lần đọc lại và lúc thay: giữ bản cũ bằng một hard link, thay xong mà bản đó khác bản app đã đọc thì để nó lại
  // thành note "(xung đột)" cho người học gộp tay, không mất chỉnh sửa.
  let conflict: string | null = null;
  const recheck = async () => {
    if (existing === null) return;
    const now = await readOrNull(path);
    if (now !== existing) throw new NoteChanged(`Chưa ghi ${path}: note vừa được sửa trong lúc app ghi; giữ nguyên, sẽ đọc ở lần đồng bộ sau.`);
    conflict = await keepAside(path);
  };
  // Tên còn trống lúc đọc: tạo mới mà không thay một file người học vừa tạo ở đúng tên đó.
  await writeTextAtomic(path, text, undefined, existing === null, recheck).catch(async (e: NodeJS.ErrnoException) => {
    if (conflict) await unlink(conflict).catch(() => {});
    if (e.code === "EEXIST") throw new Error(`Chưa ghi ${path}: vừa có file ở tên này; giữ nguyên file đó, sẽ thử lại ở lần đồng bộ sau.`);
    throw e;
  });
  const kept: string | null = conflict;
  if (kept) {
    if ((await readOrNull(kept).catch(() => null)) === existing) await unlink(kept).catch(() => {});
    else console.warn(`Obsidian: ${path} được sửa đúng lúc app ghi; bản của người học giữ ở "${kept}".`);
  }
  return text;
}
