// Hồi quy cho các lỗi Obsidian trong lượt review Codex 40 mục (R40-xx).
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { Claim, GraphData } from "../shared/graph";
import { ObsidianSync } from "../server/obsidian-sync";
import { CardStore } from "../server/store/cards";
import { GraphStore } from "../server/store/graph";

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
