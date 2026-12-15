// Hồi quy cho các lỗi Obsidian trong lượt review Codex 40 mục (R40-xx).
import { writeFileSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { Claim, GraphData } from "../shared/graph";
import { ObsidianSync } from "../server/obsidian-sync";
import { CardStore } from "../server/store/cards";
import { GraphStore } from "../server/store/graph";
import { asRoot } from "./helpers";

const claim = (id: string, text: string, over: Partial<Claim> = {}): Claim => ({
  id, text, kind: "concept", subjectId: null, sources: [], evidence: { correct: 0, total: 0 },
  createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z", userNote: null, ...over,
});
const A = claim("aaaaaa111", "Đạo hàm là giới hạn của tỉ số");
const B = claim("bbbbbb222", "Hệ số góc tiếp tuyến bằng đạo hàm");
const C = claim("cccccc333", "Vận tốc tức thời là đạo hàm của quãng đường");

let tick = 0;
async function edit(path: string, fn: (t: string) => string) {
  await writeFile(path, fn(await readFile(path, "utf8")));
  const t = new Date(Date.now() + 10_000 + ++tick * 1000);
  await utimes(path, t, t);
}

export async function setup(g: GraphData = { version: 1, claims: [A, B, C], edges: [{ from: A.id, to: B.id }], notes: {} }, vaultPath?: () => Promise<string | null>) {
  const dir = await mkdtemp(join(tmpdir(), "lh-sync40-"));
  const vault = await mkdtemp(join(tmpdir(), "lh-vault40-"));
  const graph = new GraphStore(dir);
  await graph.change(() => ({ graph: g, out: null }));
  const cards = new CardStore(dir);
  const sync = new ObsidianSync({ dir, graph, cards, vaultPath: vaultPath ?? (async () => vault), sessions: async () => new Map(), now: () => "2026-12-11T00:00:00.000Z" });
  const kdir = join(vault, "LearnHarness", "Kiến thức");
  const fileOf = async (id: string) => (await readdir(kdir)).find((f) => f.includes(`(${id.slice(0, 6)})`));
  const pathOf = async (id: string) => join(kdir, (await fileOf(id))!);
  await sync.exportClaims([A.id, B.id, C.id]);
  return { dir, vault, graph, cards, sync, kdir, fileOf, pathOf };
}

test("R40-01: a copied claim note with the same lh_id does not flip the graph back and forth between syncs", async () => {
  const t = await setup();
  const orig = await t.pathOf(A.id);
  const copy = join(t.kdir, "Bản sao.md");
  await copyFile(orig, copy);
  await edit(copy, (x) => x.replace(A.text, "Edited copy").replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nMy new note\n"));
  for (let i = 0; i < 4; i++) {
    const st = await t.sync.pull();
    const a = (await t.graph.load()).claims.find((c) => c.id === A.id)!;
    expect(a.text).toBe(A.text);
    expect(a.userNote).toBeNull();
    expect(st.errors.join("\n")).toContain("Bản sao.md");
    expect(st.pendingDeletes).toEqual([]);
  }
  // Note app biết vẫn được sửa bình thường.
  await edit(orig, (x) => x.replace(A.text, "Đạo hàm là giới hạn tỉ số gia số"));
  await t.sync.pull();
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.text).toBe("Đạo hàm là giới hạn tỉ số gia số");
});

test("R40-01: two notes with the same lh_id and no known note: the graph keeps its text and neither is written over", async () => {
  const t = await setup();
  const orig = await t.pathOf(A.id);
  await copyFile(orig, join(t.kdir, "Một.md"));
  await rename(orig, join(t.kdir, "Hai.md"));
  await edit(join(t.kdir, "Một.md"), (x) => x.replace(A.text, "Bản một"));
  await edit(join(t.kdir, "Hai.md"), (x) => x.replace(A.text, "Bản hai"));
  const st = await t.sync.pull();
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.text).toBe(A.text);
  expect(st.errors.join("\n")).toContain("2 note cùng một mệnh đề");
  expect(st.pendingDeletes).toEqual([]);
  expect(await readFile(join(t.kdir, "Một.md"), "utf8")).toContain("Bản một");
  expect(await readFile(join(t.kdir, "Hai.md"), "utf8")).toContain("Bản hai");
});

test("R40-28: a claim note renamed to .MD is still the claim's note, not a deleted one", async () => {
  const t = await setup();
  const orig = await t.pathOf(A.id);
  const upper = orig.replace(/\.md$/, ".MD");
  await rename(orig, upper);
  const st = await t.sync.pull();
  expect(st.pendingDeletes).toEqual([]);
  await edit(upper, (x) => x.replace(A.text, "Câu mới"));
  await t.sync.pull();
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.text).toBe("Câu mới");
});

const profile = { version: 1 as const, updatedAt: "t", interviewSessionId: null, summary: "Tóm tắt hồ sơ", traits: [], teachingAdjustments: [], experiments: [], adaptedAt: null };
const calib = { answered: 0, avgConfidence: 0, accuracy: 0, gap: 0 } as never;

test("R40-02: exporting the profile while the vault is unmounted does not create a new vault nor lose the sync state; it is written once the vault is back", async () => {
  let path: string | null = null;
  const t = await setup(undefined, async () => path);
  path = t.vault;
  await t.sync.exportClaims([A.id, B.id, C.id]);
  const gone = `${t.vault}-moved`;
  await rename(t.vault, gone);
  await expect(t.sync.exportProfile(profile, calib)).rejects.toThrow();
  await expect(readdir(t.vault)).rejects.toThrow();
  await rename(gone, t.vault);
  // State kept: no note is taken for deleted; the profile owed is written by the next scan.
  let latest = profile;
  (t.sync as unknown as { d: { profile: () => Promise<unknown> } }).d.profile = async () => ({ p: latest, c: calib });
  latest = { ...profile, summary: "Hồ sơ mới" };
  const st = await t.sync.pull();
  expect(st.pendingDeletes).toEqual([]);
  expect(st.errors).toEqual([]);
  expect(await readFile(join(t.vault, "LearnHarness", "Hồ sơ của tôi.md"), "utf8")).toContain("Hồ sơ mới");
});

test("R40-29: a claim note moved onto the profile note's name is not overwritten by the profile export", async () => {
  const t = await setup();
  const target = join(t.vault, "LearnHarness", "Hồ sơ của tôi.md");
  await rename(await t.pathOf(A.id), target);
  await expect(t.sync.exportProfile(profile, calib)).rejects.toThrow(/không phải note hồ sơ/);
  expect(await readFile(target, "utf8")).toContain(A.text);
  // Note hồ sơ thật thì vẫn ghi lại được, giữ ghi chú của người học.
  await rm(target);
  await t.sync.exportProfile(profile, calib);
  await edit(target, (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nghi chú riêng\n"));
  await t.sync.exportProfile({ ...profile, summary: "Mới" }, calib);
  const txt = await readFile(target, "utf8");
  expect(txt).toContain("Mới");
  expect(txt).toContain("ghi chú riêng");
});

test.skipIf(asRoot)("R40-03: when the notes folder cannot be created, the claims to export stay owed and are written on the next sync", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-sync40-"));
  const vault = await mkdtemp(join(tmpdir(), "lh-vault40-"));
  const graph = new GraphStore(dir);
  await graph.change(() => ({ graph: { version: 1, claims: [A, B], edges: [{ from: A.id, to: B.id }], notes: {} }, out: null }));
  const sync = new ObsidianSync({ dir, graph, cards: new CardStore(dir), vaultPath: async () => vault, sessions: async () => new Map() });
  // Thư mục của app chỉ đọc: tạo thư mục Kiến thức lỗi EACCES.
  await mkdir(join(vault, "LearnHarness"));
  await chmod(join(vault, "LearnHarness"), 0o555);
  await expect(sync.exportClaims([A.id])).rejects.toThrow();
  const state = JSON.parse(await readFile(join(dir, "obsidian-sync.json"), "utf8"));
  expect(state.dirty).toEqual(expect.arrayContaining([A.id, B.id]));
  await chmod(join(vault, "LearnHarness"), 0o755);
  const st = await sync.pull();
  expect(st.errors).toEqual([]);
  const files = await readdir(join(vault, "LearnHarness", "Kiến thức"));
  expect(files.filter((f) => f.endsWith(".md"))).toHaveLength(2);
  expect(JSON.parse(await readFile(join(dir, "obsidian-sync.json"), "utf8")).dirty).toEqual([]);
});

test("R40-25: restoring a deleted claim note brings back the learner's own notes; editing it afterwards keeps them in the graph", async () => {
  const t = await setup();
  const path = await t.pathOf(A.id);
  await edit(path, (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nnhớ hình vẽ cát tuyến\n"));
  await t.sync.pull();
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.userNote).toBe("nhớ hình vẽ cát tuyến");
  await rm(path);
  expect((await t.sync.pull()).pendingDeletes.map((x) => x.id)).toEqual([A.id]);
  await t.sync.resolveDeletes([A.id], "restore");
  const back = await t.pathOf(A.id);
  expect(await readFile(back, "utf8")).toContain("nhớ hình vẽ cát tuyến");
  await edit(back, (x) => x.replace(A.text, "Đạo hàm là giới hạn của tỉ số gia số"));
  await t.sync.pull();
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.userNote).toBe("nhớ hình vẽ cát tuyến");
});

test("R40-25: a session note deleted in Obsidian and written again keeps the learner's notes", async () => {
  const { makeSession } = await import("./helpers");
  const t = await setup();
  const s = makeSession({ id: "sess01", title: "Đạo hàm", kind: "learn", phase: "done" });
  await t.sync.exportSession(s);
  const sdir = join(t.vault, "LearnHarness", "Buổi học");
  const [file] = await readdir(sdir);
  await edit(join(sdir, file), (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nôn lại quy tắc chuỗi\n"));
  await t.sync.pull();
  expect(await t.sync.sessionNotes()).toEqual({ sess01: "ôn lại quy tắc chuỗi" });
  await rm(join(sdir, file));
  await t.sync.exportSession(s);
  expect(await readFile(join(sdir, file), "utf8")).toContain("ôn lại quy tắc chuỗi");
  expect(await t.sync.sessionNotes()).toEqual({ sess01: "ôn lại quy tắc chuỗi" });
});

test("R40-26: an edit the learner saves while the app is writing the note is not overwritten", async () => {
  const { writeManaged, NoteChanged } = await import("../server/obsidian");
  const t = await setup();
  const path = await t.pathOf(A.id);
  const before = await readFile(path, "utf8");
  const write = writeManaged(path, (ex) => {
    // Người học lưu đúng lúc app đang dựng và ghi bản mới.
    writeFileSync(path, `${ex}\nchỉnh sửa mới`);
    return `${ex}\nbản của app`;
  }, A.id);
  await expect(write).rejects.toBeInstanceOf(NoteChanged);
  expect(await readFile(path, "utf8")).toBe(`${before}\nchỉnh sửa mới`);
  expect((await readdir(t.kdir)).filter((f) => f.includes("xung đột") || f.endsWith(".tmp"))).toEqual([]);
  // Không ai sửa thì ghi bình thường, không để lại bản xung đột.
  await writeManaged(path, (ex) => `${ex}\nlần hai`, A.id);
  expect(await readFile(path, "utf8")).toContain("lần hai");
  expect((await readdir(t.kdir)).filter((f) => f.includes("xung đột"))).toEqual([]);
});

test("R40-38: renaming a claim note rewrites the links to it in the related claims' notes", async () => {
  const t = await setup();
  const oldName = (await t.fileOf(A.id))!.replace(/\.md$/, "");
  expect(await readFile(await t.pathOf(B.id), "utf8")).toContain(`[[${oldName}]]`);
  await rename(await t.pathOf(A.id), join(t.kdir, "Định nghĩa đạo hàm.md"));
  const st = await t.sync.pull();
  expect(st.errors).toEqual([]);
  const b = await readFile(await t.pathOf(B.id), "utf8");
  expect(b).toContain("[[Định nghĩa đạo hàm]]");
  expect(b).not.toContain(`[[${oldName}]]`);
  // Người học sửa note B sau đó: cạnh A → B vẫn còn.
  await edit(await t.pathOf(B.id), (x) => x.replace("## Ghi chú của tôi\n", "## Ghi chú của tôi\nghi chú\n"));
  await t.sync.pull();
  expect((await t.graph.load()).edges).toEqual([{ from: A.id, to: B.id }]);
});

test.skipIf(asRoot)("R40b-01: while the known note cannot be read, a copy with the same lh_id is not followed", async () => {
  const t = await setup();
  const orig = await t.pathOf(A.id);
  const copy = join(t.kdir, "Bản sao.md");
  await copyFile(orig, copy);
  await edit(copy, (x) => x.replace(A.text, "Bản sao sửa"));
  // Note chính còn đó mà đọc lỗi (không có quyền đọc).
  await chmod(orig, 0o000);
  // mtime đổi để lượt quét phải đọc lại note chính (và gặp lỗi đọc).
  const later = new Date(Date.now() + 60_000);
  await utimes(orig, later, later);
  const st = await t.sync.pull();
  await chmod(orig, 0o644);
  expect((await t.graph.load()).claims.find((c) => c.id === A.id)!.text).toBe(A.text);
  expect(st.errors.join("\n")).toContain("Không đọc được note");
  const state = JSON.parse(await readFile(join(t.dir, "obsidian-sync.json"), "utf8"));
  expect(state.claims[A.id].file).toBe(orig.split("/").pop());
});

test("R40b-03: claims to export are owed on disk even when reading the graph fails before anything is written", async () => {
  const t = await setup();
  const realLoad = t.graph.load.bind(t.graph);
  t.graph.load = (async () => { throw new Error("EIO"); }) as typeof realLoad;
  await expect(t.sync.exportClaims([A.id])).rejects.toThrow("EIO");
  t.graph.load = realLoad;
  expect(JSON.parse(await readFile(join(t.dir, "obsidian-sync.json"), "utf8")).dirty).toContain(A.id);
});

test("R40b-26: with an earlier conflict copy already there, the old note is still kept aside under a free name before it is replaced", async () => {
  const { keepAside, writeManaged } = await import("../server/obsidian");
  const t = await setup();
  const path = await t.pathOf(A.id);
  const first = path.replace(/\.md$/, " (xung đột).md");
  await writeFile(first, "bản xung đột cũ");
  const kept = await keepAside(path);
  expect(kept).toBe(path.replace(/\.md$/, " (xung đột 2).md"));
  // Bản giữ là cùng một file (hard link): người học sửa tại chỗ thì nội dung mới nằm ở đó.
  await writeFile(path, "\nsửa tại chỗ", { flag: "a" });
  expect(await readFile(kept!, "utf8")).toContain("sửa tại chỗ");
  await rm(kept!);
  await writeManaged(path, (ex) => `${ex}\nlần ghi mới`, A.id);
  expect(await readFile(first, "utf8")).toBe("bản xung đột cũ");
  expect((await readdir(t.kdir)).filter((f) => f.includes("xung đột 2"))).toEqual([]);
});

test("R40b NEW-06: a profile note owed through profileLater is written by the next scan", async () => {
  const t = await setup();
  (t.sync as unknown as { d: { profile: () => Promise<unknown> } }).d.profile = async () => ({ p: { ...profile, summary: "Hồ sơ hoãn" }, c: calib });
  await t.sync.profileLater();
  await t.sync.pull();
  expect(await readFile(join(t.vault, "LearnHarness", "Hồ sơ của tôi.md"), "utf8")).toContain("Hồ sơ hoãn");
});

test("R40b-02: the first export into a configured vault folder that is not there (drive not mounted) writes nothing and creates no folder", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-sync40b-"));
  const vault = join(await mkdtemp(join(tmpdir(), "lh-mnt-")), "chua-gan", "Vault");
  const graph = new GraphStore(dir);
  await graph.change(() => ({ graph: { version: 1, claims: [A], edges: [], notes: {} }, out: null }));
  const sync = new ObsidianSync({ dir, graph, cards: new CardStore(dir), vaultPath: async () => vault, sessions: async () => new Map() });
  await expect(sync.exportProfile(profile, calib)).rejects.toThrow(/Chưa kiểm được thư mục vault/);
  await expect(sync.exportClaims([A.id])).rejects.toThrow();
  await expect(readdir(vault)).rejects.toThrow();
  expect(JSON.parse(await readFile(join(dir, "obsidian-sync.json"), "utf8"))).toMatchObject({ profilePending: true, dirty: [A.id] });
});

test("R40b-38: renaming both ends of a link rewrites both notes to the new names", async () => {
  const t = await setup();
  await rename(await t.pathOf(A.id), join(t.kdir, "Định nghĩa đạo hàm.md"));
  await rename(await t.pathOf(B.id), join(t.kdir, "Hệ số góc.md"));
  await t.sync.pull();
  expect(await readFile(join(t.kdir, "Hệ số góc.md"), "utf8")).toContain("[[Định nghĩa đạo hàm]]");
  expect(await readFile(join(t.kdir, "Định nghĩa đạo hàm.md"), "utf8")).toContain("[[Hệ số góc]]");
});
