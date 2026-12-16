import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { isManaged, noteFileName, notesHeading, renderProfileNote, renderSessionNote, splitFrontmatter } from "../server/obsidian";
import { cleanNote } from "../server/importer";
import type { Assessment, LearnerProfile, Session } from "../shared/schemas";
import { answer, choiceQ, makeSession, openQ, asRoot } from "./helpers";
import { ObsidianSync } from "../server/obsidian-sync";
import { userNotesOf } from "../server/obsidian-notes";
import { CardStore } from "../server/store/cards";
import { GraphStore } from "../server/store/graph";

/** ObsidianSync với kho dữ liệu tạm, chỉ để ghi note (không có mệnh đề). */
async function syncFor(vault: string | null): Promise<ObsidianSync> {
  const dir = await mkdtemp(join(tmpdir(), "lh-sync-data-"));
  return new ObsidianSync({ dir, graph: new GraphStore(dir), cards: new CardStore(dir), vaultPath: async () => vault, sessions: async () => new Map() });
}


const at = "2026-12-10T08:00:00.000Z";
const full = (): Session => makeSession({
  title: "Đạo hàm", phase: "done", reviewOf: "root1",
  plan: { message: "m", bigPicture: "Hộp đen: hàm vào, độ dốc ra", metalearning: { why: "Đọc paper ML", concepts: ["Độ dốc"], facts: ["d/dx x² = 2x"], procedures: ["Quy tắc lũy thừa"], how: "đoán rồi giảng" },
    nodes: [{ id: "a", title: "Độ dốc", summary: "s", dependsOn: [] }, { id: "b", title: "Giới hạn", summary: "s", dependsOn: ["a"] }] },
  planAccepted: true, completedNodeIds: ["a", "b"],
  events: [
    { id: "1", at, type: "question", role: "predict", nodeId: "a", dimension: null, question: choiceQ({ id: "p1", prompt: "Đoán độ dốc?" }) },
    { id: "2", at, type: "answer", answer: answer({ questionId: "p1", choiceIndex: 1, confidence: 75, thinking: "nhẩm" }), correct: true },
    { id: "3", at, type: "explanation", nodeId: "a", markdown: "Độ dốc là **tăng y / tăng x**.", isRepair: false, stepSummary: "s", method: "intuition" },
    { id: "4", at, type: "question", role: "explain_back", nodeId: null, dimension: null, question: openQ({ id: "e1" }) },
    { id: "5", at, type: "answer", answer: answer({ questionId: "e1", text: "Đạo hàm là độ dốc tức thời" }), correct: null },
    { id: "6", at, type: "finish", feedback: "Tốt", gaps: ["Thiếu giới hạn"], nextSteps: ["Làm x³"] },
  ],
});

test("noteFileName replaces forbidden characters and caps the title part at 80 chars", () => {
  expect(noteFileName('a/b:c*d?"e<f>g|h#i^j[k]l\\m   n', at)).toBe("2026-12-10 - a-b-c-d--e-f-g-h-i-j-k-l-m n.md");
  const long = noteFileName("x".repeat(200), at);
  expect(long).toBe(`2026-12-10 - ${"x".repeat(80)}.md`);
});

test("renderSessionNote has lh_managed frontmatter, big picture, metalearning, a ```mermaid block, Q&A with confidence, explanations and the finish section", () => {
  const n = renderSessionNote(full(), null);
  expect(n.startsWith("---\nlh_managed: true\n")).toBe(true);
  for (const x of ["lh_id: s1", "kind: learn", "goal_type: deep", "phase: done", "review_of: root1", "tags: [learnharness]",
    "Hộp đen: hàm vào, độ dốc ra", "Đọc paper ML", "```mermaid", "graph TD", "Đoán độ dốc?", "75%", "nhẩm",
    "Độ dốc là **tăng y / tăng x**.", "Đạo hàm là độ dốc tức thời", "Thiếu giới hạn", "Làm x³", "## Ghi chú của tôi"]) expect(n).toContain(x);
});

test("renderSessionNote of a check session has '## Kết quả kiểm tra' with level, topics and continueFrom, and lists materials", () => {
  const assessment: Assessment = { level: "basic", summary: "Nắm cơ bản", topics: [{ name: "Độ dốc", status: "solid", evidence: "đúng" }, { name: "Giới hạn", status: "misconception", evidence: "sai" }], continueFrom: "Giới hạn", suggestions: ["Ôn giới hạn"] };
  const n = renderSessionNote(makeSession({ goalType: "check", phase: "report", assessment, materials: [{ id: "m", name: "chuong2.pdf", kind: "pdf", chars: 1000, truncated: true, addedAt: at }] }), null);
  for (const x of ["## Kết quả kiểm tra", "Cơ bản", "Độ dốc", "Giới hạn", "Học tiếp từ: Giới hạn", "Ôn giới hạn", "chuong2.pdf", "đã cắt bớt"]) expect(n).toContain(x);
  expect(n).not.toContain("review_of");
});

test("re-render keeps everything from '## Ghi chú của tôi' down; refuses a note that lost the heading", () => {
  const old = `${renderSessionNote(full(), null).split("## Ghi chú của tôi")[0]}## Ghi chú của tôi\n\nGhi chú tay [[Link]]\n`;
  const again = renderSessionNote({ ...full(), title: "Mới" }, old);
  expect(again.endsWith("## Ghi chú của tôi\n\nGhi chú tay [[Link]]\n")).toBe(true);
  // Không biết chữ nào là của người học: ghi lại thì mất (trước đây app thêm một mục rỗng và bỏ phần cũ).
  expect(() => renderSessionNote(full(), "---\nlh_managed: true\n---\nkhông có mục ghi chú")).toThrow("Ghi chú của tôi");
});

test("a lesson that contains the '## Ghi chú của tôi' heading does not make the note grow on each export, and the learner's notes stay theirs", () => {
  const s = full();
  s.events = [...s.events, { id: "7", at, type: "explanation", nodeId: "b", markdown: "Mẫu note:\n\n## Ghi chú của tôi\n\nviết ở đây", isRepair: false, stepSummary: "s", method: "intuition" }];
  const first = renderSessionNote(s, null);
  const mine = first.replace(/\n## Ghi chú của tôi\n$/, "\n## Ghi chú của tôi\n\nGhi chú tay của tôi.\n");
  expect(mine).not.toBe(first);
  const again = renderSessionNote(s, mine);
  expect(again).toBe(mine);
  expect(userNotesOf(again)).toBe("Ghi chú tay của tôi.");
});

test("an old note with a demoted '### Ghi chú của tôi' line in the lesson and a renamed real heading is treated as having no heading, not split at the lesson line", () => {
  const old = "---\nlh_managed: true\n---\n# Buổi học\n\nCHỮ BÀI GIẢNG đầu\n\n### Ghi chú của tôi\n\nCHỮ BÀI GIẢNG sau\n\n## Ghi chú của tôi:\n\nGhi chú tay.\n";
  expect(notesHeading(old)).toBeNull();
  expect(userNotesOf(old)).toBeNull();
  // Một dòng nới lỏng duy nhất vẫn là tiêu đề của người học.
  expect(userNotesOf("---\nlh_managed: true\n---\n# Buổi học\n\n## Ghi chú của tôi:\n\nGhi chú tay.\n")).toBe("Ghi chú tay.");
});

test("an empty front matter block ends at its own closing line, not at a horizontal rule further down", () => {
  const note = "---\n---\nPhần một: lh_managed: true là dòng app ghi.\nlh_managed: true\n\n---\n\nPhần hai.";
  expect(splitFrontmatter(note)).toEqual({ fm: "", body: "Phần một: lh_managed: true là dòng app ghi.\nlh_managed: true\n\n---\n\nPhần hai." });
  expect(isManaged(note)).toBe(false);
  expect(cleanNote(note)).toMatch(/^Phần một:[\s\S]*Phần hai\.$/);
  expect(splitFrontmatter("---\n---")).toEqual({ fm: "", body: "" });
  expect(splitFrontmatter("---\nlh_id: a\n---\n# x\n\n---\n")).toEqual({ fm: "lh_id: a", body: "# x\n\n---\n" });
});

test("isManaged reads lh_managed only inside the front matter, also with CRLF", () => {
  expect(isManaged("---\nlh_managed: true\nkind: learn\n---\n# x\n")).toBe(true);
  expect(isManaged("---\r\ntags: [a]\r\nlh_managed: true\r\n---\r\n")).toBe(true);
  expect(isManaged("---\ntags: [ghi-chu]\n---\nCách app đánh dấu note của nó:\nlh_managed: true\n")).toBe(false);
  expect(isManaged("# Không có frontmatter\nlh_managed: true\n")).toBe(false);
});

test("exportSession writes under LearnHarness/Buổi học/ and refuses a file without lh_managed: true", async () => {
  const vault = await mkdtemp(join(tmpdir(), "lh-vault-"));
  const ex = await syncFor(vault);
  await ex.exportSession(full());
  const dir = join(vault, "LearnHarness", "Buổi học");
  expect(await readdir(dir)).toEqual(["2026-12-10 - Đạo hàm (s1).md"]);
  await ex.exportSession(makeSession({ kind: "profile", title: "Khám phá cách bạn học" }));
  expect(await readdir(dir)).toHaveLength(1);
  const other = makeSession({ id: "s2", title: "Của tôi" });
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "2026-12-10 - Của tôi (s2).md"), "note tự viết");
  await expect(ex.exportSession(other)).rejects.toThrow(/lh_managed/);
  expect(await readFile(join(dir, "2026-12-10 - Của tôi (s2).md"), "utf8")).toBe("note tự viết");
});

test("exporter does nothing when vaultPath is null", async () => {
  const ex = await syncFor(null);
  await ex.exportSession(full());
  await ex.exportProfile({ version: 1, updatedAt: at, interviewSessionId: null, summary: "s", traits: [], teachingAdjustments: [], experiments: [], adaptedAt: null }, { answered: 0, avgConfidence: null, accuracy: null, gap: null });
});

test("renderProfileNote groups traits by dimension and shows adjustments and calibration", () => {
  const p: LearnerProfile = {
    version: 1, updatedAt: at, interviewSessionId: "i1", summary: "Bạn thích ví dụ", experiments: [], adaptedAt: null,
    traits: [
      { dimension: "approach", label: "Ví dụ trước", value: "v1", evidence: "e1", confidence: "high" },
      { dimension: "pace", label: "Nhịp ngắn", value: "v2", evidence: "e2", confidence: "low" },
      { dimension: "approach", label: "Thích hình", value: "v3", evidence: "e3", confidence: "medium" },
    ],
    teachingAdjustments: ["Mở đầu bằng ví dụ"],
  };
  const n = renderProfileNote(p, { answered: 10, avgConfidence: 80, accuracy: 60, gap: 20 }, null);
  expect(n).toContain("lh_managed: true");
  expect(n.indexOf("Ví dụ trước")).toBeLessThan(n.indexOf("Thích hình"));
  expect(n.indexOf("Thích hình")).toBeLessThan(n.indexOf("Nhịp ngắn"));
  for (const x of ["Bạn thích ví dụ", "Mở đầu bằng ví dụ", "80%", "60%", "## Ghi chú của tôi"]) expect(n).toContain(x);
});

test("renderSessionNote keeps the learner's steering messages and the tutor's replies in Diễn biến", () => {
  const n = renderSessionNote(makeSession({ events: [
    { id: "m1", at: "t", type: "learner_message", text: "vẽ demo SGD" },
    { id: "r1", at: "t", type: "teacher_reply", markdown: "SGD đi theo gradient của **một** mẫu." },
  ] }), null);
  expect(n).toContain("vẽ demo SGD");
  expect(n).toContain("SGD đi theo gradient của **một** mẫu.");
  expect(n.indexOf("vẽ demo SGD")).toBeLessThan(n.indexOf("SGD đi theo gradient"));
});

test.skipIf(asRoot)("a note that cannot be read is not treated as missing: writeManaged refuses instead of overwriting the learner's notes", async () => {
  const { chmod } = await import("node:fs/promises");
  const { readOrNull, writeManaged } = await import("../server/obsidian");
  const dir = await mkdtemp(join(tmpdir(), "lh-unreadable-"));
  const path = join(dir, "note.md");
  const mine = "---\nlh_managed: true\n---\n# Buổi học\n\n## Ghi chú của tôi\nĐiều tôi tự viết, không được mất.\n";
  await writeFile(path, mine);
  await chmod(path, 0o000);
  try {
    await expect(readOrNull(path)).rejects.toMatchObject({ code: "EACCES" });
    await expect(writeManaged(path, () => "---\nlh_managed: true\n---\nbản mới\n")).rejects.toThrow();
  } finally {
    await chmod(path, 0o644);
  }
  expect(await readFile(path, "utf8")).toBe(mine);
  expect(await readOrNull(join(dir, "khong-co.md"))).toBeNull();
});

test("a check answer that was only partly right shows that, and what the learner misunderstood, in the session note", () => {
  const n = renderSessionNote(makeSession({ events: [
    { id: "q", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: openQ({ id: "oc", prompt: "Vì sao?" }) },
    { id: "a", at: "t", type: "answer", answer: answer({ questionId: "oc", text: "vì x" }), correct: false, assessment: { verdict: "partial", misconception: "Quên hệ số 2" } },
  ] }), null);
  expect(n).toContain("_Đúng một phần_");
  expect(n).toContain("_Chỗ cần sửa:_ Quên hệ số 2");
});

test("a parked question in the session note names the step the teacher will answer it at", () => {
  const plan = { message: "m", bigPicture: "b", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" }, nodes: [{ id: "n2", title: "Độ dốc tại một điểm", summary: "s", dependsOn: [] }] };
  const n = renderSessionNote(makeSession({ plan, openQuestions: [
    { id: "q1", text: "Đạo hàm của sin x?", status: "parked", askedAt: at, returnNodeId: "n2" },
    { id: "q2", text: "Vì sao h về 0?", status: "parked", askedAt: at, returnNodeId: null },
  ] }), null);
  expect(n).toContain('- Đạo hàm của sin x? (để sau, trả lời ở bước "Độ dốc tại một điểm")');
  expect(n).toContain("- Vì sao h về 0? (để sau)");
});

test("the session note keeps the material quotes under each lecture", () => {
  const n = renderSessionNote(makeSession({ events: [
    { id: "e1", at, type: "explanation", nodeId: "a", markdown: "Giảng a.", isRepair: false, stepSummary: "s", method: null, review: null, quotes: [{ text: "Đạo hàm là giới hạn của tỉ số.", material: "giao-trinh.pdf" }] },
  ] as Session["events"] }), null);
  expect(n).toContain("Giảng a.\n\n**Trích từ tài liệu:**\n> Đạo hàm là giới hạn của tỉ số.\n> — _giao-trinh.pdf_");
});
