import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { claimLine, inferenceKey, inferencesOf, type Claim, type GraphData } from "../shared/graph";
import { formatSubjectMemory } from "../server/agents/context";
import { claimFileName, renderClaimNote } from "../server/obsidian";
import { ObsidianSync } from "../server/obsidian-sync";
import { applyClaimNote, parseClaimNote } from "../server/obsidian-notes";
import { CardStore } from "../server/store/cards";
import { GraphStore } from "../server/store/graph";
import type { Session } from "../shared/schemas";
import { makeSession, asRoot } from "./helpers";

const claim = (id: string, text: string, over: Partial<Claim> = {}): Claim => ({
  id, text, kind: "concept", subjectId: null, sources: [], evidence: { correct: 0, total: 0 },
  createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z", userNote: null, ...over,
});
const A = claim("aaaaaa111", "Đạo hàm là giới hạn của tỉ số");
const B = claim("bbbbbb222", "Hệ số góc tiếp tuyến bằng đạo hàm");
const C = claim("cccccc333", "Vận tốc tức thời là đạo hàm của quãng đường");

let tick = 0;
/** Ghi file rồi đẩy mtime về sau, như khi người học sửa trong Obsidian. */
async function edit(path: string, fn: (t: string) => string) {
  await writeFile(path, fn(await readFile(path, "utf8")));
  const t = new Date(Date.now() + 10_000 + ++tick * 1000);
  await utimes(path, t, t);
}

async function setup(g: GraphData = { version: 1, claims: [A, B, C], edges: [{ from: A.id, to: B.id }], notes: {} }) {
  const dir = await mkdtemp(join(tmpdir(), "lh-sync-"));
  const vault = await mkdtemp(join(tmpdir(), "lh-vault-"));
  const graph = new GraphStore(dir);
  await graph.change(() => ({ graph: g, out: null }));
  const cards = new CardStore(dir);
  const sessions = new Map<string, { title: string; createdAt: string }>();
  // Buổi học đầy đủ, để lượt đồng bộ ghi lại được note buổi đã bị hoãn.
  const full = new Map<string, Session>();
  const sync = new ObsidianSync({ dir, graph, cards, vaultPath: async () => vault, sessions: async () => sessions, session: async (id) => full.get(id) ?? null, now: () => "2026-12-11T00:00:00.000Z" });
  const kdir = join(vault, "LearnHarness", "Kiến thức");
  const fileOf = async (id: string) => (await readdir(kdir)).find((f) => f.includes(`(${id.slice(0, 6)})`));
  const pathOf = async (id: string) => join(kdir, (await fileOf(id))!);
  await sync.exportClaims([A.id, B.id, C.id]);
  return { dir, vault, graph, cards, sync, kdir, fileOf, pathOf, sessions, full };
}

test("parseClaimNote reads back what renderClaimNote writes", () => {
  const g: GraphData = { version: 1, claims: [A, B, C], edges: [{ from: A.id, to: B.id }, { from: B.id, to: C.id }] };
  const p = parseClaimNote(renderClaimNote({ ...B, evidence: { correct: 2, total: 3 } }, g, new Map(), "x\n## Ghi chú của tôi\nnhớ hình vẽ\n"));
  expect(p).toEqual({ id: B.id, text: B.text, premises: [claimFileName(A).replace(/\.md$/, "")], premiseLines: [], premiseSteps: [[claimFileName(A).replace(/\.md$/, "")]], conclusions: [claimFileName(C).replace(/\.md$/, "")], note: "nhớ hình vẽ" });
  // Áp lại đúng note vừa render thì không đổi gì.
  const r = applyClaimNote(g, { ...p, note: "" }, "now");
  expect(r.touched).toEqual([]);
  expect(r.graph.edges).toEqual(g.edges);
});

test("editing the claim sentence updates the graph but keeps the note's file name (new sentence as alias) and the learner's notes", async () => {
  const t = await setup();
  const old = (await t.fileOf(A.id))!;
  const linkB = `[[${old.replace(/\.md$/, "")}]]`;
  await edit(join(t.kdir, old), (x) => x.replace(A.text, "Đạo hàm là giới hạn của tỉ số gia số").replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nvẽ cát tuyến xoay dần\n"));
  const st = await t.sync.pull();
  expect(st.errors).toEqual([]);
  const a = (await t.graph.load()).claims.find((c) => c.id === A.id)!;
  expect(a.text).toBe("Đạo hàm là giới hạn của tỉ số gia số");
  expect(a.userNote).toBe("vẽ cát tuyến xoay dần");
  // Tên file giữ nguyên: link từ ghi chú riêng của người học không gãy; câu mới là bí danh.
  expect(await t.fileOf(A.id)).toBe(old);
  const note = await readFile(join(t.kdir, old), "utf8");
  expect(note).toContain('aliases: ["Đạo hàm là giới hạn của tỉ số gia số"]');
  expect(note).toContain("vẽ cát tuyến xoay dần");
  // Note của B vẫn link tới đúng tên file của A.
  expect(await readFile(await t.pathOf(B.id), "utf8")).toContain(linkB);
  expect(claimLine(a)).toContain('ghi chú của người học: "vẽ cát tuyến xoay dần"');
});

test("a note the learner renamed in Obsidian keeps working: links resolve through its new name", async () => {
  const t = await setup();
  const { rename } = await import("node:fs/promises");
  await rename(await t.pathOf(A.id), join(t.kdir, "Định nghĩa đạo hàm.md"));
  // Obsidian đổi luôn link trong note của B sang tên mới.
  await edit(await t.pathOf(B.id), (x) => x.replace(/\[\[Đạo hàm là giới hạn của tỉ số \(aaaaaa\)\]\]/, "[[Định nghĩa đạo hàm]]"));
  const st = await t.sync.pull();
  expect(st.pendingDeletes).toEqual([]);
  expect((await t.graph.load()).edges).toEqual([{ from: A.id, to: B.id }]);
  await t.sync.exportClaims([B.id]);
  expect(await readFile(await t.pathOf(B.id), "utf8")).toContain("[[Định nghĩa đạo hàm]]");
});

test("adding and removing links in Tiền đề / Dẫn tới adds and removes edges; a cycle is refused", async () => {
  const t = await setup();
  const link = (c: Claim) => `[[${claimFileName(c).replace(/\.md$/, "")}]]`;
  // B: bỏ tiền đề A, thêm kết luận C.
  await edit(await t.pathOf(B.id), (x) => x.replace(/## Tiền đề\n- .*\n/, "").replace("## Ghi chú của tôi", `## Dẫn tới\n- ${link(C)}\n\n## Ghi chú của tôi`));
  expect((await t.sync.pull()).errors).toEqual([]);
  expect((await t.graph.load()).edges).toEqual([{ from: B.id, to: C.id }]);
  expect(await readFile(await t.pathOf(C.id), "utf8")).toContain(`## Tiền đề\n- ${link(B)}`);
  expect(await readFile(await t.pathOf(A.id), "utf8")).not.toContain("## Dẫn tới");
  // C: thêm kết luận B thì thành vòng B → C → B.
  await edit(await t.pathOf(C.id), (x) => x.replace("## Ghi chú của tôi", `## Dẫn tới\n- ${link(B)}\n\n## Ghi chú của tôi`));
  const st = await t.sync.pull();
  expect(st.errors.join(" ")).toContain("vòng");
  expect((await t.graph.load()).edges).toEqual([{ from: B.id, to: C.id }]);
});

test("an app export right after the learner edits a note pulls the edit first instead of overwriting it", async () => {
  const t = await setup();
  await edit(await t.pathOf(C.id), (x) => x.replace(C.text, "Vận tốc tức thời là đạo hàm của vị trí"));
  // Ví dụ: buổi luyện tập vừa đổi mức hiểu của C.
  await t.graph.change((g) => ({ graph: { ...g, claims: g.claims.map((c) => (c.id === C.id ? { ...c, evidence: { correct: 1, total: 1 } } : c)) }, out: null }));
  await t.sync.exportClaims([C.id]);
  const c = (await t.graph.load()).claims.find((x) => x.id === C.id)!;
  expect(c.text).toBe("Vận tốc tức thời là đạo hàm của vị trí");
  const note = await readFile(await t.pathOf(C.id), "utf8");
  expect(note).toContain("Vận tốc tức thời là đạo hàm của vị trí");
  expect(note).toContain('muc_hieu: "vững"');
});

test("a deleted note waits for confirmation; delete removes the claim, its edges and card links; restore writes the note again", async () => {
  const t = await setup();
  const card = await t.cards.create({ front: "f", back: "b", kind: "basic", claimId: A.id }, null);
  await rm(await t.pathOf(A.id));
  await rm(await t.pathOf(C.id));
  let st = await t.sync.pull();
  expect(st.pendingDeletes.map((x) => x.id).sort()).toEqual([A.id, C.id]);
  expect((await t.graph.load()).claims).toHaveLength(3);
  // Lần quét sau không ghi lại note đang chờ xóa.
  await t.sync.exportClaims([B.id]);
  expect(await t.fileOf(A.id)).toBeUndefined();

  st = await t.sync.resolveDeletes([A.id], "delete");
  const g = await t.graph.load();
  expect(g.claims.map((c) => c.id)).toEqual([B.id, C.id]);
  expect(g.edges).toEqual([]);
  expect((await t.cards.all()).find((x) => x.id === card.id)!.claimId).toBeNull();
  expect(await readFile(await t.pathOf(B.id), "utf8")).not.toContain("## Tiền đề");

  st = await t.sync.resolveDeletes([C.id], "restore");
  expect(st.pendingDeletes).toEqual([]);
  expect(await t.fileOf(C.id)).toBeDefined();
  expect((await t.sync.pull()).pendingDeletes).toEqual([]);
});

test("a scan that finds none of the app's notes (folder moved or replaced) never confirms a delete", async () => {
  const t = await setup();
  await rm(await t.pathOf(A.id));
  expect((await t.sync.pull()).pendingDeletes.map((x) => x.id)).toEqual([A.id]);
  // Thư mục bị sắp xếp lại: B và C không còn ở chỗ cũ; A thì đã được khôi phục ở nơi app không thấy.
  const away = await mkdtemp(join(tmpdir(), "lh-chuyen-"));
  for (const id of [B.id, C.id]) await rename(await t.pathOf(id), join(away, (await t.fileOf(id))!));
  await t.sync.resolveDeletes([A.id], "delete");
  expect((await t.graph.load()).claims.map((c) => c.id)).toContain(A.id);
});

test("deleting or restoring one pending note never writes back a linked note that is still waiting", async () => {
  const chain: GraphData = { version: 1, claims: [A, B, C], edges: [{ from: A.id, to: B.id }, { from: B.id, to: C.id }], notes: {} };
  // Xóa hẳn A: B (hàng xóm của A) cũng đang chờ xóa nên không được ghi lại.
  const t = await setup(chain);
  await rm(await t.pathOf(A.id));
  await rm(await t.pathOf(B.id));
  expect((await t.sync.pull()).pendingDeletes.map((x) => x.id).sort()).toEqual([A.id, B.id]);
  const st = await t.sync.resolveDeletes([A.id], "delete");
  expect(await t.fileOf(B.id)).toBeUndefined();
  expect(st.pendingDeletes.map((x) => x.id)).toEqual([B.id]);
  expect((await t.sync.pull()).pendingDeletes.map((x) => x.id)).toEqual([B.id]);

  // Khôi phục B: C (hàng xóm của B) vẫn đang chờ xóa nên không được ghi lại.
  const u = await setup(chain);
  await rm(await u.pathOf(B.id));
  await rm(await u.pathOf(C.id));
  expect((await u.sync.pull()).pendingDeletes.map((x) => x.id).sort()).toEqual([B.id, C.id]);
  const su = await u.sync.resolveDeletes([B.id], "restore");
  expect(await u.fileOf(B.id)).toBeDefined();
  expect(await u.fileOf(C.id)).toBeUndefined();
  expect(su.pendingDeletes.map((x) => x.id)).toEqual([C.id]);
  expect((await u.sync.pull()).pendingDeletes.map((x) => x.id)).toEqual([C.id]);
});

test("session notes are read from the vault and reach the subject memory", async () => {
  const t = await setup();
  const s = makeSession({ id: "sess01", title: "Đạo hàm", kind: "learn", phase: "done" });
  await t.sync.exportSession(s);
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  const file = (await readdir(sdir))[0];
  await edit(join(sdir, file), (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nCòn mơ hồ chỗ giới hạn một phía.\n"));
  await t.sync.pull();
  const notes = await t.sync.sessionNotes();
  expect(notes).toEqual({ sess01: "Còn mơ hồ chỗ giới hạn một phía." });
  expect(formatSubjectMemory({ name: "Giải tích", field: "" }, [s], notes)).toContain("Còn mơ hồ chỗ giới hạn một phía.");
});

test("notes saved by a Windows editor (BOM, CRLF) are still read: not reported as deleted, edits and session notes apply", async () => {
  const t = await setup();
  await t.sync.exportSession(makeSession({ id: "sess01", title: "Đạo hàm", kind: "learn", phase: "done" }));
  const windows = (x: string) => `\uFEFF${x.replace(/\n/g, "\r\n")}`;
  await edit(await t.pathOf(A.id), (x) => windows(x.replace(A.text, "Đạo hàm là giới hạn của tỉ số gia số")));
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  await edit(join(sdir, (await readdir(sdir))[0]), (x) => windows(x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nLưu bằng Notepad.\n")));
  const st = await t.sync.pull();
  expect(st.pendingDeletes).toEqual([]);
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.text).toBe("Đạo hàm là giới hạn của tỉ số gia số");
  expect(await t.sync.sessionNotes()).toEqual({ sess01: "Lưu bằng Notepad." });
});

test("files without lh_managed are never touched; a missing folder is not read as deleting every note", async () => {
  const t = await setup();
  await writeFile(join(t.kdir, "Ghi chú riêng.md"), "lh_id: aaaaaa111\nđừng đụng");
  expect((await t.sync.pull()).errors).toEqual([]);
  expect(await readFile(join(t.kdir, "Ghi chú riêng.md"), "utf8")).toBe("lh_id: aaaaaa111\nđừng đụng");
  await rm(join(t.vault, "LearnHarness"), { recursive: true });
  // Mất cả thư mục note (cùng file đánh dấu): coi như vault mới, không mệnh đề nào bị coi là đã xóa.
  const st = await t.sync.pull();
  expect(st.pendingDeletes).toEqual([]);
});

test("an edge the app adds after a note was written survives the learner editing that note", async () => {
  const t = await setup();
  // Người học chỉ viết ghi chú ở note của B; trước lần quét, buổi học mới thêm cạnh C → B.
  await edit(await t.pathOf(B.id), (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nghi chú mới\n"));
  await t.graph.change((g) => ({ graph: { ...g, edges: [...g.edges, { from: C.id, to: B.id }] }, out: null }));
  await t.sync.exportClaims([C.id]);
  const g = await t.graph.load();
  expect(g.edges).toContainEqual({ from: C.id, to: B.id });
  expect(g.edges).toContainEqual({ from: A.id, to: B.id });
  expect(g.claims.find((c) => c.id === B.id)!.userNote).toBe("ghi chú mới");
});

test("after switching or turning off the vault, the old vault's session notes and pending deletes are not used, even before a scan", async () => {
  const t = await setup();
  await t.sync.exportSession(makeSession({ id: "sess01", title: "Đạo hàm", kind: "learn", phase: "done" }));
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  await edit(join(sdir, (await readdir(sdir))[0]), (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nGhi chú ở vault cũ.\n"));
  await rm(await t.pathOf(A.id));
  await t.sync.pull();
  expect(await t.sync.sessionNotes()).toEqual({ sess01: "Ghi chú ở vault cũ." });
  expect((await t.sync.status()).pendingDeletes.map((x) => x.id)).toEqual([A.id]);
  let vault: string | null = await mkdtemp(join(tmpdir(), "lh-vault2-"));
  const sync2 = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => vault, sessions: async () => t.sessions });
  expect(await sync2.sessionNotes()).toEqual({});
  expect((await sync2.status()).pendingDeletes).toEqual([]);
  vault = null;
  expect(await sync2.sessionNotes()).toEqual({});
  // Tắt Obsidian: không còn note chờ xóa nào hiện ra, và cũng không xóa được mệnh đề qua đó.
  expect((await sync2.status()).pendingDeletes).toEqual([]);
  expect((await sync2.pull()).pendingDeletes).toEqual([]);
  await sync2.resolveDeletes([A.id], "delete");
  expect((await t.graph.load()).claims.some((c) => c.id === A.id)).toBe(true);
});

test.each(["trailing slash", "symlink"])("the same vault keeps its last sync with a %s", async (spelling) => {
  const t = await setup();
  const { lastSync } = await t.sync.pull();
  expect(lastSync).not.toBeNull();
  const vault = spelling === "symlink" ? join(t.dir, "link") : t.vault + "/";
  if (spelling === "symlink") await symlink(t.vault, vault, "dir");
  const sync2 = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => vault, sessions: async () => t.sessions });
  expect((await sync2.status()).lastSync).toBe(lastSync);
});

test("a link that now points to another vault does not carry the old vault's sync over to that vault's own path", async () => {
  const t = await setup();
  await t.sync.pull();
  // Vault cũ được mở qua link; sau đó link trỏ sang vault khác, và cài đặt đổi sang đường dẫn thật của vault đó.
  const link = join(t.dir, "link");
  await symlink(t.vault, link, "dir");
  const viaLink = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => link, sessions: async () => t.sessions, now: () => "2026-12-12T00:00:00.000Z" });
  expect((await viaLink.pull()).lastSync).toBe("2026-12-12T00:00:00.000Z");
  const other = await mkdtemp(join(tmpdir(), "lh-vault2-"));
  await mkdir(join(other, "LearnHarness"));
  await rm(link);
  await symlink(other, link, "dir");
  const moved = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => other, sessions: async () => t.sessions });
  expect((await moved.status()).lastSync).toBeNull();
});

test("a vault path with a link followed by .. is the folder the notes would be written to, not the folder the link leads up to", async () => {
  const t = await setup();
  await t.sync.pull();
  // "link/.." với link → vault/sub: stat đi theo link rồi lên cha (chính vault), còn note ghi theo đường dẫn bỏ "link/.." theo chữ.
  await mkdir(join(t.vault, "sub"));
  const link = join(t.dir, "link");
  await symlink(join(t.vault, "sub"), link, "dir");
  const sync2 = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => `${link}/..`, sessions: async () => t.sessions });
  expect((await sync2.status()).lastSync).toBeNull();
});

test("a new vault path that cannot be checked right now keeps the old vault's sync state for when it can", async () => {
  const t = await setup();
  await t.sync.pull();
  const loop = join(t.dir, "loop");
  await symlink(join(t.dir, "loop2"), loop);
  await symlink(loop, join(t.dir, "loop2"));
  let vault = loop;
  const sync2 = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => vault, sessions: async () => t.sessions });
  await expect(sync2.pull()).rejects.toThrow(/vault/);
  vault = t.vault + "/";
  expect((await sync2.status()).lastSync).toBe("2026-12-11T00:00:00.000Z");
});

test("a vault path whose drive is not mounted keeps the old vault's sync state, even under a new spelling", async () => {
  const t = await setup();
  await t.sync.pull();
  let vault = join(t.dir, "o-chua-gan", "vault");
  const sync2 = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => vault, sessions: async () => t.sessions });
  await expect(sync2.pull()).rejects.toThrow(/vault/);
  vault = t.vault + "/";
  expect((await sync2.status()).lastSync).toBe("2026-12-11T00:00:00.000Z");
});

test("a link moved to another vault is noticed at the next scan through the same link: the old vault's notes are not carried over", async () => {
  const t = await setup();
  await t.sync.exportSession(makeSession({ id: "sess01", title: "Đạo hàm", kind: "learn", phase: "done" }));
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  await edit(join(sdir, (await readdir(sdir))[0]), (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nGhi chú ở vault A.\n"));
  await t.sync.pull();
  const link = join(t.dir, "link");
  await symlink(t.vault, link, "dir");
  const viaLink = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => link, sessions: async () => t.sessions });
  await viaLink.pull();
  expect(await viaLink.sessionNotes()).toEqual({ sess01: "Ghi chú ở vault A." });
  // Link chuyển sang vault B (chưa có thư mục LearnHarness); cài đặt vẫn là link, lượt quét nền chạy.
  const other = await mkdtemp(join(tmpdir(), "lh-vault2-"));
  await rm(link);
  await symlink(other, link, "dir");
  await viaLink.pull();
  expect(await viaLink.sessionNotes()).toEqual({});
  const real = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => other, sessions: async () => t.sessions });
  expect(await real.sessionNotes()).toEqual({});
  expect((await real.status()).pendingDeletes).toEqual([]);
  // Quay về vault A: A vẫn mang mã của nó, không bị nhận nhầm là B.
  expect(await readFile(join(t.vault, "LearnHarness", ".lh-vault-id"), "utf8")).not.toBe(await readFile(join(other, "LearnHarness", ".lh-vault-id"), "utf8"));
});

test("notes asked to be written while the vault cannot be checked are written once it can", async () => {
  const t = await setup();
  await t.sync.pull();
  const loop = join(t.dir, "loop");
  await symlink(join(t.dir, "loop2"), loop);
  await symlink(loop, join(t.dir, "loop2"));
  let vault = loop;
  const s = makeSession({ id: "sess02", title: "Tích phân", kind: "learn", phase: "done" });
  t.full.set(s.id, s);
  t.sessions.set(s.id, { title: s.title, createdAt: s.createdAt });
  const sync2 = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => vault, sessions: async () => t.sessions, session: async (id) => t.full.get(id) ?? null });
  await expect(sync2.exportSession(s)).rejects.toThrow(/vault/);
  await expect(sync2.exportClaims([A.id])).rejects.toThrow(/vault/);
  vault = t.vault;
  expect((await sync2.status()).waitingSessions).toBe(1);
  await sync2.pull();
  expect((await readdir(join(t.vault, "LearnHarness", "Buổi học"))).some((f) => f.includes("Tích phân"))).toBe(true);
  expect((await sync2.status()).waitingSessions).toBe(0);
});

test("switching to another vault does not report the old vault's notes as deleted, nor the old vault's last sync", async () => {
  const t = await setup();
  await t.sync.pull();
  const other = await mkdtemp(join(tmpdir(), "lh-vault2-"));
  const sync2 = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => other, sessions: async () => t.sessions });
  expect((await t.sync.status()).lastSync).toBe("2026-12-11T00:00:00.000Z");
  expect((await sync2.status()).lastSync).toBeNull();
  await sync2.exportClaims([C.id]);
  const st = await sync2.pull();
  expect(st.pendingDeletes).toEqual([]);
  expect((await readdir(join(other, "LearnHarness", "Kiến thức"))).length).toBe(1);
});

test("if none of the notes the app wrote can be found, nothing is marked for deletion", async () => {
  const t = await setup();
  for (const f of await readdir(t.kdir)) await rm(join(t.kdir, f));
  const st = await t.sync.pull();
  expect(st.pendingDeletes).toEqual([]);
  expect(st.errors.join(" ")).toContain("bỏ qua việc phát hiện note bị xóa");
});

test("notes found without sync state (written by an older version) still let the learner remove a link later", async () => {
  const t = await setup();
  await rm(join(t.dir, "obsidian-sync.json"));
  await t.sync.pull();
  await edit(await t.pathOf(B.id), (x) => x.replace(/## Tiền đề\n- .*\n/, ""));
  expect((await t.sync.pull()).errors).toEqual([]);
  expect((await t.graph.load()).edges).toEqual([]);
});

test("an edit that cannot be applied is reported and the note is rewritten to match the graph", async () => {
  const t = await setup();
  await edit(await t.pathOf(C.id), (x) => x.replace(C.text, "   "));
  const st = await t.sync.pull();
  expect(st.errors.join(" ")).toContain("trống");
  expect(await readFile(await t.pathOf(C.id), "utf8")).toContain(C.text);
  expect((await t.graph.load()).claims.find((c) => c.id === C.id)!.text).toBe(C.text);
});

test("a multi-premise step is written as one '[[A]] ∧ [[B]]' line, reads back unchanged, and a new ∧ line the learner writes becomes one step", () => {
  const D = claim("dddddd444", "Giới hạn tồn tại");
  const g: GraphData = { version: 1, claims: [A, B, C, D], edges: [{ from: A.id, to: C.id, inf: "i1" }, { from: B.id, to: C.id, inf: "i1" }] };
  const note = renderClaimNote(C, g, new Map(), null);
  const name = (x: Claim) => claimFileName(x).replace(/\.md$/, "");
  expect(note).toContain(`- [[${name(A)}]] ∧ [[${name(B)}]]`);
  const p = parseClaimNote(note);
  const same = applyClaimNote(g, p, "now", { pre: [A.id, B.id], post: [] });
  expect(same.graph.edges).toEqual(g.edges);
  // Người học thêm một dòng "[[D]] ∧ [[A]]": thành một bước mới hai tiền đề.
  const added = parseClaimNote(note.replace(`- [[${name(A)}]] ∧ [[${name(B)}]]`, `- [[${name(A)}]] ∧ [[${name(B)}]]\n- [[${name(D)}]] ∧ [[${name(A)}]]`));
  const r = applyClaimNote(g, added, "now", { pre: [A.id, B.id], post: [] });
  const fresh = r.graph.edges.filter((e) => !g.edges.includes(e));
  expect(fresh.map((e) => e.from).sort()).toEqual([A.id, D.id]);
  expect(new Set(fresh.map((e) => e.inf)).size).toBe(1);
  expect(fresh[0].inf).toBeTruthy();
  expect(r.errors).toEqual([]);
});

test.skipIf(asRoot)("a claim note that cannot be read is reported and kept, never offered for deletion", async () => {
  const { chmod } = await import("node:fs/promises");
  const t = await setup();
  const path = await t.pathOf(A.id);
  const later = new Date(Date.now() + 60_000);
  await utimes(path, later, later);
  await chmod(path, 0o000);
  try {
    const st = await t.sync.pull();
    expect(st.pendingDeletes.map((p) => p.id)).not.toContain(A.id);
    expect(st.errors.join("\n")).toContain("Không đọc được note");
  } finally {
    await chmod(path, 0o644);
  }
});

test("deleting a premise note of A ∧ B ⟹ C removes the whole step: C's note no longer lists B as enough on its own", async () => {
  const D = claim("dddddd444", "Hàm khả vi tại một điểm thì liên tục tại điểm đó");
  const t = await setup({ version: 1, claims: [A, B, C, D], edges: [{ from: A.id, to: C.id, inf: "i1" }, { from: B.id, to: C.id, inf: "i1" }, { from: D.id, to: B.id }], notes: {} });
  await t.sync.exportClaims([D.id]);
  await rm(await t.pathOf(A.id));
  await t.sync.pull();
  await t.sync.resolveDeletes([A.id], "delete");
  const g = await t.graph.load();
  expect(g.claims.map((c) => c.id)).toEqual([B.id, C.id, D.id]);
  expect(g.edges).toEqual([{ from: D.id, to: B.id }]);
  expect(await readFile(await t.pathOf(C.id), "utf8")).not.toContain("## Tiền đề");
});

test.skipIf(asRoot)("a note renamed in Obsidian that cannot be read is not offered for deletion", async () => {
  const { chmod, rename: mv } = await import("node:fs/promises");
  const t = await setup();
  const old = await t.pathOf(A.id);
  const renamed = join(t.kdir, "Tên mới do tôi đặt.md");
  await mv(old, renamed);
  await chmod(renamed, 0o000);
  try {
    const st = await t.sync.pull();
    expect(st.pendingDeletes.map((p) => p.id)).not.toContain(A.id);
    expect(st.errors.join("\n")).toContain("Không đọc được note");
  } finally {
    await chmod(renamed, 0o644);
  }
});

test.skipIf(asRoot)("a session note that cannot be read is reported in the sync status", async () => {
  const { chmod } = await import("node:fs/promises");
  const t = await setup();
  const s = makeSession({ kind: "learn", title: "Giới hạn" });
  await t.sync.exportSession(s);
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  const [file] = (await readdir(sdir)).filter((f) => f.endsWith(".md"));
  const later = new Date(Date.now() + 60_000);
  await utimes(join(sdir, file), later, later);
  await chmod(join(sdir, file), 0o000);
  try {
    const st = await t.sync.pull();
    expect(st.errors.join("\n")).toContain(file);
  } finally {
    await chmod(join(sdir, file), 0o644);
  }
});

test("confirming a delete pulls fresh edits first and rewrites only the notes whose links changed", async () => {
  const D = claim("dddddd444", "Hàm khả vi tại một điểm thì liên tục tại điểm đó");
  const t = await setup({ version: 1, claims: [A, B, C, D], edges: [{ from: D.id, to: B.id }, { from: A.id, to: C.id, inf: "i1" }, { from: B.id, to: C.id, inf: "i1" }], notes: {} });
  await t.sync.exportClaims([D.id]);
  await rm(await t.pathOf(A.id));
  await t.sync.pull();
  // Sửa câu của D trong Obsidian, rồi xác nhận xóa A trước lần quét kế tiếp.
  await edit(await t.pathOf(D.id), (x) => x.replace(D.text, "Hàm khả vi tại một điểm thì liên tục tại đó"));
  await t.sync.resolveDeletes([A.id], "delete");
  expect(await readFile(await t.pathOf(D.id), "utf8")).toContain("Hàm khả vi tại một điểm thì liên tục tại đó");
  expect((await t.graph.load()).claims.find((c) => c.id === D.id)!.text).toBe("Hàm khả vi tại một điểm thì liên tục tại đó");
});

test("removing one link of a multi-premise step in a note drops the whole step; a premise still listed alone becomes its own step", () => {
  const g: GraphData = { version: 1, claims: [A, B, C], edges: [{ from: A.id, to: C.id, inf: "i1" }, { from: B.id, to: C.id, inf: "i1" }] };
  const name = (x: Claim) => claimFileName(x).replace(/\.md$/, "");
  // Trong note A, bỏ link tới C ở "Dẫn tới": bước A ∧ B ⟹ C mất trọn, không còn B ⟹ C.
  const noteA = renderClaimNote(A, g, new Map(), null);
  const pA = parseClaimNote(noteA.replace(`- [[${name(C)}]]\n`, ""));
  expect(pA.conclusions).toEqual([]);
  const r1 = applyClaimNote(g, pA, "now", { pre: [], post: [C.id] });
  expect(r1.graph.edges).toEqual([]);
  expect(r1.touched.sort()).toEqual([A.id, B.id, C.id].sort());
  // Trong note C, sửa dòng "[[A]] ∧ [[B]]" thành "[[B]]": người học viết rõ B là tiền đề của C, thành bước một tiền đề.
  const noteC = renderClaimNote(C, g, new Map(), null);
  const pC = parseClaimNote(noteC.replace(`- [[${name(A)}]] ∧ [[${name(B)}]]`, `- [[${name(B)}]]`));
  const r2 = applyClaimNote(g, pC, "now", { pre: [A.id, B.id], post: [], steps: [inferenceKey([A.id, B.id], C.id)] });
  expect(r2.graph.edges).toEqual([{ from: B.id, to: C.id }]);
});

test("a note restored from the trash leaves the delete list even when another file fails to read; confirming then deletes nothing", async () => {
  const { chmod } = await import("node:fs/promises");
  const t = await setup();
  const pathA = await t.pathOf(A.id);
  const saved = await readFile(pathA, "utf8");
  await rm(pathA);
  expect((await t.sync.pull()).pendingDeletes.map((p) => p.id)).toEqual([A.id]);
  await writeFile(pathA, saved);
  const stray = join(t.kdir, "Note lạ.md");
  await writeFile(stray, "---\nlh_managed: true\n---\nx\n");
  await chmod(stray, 0o000);
  try {
    expect((await t.sync.pull()).pendingDeletes).toEqual([]);
    await t.sync.resolveDeletes([A.id], "delete");
    expect((await t.graph.load()).claims.map((c) => c.id)).toContain(A.id);
  } finally {
    await chmod(stray, 0o644);
  }
});

test.skipIf(asRoot)("a note that could not be rewritten is rewritten on a later sync, even though the learner never touched it", async () => {
  const { chmod } = await import("node:fs/promises");
  const t = await setup({ version: 1, claims: [A, B, C], edges: [{ from: A.id, to: C.id, inf: "i1" }, { from: B.id, to: C.id, inf: "i1" }], notes: {} });
  await rm(await t.pathOf(A.id));
  await t.sync.pull();
  const pathC = await t.pathOf(C.id);
  await chmod(pathC, 0o000);
  try {
    await t.sync.resolveDeletes([A.id], "delete");
  } finally {
    await chmod(pathC, 0o644);
  }
  expect(await readFile(pathC, "utf8")).toContain("## Tiền đề");
  await t.sync.pull();
  expect(await readFile(pathC, "utf8")).not.toContain("## Tiền đề");
});

test("an edit pulled while writing the graph fails is read again on the next sync, not marked as read", async () => {
  const t = await setup();
  let fail = true;
  const flaky = Object.create(t.graph) as typeof t.graph;
  flaky.change = (async (fn: Parameters<typeof t.graph.change>[0]) => {
    if (fail) { fail = false; throw Object.assign(new Error("EBUSY: graph.json đang bị khóa"), { code: "EBUSY" }); }
    return t.graph.change(fn);
  }) as typeof t.graph.change;
  const sync = new ObsidianSync({ dir: t.dir, graph: flaky, cards: t.cards, vaultPath: async () => t.vault, sessions: async () => t.sessions, now: () => "2026-12-11T00:00:00.000Z" });
  await edit(await t.pathOf(A.id), (x) => x.replace(A.text, "Đạo hàm là giới hạn của tỉ số gia số"));
  expect((await sync.pull()).errors.length).toBeGreaterThan(0);
  await sync.pull();
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.text).toBe("Đạo hàm là giới hạn của tỉ số gia số");
});

test("retrying a delete whose card unlinking failed still unlinks the cards", async () => {
  const t = await setup();
  const card = await t.cards.create({ front: "f", back: "b", kind: "basic", claimId: A.id }, null);
  let fail = true;
  const flaky = Object.create(t.cards) as typeof t.cards;
  flaky.unlinkClaims = (async (ids: string[]) => {
    if (fail) { fail = false; throw Object.assign(new Error("EBUSY: cards.json"), { code: "EBUSY" }); }
    return t.cards.unlinkClaims(ids);
  }) as typeof t.cards.unlinkClaims;
  const sync = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: flaky, vaultPath: async () => t.vault, sessions: async () => t.sessions, now: () => "2026-12-11T00:00:00.000Z" });
  const noteB = await t.pathOf(B.id);
  expect(await readFile(noteB, "utf8")).toContain(claimFileName(A).replace(/\.md$/, ""));
  await rm(await t.pathOf(A.id));
  await sync.pull();
  await sync.resolveDeletes([A.id], "delete").catch(() => {});
  // Sau khi tải lại trang, A không còn trong danh sách chờ để bấm lại: lần đồng bộ kế tiếp tự làm nốt việc xóa.
  await sync.pull();
  expect((await t.cards.all()).find((x) => x.id === card.id)!.claimId).toBeNull();
  // Note B (hàng xóm của A) được ghi lại, không còn link tới A.
  expect(await readFile(noteB, "utf8")).not.toContain(claimFileName(A).replace(/\.md$/, ""));
});

test("each line under Tiền đề is one step: shrinking A ∧ B ∧ D to B ∧ D keeps one two-premise step, merging two lines makes one step, splitting makes two", () => {
  const D = claim("dddddd444", "Giới hạn tồn tại");
  const name = (x: Claim) => claimFileName(x).replace(/\.md$/, "");
  const steps = (edges: GraphData["edges"]) => inferencesOf(edges.filter((e) => e.to === C.id)).map((x) => x.premises.slice().sort().join("+")).sort();
  // A ∧ B ∧ D ⟹ C, người học bỏ A khỏi dòng: còn đúng một bước B ∧ D.
  const g3: GraphData = { version: 1, claims: [A, B, C, D], edges: [A, B, D].map((x) => ({ from: x.id, to: C.id, inf: "i3" })) };
  const n3 = renderClaimNote(C, g3, new Map(), null);
  const shrunk = applyClaimNote(g3, parseClaimNote(n3.replace(`[[${name(A)}]] ∧ `, "")), "now", { pre: [A.id, B.id, D.id], post: [], steps: [inferenceKey([A.id, B.id, D.id], C.id)] });
  expect(steps(shrunk.graph.edges)).toEqual([[B.id, D.id].sort().join("+")]);
  // Hai bước một tiền đề A ⟹ C, B ⟹ C; người học gộp hai dòng thành "[[A]] ∧ [[B]]": thành một bước.
  const g2: GraphData = { version: 1, claims: [A, B, C, D], edges: [{ from: A.id, to: C.id }, { from: B.id, to: C.id }] };
  const n2 = renderClaimNote(C, g2, new Map(), null);
  expect(n2).toContain(`- [[${name(A)}]]\n- [[${name(B)}]]`);
  const merged = applyClaimNote(g2, parseClaimNote(n2.replace(`- [[${name(A)}]]\n- [[${name(B)}]]`, `- [[${name(A)}]] ∧ [[${name(B)}]]`)), "now", { pre: [A.id, B.id], post: [], steps: [inferenceKey([A.id], C.id), inferenceKey([B.id], C.id)] });
  expect(steps(merged.graph.edges)).toEqual([[A.id, B.id].sort().join("+")]);
  // Tách lại thành hai dòng: hai bước một tiền đề.
  const n1 = renderClaimNote(C, merged.graph, new Map(), null);
  const split = applyClaimNote(merged.graph, parseClaimNote(n1.replace(`- [[${name(A)}]] ∧ [[${name(B)}]]`, `- [[${name(A)}]]\n- [[${name(B)}]]`)), "now", { pre: [A.id, B.id], post: [], steps: [inferenceKey([A.id, B.id], C.id)] });
  expect(steps(split.graph.edges)).toEqual([A.id, B.id].sort());
});

test("a step line with a link that cannot be resolved is left alone instead of shrinking the step", () => {
  const name = (x: Claim) => claimFileName(x).replace(/\.md$/, "");
  const g: GraphData = { version: 1, claims: [A, B, C], edges: [{ from: A.id, to: C.id, inf: "i1" }, { from: B.id, to: C.id, inf: "i1" }] };
  const note = renderClaimNote(C, g, new Map(), null).replace(`[[${name(B)}]]`, "[[Note không có thật]]");
  const r = applyClaimNote(g, parseClaimNote(note), "now", { pre: [A.id, B.id], post: [] });
  expect(r.graph.edges).toEqual(g.edges);
});

test("a premise line that cannot be applied (it would make a cycle, or names the conclusion itself) keeps the step it replaced", () => {
  const D = claim("dddddd444", "Giới hạn tồn tại");
  const name = (x: Claim) => claimFileName(x).replace(/\.md$/, "");
  const g: GraphData = { version: 1, claims: [A, B, C, D], edges: [{ from: A.id, to: C.id, inf: "i1" }, { from: B.id, to: C.id, inf: "i1" }, { from: C.id, to: D.id }] };
  const note = renderClaimNote(C, g, new Map(), null);
  const last = { pre: [A.id, B.id], post: [D.id], steps: [inferenceKey([A.id, B.id], C.id)] };
  // A ∧ B ∧ D ⟹ C tạo vòng (C ⟹ D): bỏ dòng đó, nhưng A ∧ B ⟹ C phải còn.
  const cyc = applyClaimNote(g, parseClaimNote(note.replace(`- [[${name(A)}]] ∧ [[${name(B)}]]`, `- [[${name(A)}]] ∧ [[${name(B)}]] ∧ [[${name(D)}]]`)), "now", last);
  expect(cyc.errors.join("\n")).toContain("vòng");
  expect(inferencesOf(cyc.graph.edges).map((x) => inferenceKey(x.premises, x.conclusion))).toContain(inferenceKey([A.id, B.id], C.id));
  // A ∧ C trong note của C: dòng không hợp lệ, báo lỗi, không lặng lẽ thành A ⟹ C, giữ A ∧ B ⟹ C.
  const self = applyClaimNote(g, parseClaimNote(note.replace(`- [[${name(A)}]] ∧ [[${name(B)}]]`, `- [[${name(A)}]] ∧ [[${name(C)}]]`)), "now", last);
  expect(self.errors.length).toBeGreaterThan(0);
  const keys = inferencesOf(self.graph.edges).map((x) => inferenceKey(x.premises, x.conclusion));
  expect(keys).toContain(inferenceKey([A.id, B.id], C.id));
  expect(keys).not.toContain(inferenceKey([A.id], C.id));
});

test("an old sync state (no step list) never removes a step the app added after the note was written", () => {
  const g0: GraphData = { version: 1, claims: [A, B, C], edges: [{ from: A.id, to: C.id, inf: "i1" }, { from: B.id, to: C.id, inf: "i1" }] };
  const note = renderClaimNote(C, g0, new Map(), "x\n## Ghi chú của tôi\n").replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nghi chú mới\n");
  // Sau lần ghi note, đồ thị có thêm bước A ⟹ C; người học chỉ thêm ghi chú riêng.
  const g: GraphData = { ...g0, edges: [...g0.edges, { from: A.id, to: C.id }] };
  const r = applyClaimNote(g, parseClaimNote(note), "now", { pre: [A.id, B.id], post: [] });
  expect(inferencesOf(r.graph.edges).map((x) => inferenceKey(x.premises, x.conclusion))).toContain(inferenceKey([A.id], C.id));
});

test("undoing a note edit is applied even when writing the note back failed after the edit was imported", async () => {
  const { chmod } = await import("node:fs/promises");
  const t = await setup({ version: 1, claims: [A, B, C], edges: [{ from: A.id, to: C.id, inf: "i1" }, { from: B.id, to: C.id, inf: "i1" }], notes: {} });
  const name = (x: Claim) => claimFileName(x).replace(/\.md$/, "");
  const path = await t.pathOf(C.id);
  const original = await readFile(path, "utf8");
  const keys = async () => inferencesOf((await t.graph.load()).edges).map((x) => inferenceKey(x.premises, x.conclusion));
  // Người học sửa "A ∧ B" thành "B"; đồ thị nhận, nhưng ghi lại note (và note hàng xóm) lỗi vì thư mục không ghi được.
  await edit(path, (x) => x.replace(`- [[${name(A)}]] ∧ [[${name(B)}]]`, `- [[${name(B)}]]`));
  await chmod(t.kdir, 0o555);
  try {
    await t.sync.pull();
  } finally {
    await chmod(t.kdir, 0o755);
  }
  expect(await keys()).toEqual([inferenceKey([B.id], C.id)]);
  // Người học hoàn tác về "A ∧ B": đồ thị phải theo.
  await writeFile(path, original);
  const later = new Date(Date.now() + 120_000);
  await utimes(path, later, later);
  await t.sync.pull();
  expect(await keys()).toEqual([inferenceKey([A.id, B.id], C.id)]);
});

test("renaming a session rewrites the links in the claim notes that came from it", async () => {
  const s = makeSession({ kind: "learn", title: "Hiểu đạo hàm" });
  const A2 = { ...A, sources: [{ sessionId: s.id, nodeId: null, eventId: null }] };
  const t = await setup({ version: 1, claims: [A2, B, C], edges: [], notes: {} });
  t.sessions.set(s.id, { title: s.title, createdAt: s.createdAt });
  await t.sync.exportSession(s);
  await t.sync.exportClaims([A.id]);
  expect(await readFile(await t.pathOf(A.id), "utf8")).toContain("Hiểu đạo hàm");
  t.sessions.set(s.id, { title: "Đổi tên", createdAt: s.createdAt });
  await t.sync.exportSession({ ...s, title: "Đổi tên" });
  await t.sync.pull();
  const note = await readFile(await t.pathOf(A.id), "utf8");
  expect(note).toContain("Đổi tên");
  expect(note).not.toContain("Hiểu đạo hàm");
});

test("a sync with nothing to write does not load the session list", async () => {
  const t = await setup();
  let loads = 0;
  const sync = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => t.vault, sessions: async () => { loads++; return t.sessions; }, now: () => "2026-12-11T00:00:00.000Z" });
  await sync.pull();
  await sync.pull();
  expect(loads).toBe(0);
  // Có chỉnh sửa cần ghi lại thì mới tải.
  await edit(await t.pathOf(A.id), (x) => x.replace(A.text, "Đạo hàm là giới hạn của tỉ số gia số"));
  await sync.pull();
  expect(loads).toBeGreaterThan(0);
});

test("choosing Restore after a delete failed to write the graph cancels the delete instead of finishing it", async () => {
  const t = await setup();
  let fail = true;
  const flaky = Object.create(t.graph) as typeof t.graph;
  flaky.change = (async (fn: Parameters<typeof t.graph.change>[0]) => {
    if (fail) { fail = false; throw Object.assign(new Error("EBUSY: graph.json"), { code: "EBUSY" }); }
    return t.graph.change(fn);
  }) as typeof t.graph.change;
  const sync = new ObsidianSync({ dir: t.dir, graph: flaky, cards: t.cards, vaultPath: async () => t.vault, sessions: async () => t.sessions, now: () => "2026-12-11T00:00:00.000Z" });
  await rm(await t.pathOf(A.id));
  await sync.pull();
  fail = true;
  await sync.resolveDeletes([A.id], "delete").catch(() => {});
  // A vẫn trong đồ thị và vẫn hiện trong danh sách chờ; người học đổi ý.
  expect((await t.graph.load()).claims.map((c) => c.id)).toContain(A.id);
  await sync.resolveDeletes([A.id], "restore");
  expect((await t.graph.load()).claims.map((c) => c.id)).toContain(A.id);
  expect(await t.fileOf(A.id)).toBeDefined();
  await sync.pull();
  expect((await t.graph.load()).claims.map((c) => c.id)).toContain(A.id);
});

test("changing the vault keeps an unfinished delete's card unlinking", async () => {
  const t = await setup();
  const card = await t.cards.create({ front: "f", back: "b", kind: "basic", claimId: A.id }, null);
  let fail = true;
  const flaky = Object.create(t.cards) as typeof t.cards;
  flaky.unlinkClaims = (async (ids: string[]) => {
    if (fail) { fail = false; throw Object.assign(new Error("EIO: cards.json"), { code: "EIO" }); }
    return t.cards.unlinkClaims(ids);
  }) as typeof t.cards.unlinkClaims;
  let vault = t.vault;
  const sync = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: flaky, vaultPath: async () => vault, sessions: async () => t.sessions, now: () => "2026-12-11T00:00:00.000Z" });
  await rm(await t.pathOf(A.id));
  await sync.pull();
  await sync.resolveDeletes([A.id], "delete").catch(() => {});
  vault = await mkdtemp(join(tmpdir(), "lh-vault2-"));
  await sync.pull();
  expect((await t.cards.all()).find((x) => x.id === card.id)!.claimId).toBeNull();
});

test("a premise line that is only the conclusion itself, or a cycle sharing nothing with the old step, never removes the old step", () => {
  const D = claim("dddddd444", "Giới hạn tồn tại");
  const name = (x: Claim) => claimFileName(x).replace(/\.md$/, "");
  const g: GraphData = { version: 1, claims: [A, B, C, D], edges: [{ from: A.id, to: C.id, inf: "i1" }, { from: B.id, to: C.id, inf: "i1" }, { from: C.id, to: D.id }] };
  const note = renderClaimNote(C, g, new Map(), null);
  const last = { pre: [A.id, B.id], post: [D.id], steps: [inferenceKey([A.id, B.id], C.id)] };
  const keys = (r: { graph: GraphData }) => inferencesOf(r.graph.edges).map((x) => inferenceKey(x.premises, x.conclusion));
  for (const line of [`- [[${name(C)}]]`, `- [[${name(D)}]]`]) {
    const r = applyClaimNote(g, parseClaimNote(note.replace(`- [[${name(A)}]] ∧ [[${name(B)}]]`, line)), "now", last);
    expect(r.errors.length).toBeGreaterThan(0);
    expect(keys(r)).toContain(inferenceKey([A.id, B.id], C.id));
  }
});

test("moving a link from Dẫn tới to Tiền đề reverses the step instead of losing it", () => {
  const D = claim("dddddd444", "Giới hạn tồn tại");
  const name = (x: Claim) => claimFileName(x).replace(/\.md$/, "");
  const g: GraphData = { version: 1, claims: [A, B, C, D], edges: [{ from: C.id, to: D.id }] };
  const note = renderClaimNote(C, g, new Map(), null);
  expect(note).toContain(`[[${name(D)}]]`);
  // Bỏ D khỏi "Dẫn tới", thêm D vào "Tiền đề": người học sửa chiều suy luận thành D ⟹ C.
  const moved = note.replace(`## Dẫn tới\n- [[${name(D)}]]\n`, `## Tiền đề\n- [[${name(D)}]]\n`);
  expect(moved).not.toBe(note);
  const r = applyClaimNote(g, parseClaimNote(moved), "now", { pre: [], post: [D.id], steps: [] });
  expect(r.graph.edges).toEqual([{ from: D.id, to: C.id }]);
  expect(r.errors).toEqual([]);
});

test("editing only the learner's notes twice never removes a step the app added that the note did not show yet", async () => {
  const t = await setup({ version: 1, claims: [A, B, C], edges: [{ from: A.id, to: C.id, inf: "i1" }, { from: B.id, to: C.id, inf: "i1" }], notes: {} });
  // App thêm bước A ⟹ C nhưng ghi note C lỗi (note vẫn chỉ có A ∧ B).
  const { chmod } = await import("node:fs/promises");
  await t.graph.change((g) => ({ graph: { ...g, edges: [...g.edges, { from: A.id, to: C.id }] }, out: null }));
  await chmod(t.kdir, 0o555);
  try {
    await t.sync.exportClaims([C.id]).catch(() => {});
  } finally {
    await chmod(t.kdir, 0o755);
  }
  const keys = async () => inferencesOf((await t.graph.load()).edges).map((x) => inferenceKey(x.premises, x.conclusion)).sort();
  const path = await t.pathOf(C.id);
  for (const note of ["lần một", "lần hai"]) {
    // Chỉ sửa phần ghi chú riêng; giữ note không được ghi lại (thư mục chỉ đọc) để note vẫn thiếu dòng A ⟹ C.
    await edit(path, (x) => x.replace("## Ghi chú của tôi\n", `## Ghi chú của tôi\n${note}\n`));
    await chmod(t.kdir, 0o555);
    try {
      await t.sync.pull();
    } finally {
      await chmod(t.kdir, 0o755);
    }
    expect(await keys()).toEqual([inferenceKey([A.id], C.id), inferenceKey([A.id, B.id], C.id)].sort());
  }
});

test("a session note renamed in Obsidian gets its claim notes' links rewritten on a later sync", async () => {
  const s = makeSession({ kind: "learn", title: "Hiểu đạo hàm" });
  const A2 = { ...A, sources: [{ sessionId: s.id, nodeId: null, eventId: null }] };
  const t = await setup({ version: 1, claims: [A2, B, C], edges: [], notes: {} });
  t.sessions.set(s.id, { title: s.title, createdAt: s.createdAt });
  await t.sync.exportSession(s);
  await t.sync.exportClaims([A.id]);
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  const [old] = (await readdir(sdir)).filter((f) => f.endsWith(".md"));
  await rename(join(sdir, old), join(sdir, "Đạo hàm của tôi.md"));
  await t.sync.pull();
  await t.sync.pull();
  expect(await readFile(await t.pathOf(A.id), "utf8")).toContain("[[Đạo hàm của tôi");
});

test("a sync whose only claim to write is waiting for delete does not load the session list", async () => {
  const t = await setup({ version: 1, claims: [A, B, C], edges: [], notes: {} });
  let loads = 0;
  const sync = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => t.vault, sessions: async () => { loads++; return t.sessions; }, now: () => "2026-12-11T00:00:00.000Z" });
  await rm(await t.pathOf(A.id));
  await sync.pull();
  loads = 0;
  // A vừa chờ xóa vừa cần ghi (bằng chứng mới): không ghi note nào, không cần danh sách buổi.
  await sync.exportClaims([A.id]);
  expect(loads).toBe(0);
});

test("two session notes with the same id (a copy, a sync conflict file) do not make claim notes rewrite on every sync", async () => {
  const s = makeSession({ kind: "learn", title: "Hiểu đạo hàm" });
  const A2 = { ...A, sources: [{ sessionId: s.id, nodeId: null, eventId: null }] };
  const t = await setup({ version: 1, claims: [A2, B, C], edges: [], notes: {} });
  t.sessions.set(s.id, { title: s.title, createdAt: s.createdAt });
  await t.sync.exportSession(s);
  await t.sync.exportClaims([A.id]);
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  const [orig] = (await readdir(sdir)).filter((f) => f.endsWith(".md"));
  const copy = join(sdir, orig.replace(/\.md$/, " (conflict).md"));
  await writeFile(copy, await readFile(join(sdir, orig), "utf8"));
  const notePath = await t.pathOf(A.id);
  const texts: string[] = [];
  for (let i = 0; i < 4; i++) {
    // Mỗi lượt một trong hai bản được chạm tới (đồng bộ đám mây).
    const later = new Date(Date.now() + (i + 1) * 60_000);
    await utimes(i % 2 ? join(sdir, orig) : copy, later, later);
    await t.sync.pull();
    texts.push(await readFile(notePath, "utf8"));
  }
  // Note mệnh đề không bị ghi lại qua lại giữa hai tên.
  expect(new Set(texts).size).toBe(1);
  expect(texts[0]).toContain(orig.replace(/\.md$/, ""));
});

test("a note first seen after a vault move records only the steps it shows: a step only in the graph survives a later edit", async () => {
  const both: GraphData = { version: 1, claims: [A, B, C], edges: [{ from: A.id, to: C.id, inf: "s1" }, { from: B.id, to: C.id, inf: "s1" }], notes: {} };
  const t = await setup(both);
  // Đồng bộ tắt: một bước mới A ⇒ C vào đồ thị mà note của C không được ghi lại.
  await t.graph.change((g) => ({ graph: { ...g, edges: [...g.edges, { from: A.id, to: C.id }] }, out: null }));
  // Chuyển vault: chép nguyên thư mục sang chỗ mới rồi bật đồng bộ ở đó; mọi note là lần đầu thấy.
  const moved = await mkdtemp(join(tmpdir(), "lh-vault-moi-"));
  const { cp } = await import("node:fs/promises");
  await cp(join(t.vault, "LearnHarness"), join(moved, "LearnHarness"), { recursive: true });
  const sync = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => moved, sessions: async () => t.sessions, now: () => "2026-12-11T00:00:00.000Z" });
  expect((await sync.pull()).errors).toEqual([]);
  const kdir = join(moved, "LearnHarness", "Kiến thức");
  const noteC = join(kdir, (await readdir(kdir)).find((f) => f.includes(`(${C.id.slice(0, 6)})`))!);
  expect(await readFile(noteC, "utf8")).not.toMatch(/^- \[\[[^\]]*\(aaaaaa\)\]\]$/m);
  // Chỉ thêm chữ dưới "Ghi chú của tôi" của C.
  await edit(noteC, (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nnhớ ví dụ\n"));
  expect((await sync.pull()).errors).toEqual([]);
  const g = await t.graph.load();
  expect(inferencesOf(g.edges.filter((e) => e.to === C.id)).map((x) => inferenceKey(x.premises, C.id)).sort())
    .toEqual([inferenceKey([A.id, B.id], C.id), inferenceKey([A.id], C.id)].sort());
  expect(g.claims.find((c) => c.id === C.id)!.userNote).toBe("nhớ ví dụ");
});

/** Một buổi học đã xuất note và đã quét một lượt; trả thư mục note buổi và tên note. */
async function sessionSetup() {
  const s = makeSession({ kind: "learn", title: "Hiểu đạo hàm" });
  const A2 = { ...A, sources: [{ sessionId: s.id, nodeId: null, eventId: null }] };
  const t = await setup({ version: 1, claims: [A2, B, C], edges: [], notes: {} });
  t.sessions.set(s.id, { title: s.title, createdAt: s.createdAt });
  t.full.set(s.id, s);
  await t.sync.exportSession(s);
  await t.sync.pull();
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  const [orig] = (await readdir(sdir)).filter((f) => f.endsWith(".md"));
  const withNote = (x: string, note: string) => x.replace("## Ghi chú của tôi\n", `## Ghi chú của tôi\n${note}\n`);
  return { ...t, s, sdir, orig, withNote };
}

test("a session note renamed while a sync-conflict copy with older notes exists: the renamed note is followed, whatever the read order", async () => {
  for (const conflictName of ["0 xung dot.md", "zz xung dot.md"]) {
    const t = await sessionSetup();
    const old = await readFile(join(t.sdir, t.orig), "utf8");
    await edit(join(t.sdir, t.orig), (x) => t.withNote(x, "ghi chú mới"));
    await t.sync.pull();
    // Bản xung đột mang ghi chú cũ; rồi người học đổi tên note thật.
    await writeFile(join(t.sdir, conflictName), t.withNote(old, "ghi chú cũ"));
    await rename(join(t.sdir, t.orig), join(t.sdir, "Tên mới.md"));
    // Hai bản cùng id mà note app biết đã mất: không đoán, báo xung đột (dù bản nào được đọc trước), giữ ghi chú đã biết.
    expect((await t.sync.pull()).errors.join("\n")).toContain("không biết bản nào là note thật");
    expect((await t.sync.sessionNotes())[t.s.id]).toBe("ghi chú mới");
    await rm(join(t.sdir, conflictName));
    expect((await t.sync.pull()).errors).toEqual([]);
    expect((await t.sync.sessionNotes())[t.s.id]).toBe("ghi chú mới");
  }
});

test("a copy that still holds the known content is not taken for the session note when the real one is renamed and edited", async () => {
  const t = await sessionSetup();
  await writeFile(join(t.sdir, "X.md"), await readFile(join(t.sdir, t.orig), "utf8"));
  await t.sync.pull();
  await rename(join(t.sdir, t.orig), join(t.sdir, "Bản chính.md"));
  await edit(join(t.sdir, "Bản chính.md"), (x) => t.withNote(x, "NEW"));
  expect((await t.sync.pull()).errors.join("\n")).toContain("không biết bản nào là note thật");
  expect((await t.sync.sessionNotes())[t.s.id]).toBeUndefined();
  await rm(join(t.sdir, "X.md"));
  await t.sync.pull();
  expect((await t.sync.sessionNotes())[t.s.id]).toBe("NEW");
});

test("a new vault holding two notes of one session reports the conflict instead of picking one by name", async () => {
  const t = await sessionSetup();
  const raw = await readFile(join(t.sdir, t.orig), "utf8");
  await writeFile(join(t.sdir, t.orig), t.withNote(raw, "bản chính"));
  await writeFile(join(t.sdir, "X.md"), t.withNote(raw, "bản cũ"));
  const moved = await mkdtemp(join(tmpdir(), "lh-vault-moi-"));
  const { cp } = await import("node:fs/promises");
  await cp(join(t.vault, "LearnHarness"), join(moved, "LearnHarness"), { recursive: true });
  // Vault khác có cùng các note (chép tay từng note, không có file đánh dấu của vault cũ).
  await rm(join(moved, "LearnHarness", ".lh-vault-id"));
  const sync = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => moved, sessions: async () => t.sessions, now: () => "2026-12-11T00:00:00.000Z" });
  expect((await sync.pull()).errors.join("\n")).toContain("không biết bản nào là note thật");
  expect((await sync.sessionNotes())[t.s.id]).toBeUndefined();
});

test.skipIf(asRoot)("a renamed session note that cannot be read yet is not replaced by a new note at the old name", async () => {
  const t = await sessionSetup();
  const { chmod } = await import("node:fs/promises");
  await rename(join(t.sdir, t.orig), join(t.sdir, "Tên mới.md"));
  await edit(join(t.sdir, "Tên mới.md"), (x) => t.withNote(x, "ghi chú mới"));
  await chmod(join(t.sdir, "Tên mới.md"), 0o000);
  const s2 = { ...t.s, phase: "done" as const };
  t.full.set(t.s.id, s2);
  await t.sync.exportSession(s2);
  expect((await readdir(t.sdir)).filter((f) => f.endsWith(".md"))).toEqual(["Tên mới.md"]);
  await chmod(join(t.sdir, "Tên mới.md"), 0o644);
  expect((await t.sync.pull()).errors).toEqual([]);
  expect((await t.sync.sessionNotes())[t.s.id]).toBe("ghi chú mới");
  // Lần ghi note buổi bị hoãn được làm nốt ở lượt quét đó: note mang trạng thái mới, vẫn giữ ghi chú.
  const [only] = (await readdir(t.sdir)).filter((f) => f.endsWith(".md"));
  const text = await readFile(join(t.sdir, only), "utf8");
  expect(text).toContain("phase: done");
  expect(text).toContain("ghi chú mới");
});

test("a session note export held back by a conflict is written once the conflict is resolved, even after a restart", async () => {
  const t = await sessionSetup();
  const old = await readFile(join(t.sdir, t.orig), "utf8");
  await rename(join(t.sdir, t.orig), join(t.sdir, "Tên mới.md"));
  await edit(join(t.sdir, "Tên mới.md"), (x) => t.withNote(x, "bản một"));
  await writeFile(join(t.sdir, "xung dot.md"), t.withNote(old, "bản hai"));
  const s2 = { ...t.s, phase: "done" as const };
  t.full.set(t.s.id, s2);
  await t.sync.exportSession(s2);
  await rm(join(t.sdir, "xung dot.md"));
  // Khởi động lại: một đối tượng đồng bộ mới, cùng thư mục dữ liệu.
  const sync = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => t.vault, sessions: async () => t.sessions, session: async (id) => t.full.get(id) ?? null, now: () => "2026-12-11T00:00:00.000Z" });
  expect((await sync.pull()).errors).toEqual([]);
  const [only] = (await readdir(t.sdir)).filter((f) => f.endsWith(".md"));
  const text = await readFile(join(t.sdir, only), "utf8");
  expect(text).toContain("phase: done");
  expect(text).toContain("bản một");
});

test("a session note renamed, then a personal note made at the old name: the renamed note is still followed", async () => {
  const t = await sessionSetup();
  await rename(join(t.sdir, t.orig), join(t.sdir, "Tên mới.md"));
  await writeFile(join(t.sdir, t.orig), "note riêng của người học\n");
  await edit(join(t.sdir, "Tên mới.md"), (x) => t.withNote(x, "ghi chú trong note đổi tên"));
  for (let i = 0; i < 3; i++) await t.sync.pull();
  expect((await t.sync.sessionNotes())[t.s.id]).toBe("ghi chú trong note đổi tên");
  await t.sync.exportSession(t.s);
  expect(await readFile(join(t.sdir, t.orig), "utf8")).toBe("note riêng của người học\n");
  expect((await t.sync.pull()).errors).toEqual([]);
  expect((await t.sync.sessionNotes())[t.s.id]).toBe("ghi chú trong note đổi tên");
});

test("a session note renamed in Obsidian and saved again by the app before the next scan: no second note, the notes are kept", async () => {
  const t = await sessionSetup();
  await rename(join(t.sdir, t.orig), join(t.sdir, "Tên mới.md"));
  await edit(join(t.sdir, "Tên mới.md"), (x) => t.withNote(x, "ghi chú trong note đổi tên"));
  await t.sync.exportSession(t.s);
  const mine = [];
  for (const f of (await readdir(t.sdir)).filter((x) => x.endsWith(".md"))) if ((await readFile(join(t.sdir, f), "utf8")).includes(t.s.id)) mine.push(f);
  expect(mine).toHaveLength(1);
  expect(await readFile(join(t.sdir, mine[0]), "utf8")).toContain("ghi chú trong note đổi tên");
  await t.sync.pull();
  expect((await t.sync.sessionNotes())[t.s.id]).toBe("ghi chú trong note đổi tên");
});

test("a renamed session note that cannot be told from a conflict copy is reported, and the app does not write a third note", async () => {
  const t = await sessionSetup();
  const old = await readFile(join(t.sdir, t.orig), "utf8");
  await rename(join(t.sdir, t.orig), join(t.sdir, "Tên mới.md"));
  // Cả hai bản đều khác nội dung đã biết: không biết bản nào là note thật.
  await edit(join(t.sdir, "Tên mới.md"), (x) => t.withNote(x, "bản một"));
  await writeFile(join(t.sdir, "xung dot.md"), t.withNote(old, "bản hai"));
  const st = await t.sync.pull();
  expect(st.errors.join("\n")).toContain("không biết bản nào là note thật");
  await t.sync.exportSession(t.s);
  expect((await readdir(t.sdir)).filter((f) => f.endsWith(".md")).sort()).toEqual(["Tên mới.md", "xung dot.md"].sort());
  // Người học xóa bản thừa: lần quét sau theo bản còn lại.
  await rm(join(t.sdir, "xung dot.md"));
  expect((await t.sync.pull()).errors).toEqual([]);
  expect((await t.sync.sessionNotes())[t.s.id]).toBe("bản một");
});

test("Restore chosen after a background sync already finished a failed delete says the claim is gone, not that it was restored", async () => {
  const t = await setup();
  let fail = true;
  const flaky = Object.create(t.graph) as typeof t.graph;
  flaky.change = (async (fn: Parameters<typeof t.graph.change>[0]) => {
    if (fail) { fail = false; throw Object.assign(new Error("EBUSY: graph.json"), { code: "EBUSY" }); }
    return t.graph.change(fn);
  }) as typeof t.graph.change;
  const sync = new ObsidianSync({ dir: t.dir, graph: flaky, cards: t.cards, vaultPath: async () => t.vault, sessions: async () => t.sessions, now: () => "2026-12-11T00:00:00.000Z" });
  await rm(await t.pathOf(A.id));
  await sync.pull();
  fail = true;
  await sync.resolveDeletes([A.id], "delete").catch(() => {});
  // Lượt quét nền làm nốt lần xóa đã ghi; trang vẫn hiện A trong danh sách chờ, người học bấm Khôi phục.
  await sync.pull();
  const st = await sync.resolveDeletes([A.id], "restore");
  expect(st.actionErrors?.join("\n")).toContain("không khôi phục được");
  expect(st.pendingDeletes).toEqual([]);
});

test("the result of a delete or restore carries only that action's errors, not those of an earlier one", async () => {
  const t = await setup();
  let fail = true;
  const flaky = Object.create(t.graph) as typeof t.graph;
  flaky.change = (async (fn: Parameters<typeof t.graph.change>[0]) => {
    if (fail) { fail = false; throw Object.assign(new Error("EBUSY: graph.json"), { code: "EBUSY" }); }
    return t.graph.change(fn);
  }) as typeof t.graph.change;
  const sync = new ObsidianSync({ dir: t.dir, graph: flaky, cards: t.cards, vaultPath: async () => t.vault, sessions: async () => t.sessions, now: () => "2026-12-11T00:00:00.000Z" });
  await rm(await t.pathOf(A.id));
  await rm(await t.pathOf(C.id));
  await sync.pull();
  fail = true;
  await sync.resolveDeletes([A.id], "delete").catch(() => {});
  await sync.pull();
  expect((await sync.resolveDeletes([A.id], "restore")).actionErrors?.length).toBe(1);
  // Khôi phục C thành công: không mang lỗi của lần khôi phục A.
  const st = await sync.resolveDeletes([C.id], "restore");
  expect(st.actionErrors).toEqual([]);
  expect(await t.fileOf(C.id)).toBeDefined();
});

/** Chuyển sang một vault mới là bản chép của vault cũ; trả đồng bộ mới (state note của vault cũ bị quên). */
async function moveVault(t: Awaited<ReturnType<typeof sessionSetup>>) {
  const moved = await mkdtemp(join(tmpdir(), "lh-vault-moi-"));
  const { cp } = await import("node:fs/promises");
  await cp(join(t.vault, "LearnHarness"), join(moved, "LearnHarness"), { recursive: true });
  const sync = new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => moved, sessions: async () => t.sessions, session: async (id) => t.full.get(id) ?? null, now: () => "2026-12-11T00:00:00.000Z" });
  return { sync, sdir: join(moved, "LearnHarness", "Buổi học") };
}
const mdFiles = async (dir: string) => (await readdir(dir)).filter((f) => f.endsWith(".md")).sort();

test.skipIf(asRoot)("just after a vault move, a session note that cannot be read yet is not replaced by a new note", async () => {
  const t = await sessionSetup();
  const { chmod } = await import("node:fs/promises");
  await rename(join(t.sdir, t.orig), join(t.sdir, "B.md"));
  await edit(join(t.sdir, "B.md"), (x) => t.withNote(x, "NEW"));
  const m = await moveVault(t);
  await chmod(join(m.sdir, "B.md"), 0o000);
  const s2 = { ...t.s, phase: "done" as const };
  t.full.set(t.s.id, s2);
  await m.sync.exportSession(s2);
  expect(await mdFiles(m.sdir)).toEqual(["B.md"]);
  await chmod(join(m.sdir, "B.md"), 0o644);
  await m.sync.pull();
  expect(await mdFiles(m.sdir)).toHaveLength(1);
  expect((await m.sync.sessionNotes())[t.s.id]).toBe("NEW");
  const text = await readFile(join(m.sdir, (await mdFiles(m.sdir))[0]), "utf8");
  expect(text).toContain("phase: done");
  expect(text).toContain("NEW");
});

test("a held-back export retried while the folder cannot be listed does not write a third note", async () => {
  const t = await sessionSetup();
  const { chmod } = await import("node:fs/promises");
  const raw = await readFile(join(t.sdir, t.orig), "utf8");
  await rename(join(t.sdir, t.orig), join(t.sdir, "B.md"));
  await writeFile(join(t.sdir, "B.md"), t.withNote(raw, "NEW"));
  await writeFile(join(t.sdir, "X.md"), t.withNote(raw, "cũ"));
  const m = await moveVault(t);
  const s2 = { ...t.s, phase: "done" as const };
  t.full.set(t.s.id, s2);
  await m.sync.exportSession(s2);
  expect(await mdFiles(m.sdir)).toEqual(["B.md", "X.md"]);
  await chmod(m.sdir, 0o300);
  try {
    await m.sync.pull();
  } finally {
    await chmod(m.sdir, 0o755);
  }
  expect(await mdFiles(m.sdir)).toEqual(["B.md", "X.md"]);
  await rm(join(m.sdir, "X.md"));
  await m.sync.pull();
  expect(await mdFiles(m.sdir)).toHaveLength(1);
  expect((await m.sync.sessionNotes())[t.s.id]).toBe("NEW");
});

test.skipIf(asRoot)("a session note renamed only in letter case and unreadable for a moment is not replaced by a new note", async () => {
  const t = await sessionSetup();
  const { chmod } = await import("node:fs/promises");
  const lower = t.orig.toLowerCase();
  expect(lower).not.toBe(t.orig);
  await rename(join(t.sdir, t.orig), join(t.sdir, lower));
  await chmod(join(t.sdir, lower), 0o000);
  try {
    await t.sync.exportSession({ ...t.s, phase: "done" as const });
    expect(await mdFiles(t.sdir)).toEqual([lower]);
  } finally {
    await chmod(join(t.sdir, lower), 0o644);
  }
});

test("a session waiting for its note still counts while its own file cannot be read, and stops counting once it is deleted", async () => {
  const t = await setup();
  const s = makeSession({ kind: "learn", title: "Hiểu đạo hàm" });
  t.full.set(s.id, s);
  await mkdir(join(t.vault, "LearnHarness", "Buổi học", "x.md"), { recursive: true });
  await t.sync.exportSession(s);
  const withLoader = (session: (id: string) => Promise<Session | null>) =>
    new ObsidianSync({ dir: t.dir, graph: t.graph, cards: t.cards, vaultPath: async () => t.vault, sessions: async () => new Map(), session });
  expect((await withLoader(async () => { throw new Error("EBUSY: sessions/x.json"); }).status()).waitingSessions).toBe(1);
  expect((await withLoader(async () => null).status()).waitingSessions).toBe(0);
});

test("a new session waits until the next scan can read every note", async () => {
  const t = await setup();
  const s = makeSession({ kind: "learn", title: "Hiểu đạo hàm" });
  t.sessions.set(s.id, { title: s.title, createdAt: s.createdAt });
  t.full.set(s.id, s);
  const dir = join(t.vault, "LearnHarness", "Buổi học");
  const path = join(dir, "x.md");
  await mkdir(path, { recursive: true });
  await t.sync.exportSession(s);
  expect((await t.sync.status()).waitingSessions).toBe(1);
  expect(await mdFiles(dir)).toEqual(["x.md"]);

  await rm(path, { recursive: true });
  await writeFile(path, "Ghi chú riêng");
  await t.sync.pull();
  expect((await t.sync.status()).waitingSessions).toBe(0);
  expect(await mdFiles(dir)).toHaveLength(2);
});

test.skipIf(asRoot)("a session export that fails to create the notes folder is written by a later scan", async () => {
  const t = await setup();
  const { chmod } = await import("node:fs/promises");
  const s = makeSession({ kind: "learn", title: "Hiểu đạo hàm" });
  t.sessions.set(s.id, { title: s.title, createdAt: s.createdAt });
  t.full.set(s.id, s);
  const root = join(t.vault, "LearnHarness");
  await chmod(root, 0o500);
  try {
    await expect(t.sync.exportSession(s)).rejects.toThrow();
  } finally {
    await chmod(root, 0o755);
  }
  await t.sync.pull();
  expect(await mdFiles(join(root, "Buổi học"))).toHaveLength(1);
});

test("a known session note that the learner unmanaged (lh_managed removed, lh_id kept) is not written into; the managed copy is followed", async () => {
  const t = await sessionSetup();
  const raw = await readFile(join(t.sdir, t.orig), "utf8");
  await writeFile(join(t.sdir, "B.md"), t.withNote(raw, "NEW"));
  await writeFile(join(t.sdir, t.orig), raw.replace("lh_managed: true\n", ""));
  const s2 = { ...t.s, title: "Hiểu đạo hàm sâu hơn" };
  t.sessions.set(t.s.id, { title: s2.title, createdAt: s2.createdAt });
  t.full.set(t.s.id, s2);
  await t.sync.exportSession(s2);
  for (let i = 0; i < 3; i++) await t.sync.pull();
  expect(await mdFiles(t.sdir)).toHaveLength(2);
  expect((await t.sync.sessionNotes())[t.s.id]).toBe("NEW");
  expect(await readFile(join(t.sdir, t.orig), "utf8")).toBe(raw.replace("lh_managed: true\n", ""));
});

test("R40b-23: resolving deletions reports how many claims were really deleted or restored", async () => {
  const t = await setup();
  await rm(await t.pathOf(A.id));
  await t.sync.pull();
  expect((await t.sync.resolveDeletes([A.id, "khong-co"], "restore")).done).toBe(1);
  expect((await t.sync.resolveDeletes([A.id], "restore")).done).toBe(0);
});

test("a notes heading the learner reworded (level, case, trailing colon) still holds their notes, for claim and session notes", async () => {
  const t = await setup();
  await edit(await t.pathOf(A.id), (x) => x.replace("## Ghi chú của tôi\n", "### ghi chú của tôi:\nvẽ cát tuyến xoay dần\n"));
  await t.sync.pull();
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.userNote).toBe("vẽ cát tuyến xoay dần");
  await t.sync.exportClaims([A.id]);
  expect(await readFile(await t.pathOf(A.id), "utf8")).toContain("### ghi chú của tôi:\nvẽ cát tuyến xoay dần");
  const s = makeSession({ id: "sess01", title: "Đạo hàm", kind: "learn", phase: "done" });
  await t.sync.exportSession(s);
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  const spath = join(sdir, (await readdir(sdir))[0]);
  await edit(spath, (x) => x.replace("## Ghi chú của tôi\n", "# Ghi chú của tôi!\nCòn mơ hồ chỗ giới hạn.\n"));
  await t.sync.pull();
  expect(await t.sync.sessionNotes()).toEqual({ sess01: "Còn mơ hồ chỗ giới hạn." });
  await t.sync.exportSession(s);
  expect(await readFile(spath, "utf8")).toContain("Còn mơ hồ chỗ giới hạn.");
});

test("a note whose notes heading is gone keeps its notes: nothing is overwritten and the sync reports it", async () => {
  const t = await setup();
  await edit(await t.pathOf(A.id), (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nvẽ cát tuyến xoay dần\n"));
  await t.sync.pull();
  await edit(await t.pathOf(A.id), (x) => x.replace("## Ghi chú của tôi\n", "## Ý riêng\n"));
  const st = await t.sync.pull();
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.userNote).toBe("vẽ cát tuyến xoay dần");
  expect(st.errors.join("\n")).toContain("Ghi chú của tôi");
  await t.sync.exportClaims([A.id]);
  expect(await readFile(await t.pathOf(A.id), "utf8")).toContain("## Ý riêng\nvẽ cát tuyến xoay dần");
  const s = makeSession({ id: "sess01", title: "Đạo hàm", kind: "learn", phase: "done" });
  await t.sync.exportSession(s);
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  const spath = join(sdir, (await readdir(sdir))[0]);
  await edit(spath, (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nCòn mơ hồ.\n"));
  await t.sync.pull();
  await edit(spath, (x) => x.replace("## Ghi chú của tôi\n", "Ghi chú:\n"));
  const st2 = await t.sync.pull();
  expect(await t.sync.sessionNotes()).toEqual({ sess01: "Còn mơ hồ." });
  expect(st2.errors.join("\n")).toContain("Ghi chú của tôi");
  await expect(t.sync.exportSession(s)).rejects.toThrow("Ghi chú của tôi");
  expect(await readFile(spath, "utf8")).toContain("Ghi chú:\nCòn mơ hồ.");
});

test("the missing-heading warning stays on every later sync until the heading is back, for claim and session notes", async () => {
  const t = await setup();
  const s = makeSession({ id: "sess01", title: "Đạo hàm", kind: "learn", phase: "done" });
  await t.sync.exportSession(s);
  await t.sync.pull();
  await edit(await t.pathOf(A.id), (x) => x.replace("## Ghi chú của tôi\n", "## Ý riêng\nghi chú viết tiếp\n"));
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  const spath = join(sdir, (await readdir(sdir))[0]);
  await edit(spath, (x) => x.replace("## Ghi chú của tôi\n", "Ghi chú:\n"));
  const gone = (st: { errors: string[] }) => st.errors.filter((e) => e.includes("không thấy tiêu đề")).length;
  expect(gone(await t.sync.pull())).toBe(2);
  // Note không đổi ở các lượt sau: cảnh báo vẫn còn.
  expect(gone(await t.sync.pull())).toBe(2);
  expect(gone(await t.sync.status())).toBe(2);
  await edit(await t.pathOf(A.id), (x) => x.replace("## Ý riêng\n", "## Ghi chú của tôi\n"));
  await edit(spath, (x) => x.replace("Ghi chú:\n", "## Ghi chú của tôi\n"));
  expect(gone(await t.sync.pull())).toBe(0);
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.userNote).toBe("ghi chú viết tiếp");
});

test("a note with several lines that look like the notes heading (and none exact) gets its own warning, not 'heading not found'", async () => {
  const t = await setup();
  await t.sync.pull();
  await edit(await t.pathOf(A.id), (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi:\nghi chú\n### Ghi chú của tôi\nthêm\n"));
  const errors = (await t.sync.pull()).errors;
  expect(errors.filter((e) => e.includes("nhiều dòng giống tiêu đề"))).toHaveLength(1);
  expect(errors.filter((e) => e.includes("không thấy tiêu đề"))).toHaveLength(0);
  // App cần ghi lại note đó (mệnh đề đổi): lỗi lúc ghi cũng nói đúng lý do, không nói "không thấy tiêu đề".
  await t.graph.change((g) => ({ graph: { ...g, claims: g.claims.map((c) => (c.id === A.id ? { ...c, text: `${c.text} (sửa)` } : c)) }, out: null }));
  await t.sync.exportClaims([A.id]);
  const after = (await t.sync.status()).errors;
  expect(after.some((e) => e.includes("nhiều dòng giống tiêu đề"))).toBe(true);
  expect(after.filter((e) => e.includes("không thấy tiêu đề"))).toHaveLength(0);
});

test("a note deleted while it was missing its notes heading is no longer reported as missing the heading", async () => {
  const t = await setup();
  const s = makeSession({ id: "sess01", title: "Đạo hàm", kind: "learn", phase: "done" });
  await t.sync.exportSession(s);
  await t.sync.pull();
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  const spath = join(sdir, (await readdir(sdir))[0]);
  await edit(await t.pathOf(A.id), (x) => x.replace("## Ghi chú của tôi\n", "## Ý riêng\n"));
  await edit(spath, (x) => x.replace("## Ghi chú của tôi\n", "Ghi chú:\n"));
  const gone = (st: { errors: string[] }) => st.errors.filter((e) => e.includes("không thấy tiêu đề")).length;
  expect(gone(await t.sync.pull())).toBe(2);
  await rm(await t.pathOf(A.id));
  await rm(spath);
  expect(gone(await t.sync.pull())).toBe(0);
  expect(gone(await t.sync.pull())).toBe(0);
});

test("emptying the part under the notes heading still deletes the notes", async () => {
  const t = await setup();
  await edit(await t.pathOf(A.id), (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nvẽ cát tuyến\n"));
  await t.sync.pull();
  await edit(await t.pathOf(A.id), (x) => x.replace("## Ghi chú của tôi\nvẽ cát tuyến\n", "## Ghi chú của tôi\n"));
  expect((await t.sync.pull()).errors).toEqual([]);
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.userNote).toBeNull();
});
