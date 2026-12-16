import { mkdir, mkdtemp, rename, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { GraphStore } from "../server/store/graph";
import { SessionStore } from "../server/store/sessions";
import { DEFAULT_SETTINGS, saveSettings, loadSettings } from "../server/store/settings";
import { writeJsonAtomic } from "../server/store/files";
import { listVaultNotes } from "../server/importer";

async function setup(respond?: (req: EngineRequest) => unknown) {
  const dir = await mkdtemp(join(tmpdir(), "lh-notes-"));
  const vault = join(dir, "vault");
  await mkdir(join(vault, "Toán"), { recursive: true });
  await mkdir(join(vault, "LearnHarness"), { recursive: true });
  await mkdir(join(vault, ".obsidian"), { recursive: true });
  await writeFile(join(vault, "Toán", "Đạo hàm.md"), "# Đạo hàm\nĐạo hàm là độ dốc tức thời của hàm số.");
  await writeFile(join(vault, "Toán", "Giới hạn.md"), "Giới hạn là giá trị hàm tiến tới.");
  await writeFile(join(vault, "LearnHarness", "Của app.md"), "---\nlh_managed: true\n---\nx");
  await writeFile(join(vault, ".obsidian", "app.json"), "{}");
  await writeFile(join(vault, "ảnh.png"), "x");
  await saveSettings(dir, { ...DEFAULT_SETTINGS, vaultPath: vault });
  const engine = new FakeEngine(respond ?? ((req: EngineRequest) => {
    const labels = [...req.prompt.matchAll(/^## \[(n\d+)\]/gm)].map((m) => m[1]);
    return {
      claims: labels.map((l, i) => ({ key: `k${i + 1}`, text: `Mệnh đề từ ${l}`, kind: "concept", nodeId: l })),
      same: [], inferences: labels.length > 1 ? [{ premises: ["k2"], conclusion: "k1" }] : [],
    };
  }));
  const hub = new SessionHub();
  const orch = new Orchestrator({ dir, sessions: new SessionStore(dir), loadSettings: () => loadSettings(dir), loadProfile: async () => null, updateProfile: async (fn) => fn(null), engineFor: () => engine, hub, exporter: null });
  const app = createApp({ orch, dir, hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  const json = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { dir, vault, engine, app, json };
}

test("graph files written before notes existed still load (sources without note, no notes map)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-notes-old-"));
  await writeJsonAtomic(join(dir, "graph.json"), { version: 1, edges: [], claims: [{ id: "c", text: "t", kind: "fact", subjectId: null, sources: [{ sessionId: "s", nodeId: null, eventId: null }], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" }] });
  const g = await new GraphStore(dir).load();
  expect(g.claims[0].sources[0]).toEqual({ sessionId: "s", nodeId: null, eventId: null, note: null });
  expect(g.notes).toEqual({});
});

test("vault notes are listed (skipping LearnHarness/, hidden folders and non-notes) with new/imported/changed status", async () => {
  const t = await setup();
  let list = await (await t.json("GET", "/api/notes/vault")).json();
  expect(list.notes.map((n: { path: string; status: string }) => [n.path, n.status]).sort()).toEqual([["Toán/Giới hạn.md", "new"], ["Toán/Đạo hàm.md", "new"]]);
  const r = await (await t.json("POST", "/api/notes/import", { paths: ["Toán/Đạo hàm.md", "Toán/Giới hạn.md"], subjectId: null })).json();
  expect(r.added).toBe(2);
  const req = t.engine.calls[0];
  expect(req.role).toBe("extractor");
  expect(req.expect).toBe("notes");
  expect(req.prompt).toContain("Đạo hàm là độ dốc tức thời");
  const g = await new GraphStore(t.dir).load();
  expect(g.claims.map((c) => c.sources[0].note).sort()).toEqual(["Toán/Giới hạn.md", "Toán/Đạo hàm.md"]);
  expect(g.claims.every((c) => c.sources[0].sessionId === null)).toBe(true);
  expect(g.edges).toHaveLength(1);
  list = await (await t.json("GET", "/api/notes/vault")).json();
  expect(list.notes.every((n: { status: string }) => n.status === "imported")).toBe(true);
  const later = new Date(Date.now() + 60_000);
  await utimes(join(t.vault, "Toán", "Giới hạn.md"), later, later);
  list = await (await t.json("GET", "/api/notes/vault")).json();
  expect(list.notes.find((n: { path: string }) => n.path === "Toán/Giới hạn.md").status).toBe("changed");
});

test("import refuses paths outside the vault, inside LearnHarness/, and more than 20 notes; dropped .md files import without a vault", async () => {
  const t = await setup();
  expect((await t.json("POST", "/api/notes/import", { paths: ["../secret.md"] })).status).toBe(400);
  expect((await t.json("POST", "/api/notes/import", { paths: ["LearnHarness/Của app.md"] })).status).toBe(400);
  expect((await t.json("POST", "/api/notes/import", { paths: Array.from({ length: 21 }, (_, i) => `n${i}.md`) })).status).toBe(400);
  const f = new FormData();
  f.append("files", new File(["Tích phân là diện tích dưới đường cong."], "tich-phan.md"));
  const r = await t.app.request("/api/notes/import", { method: "POST", body: f });
  expect(r.status).toBe(200);
  expect((await r.json()).added).toBe(1);
  const g = await new GraphStore(t.dir).load();
  expect(g.claims[0].sources[0].note).toBe("tich-phan.md");
});

test("notes written on Windows (CRLF, BOM) lose their YAML frontmatter before going to the model", async () => {
  const t = await setup();
  await writeFile(join(t.vault, "Toán", "Tích phân.md"), "\uFEFF---\r\ntags: [toan]\r\naliases: [x]\r\n---\r\n# Tích phân\r\nTích phân là diện tích có dấu.");
  expect((await t.json("POST", "/api/notes/import", { paths: ["Toán/Tích phân.md"], subjectId: null })).status).toBe(200);
  const prompt = t.engine.calls[0].prompt;
  expect(prompt).toContain("Tích phân là diện tích có dấu.");
  expect(prompt).not.toContain("tags:");
  expect(prompt).not.toContain("\r");
});

test("an import with empty claims or duplicate keys is sent back to the model instead of being written", async () => {
  let n = 0;
  const t = await setup(() => (++n === 1
    ? { claims: [{ key: "k1", text: "  ", kind: "concept", nodeId: "n1" }, { key: "k1", text: "Trùng key", kind: "fact", nodeId: "n1" }], same: [], inferences: [{ premises: ["k1"], conclusion: "k1" }] }
    : { claims: [{ key: "k1", text: "Đạo hàm là độ dốc tức thời", kind: "concept", nodeId: "n1" }], same: [], inferences: [] }));
  const r = await (await t.json("POST", "/api/notes/import", { paths: ["Toán/Đạo hàm.md"], subjectId: null })).json();
  expect(r.added).toBe(1);
  expect(t.engine.calls).toHaveLength(2);
  expect(t.engine.calls[1].prompt + JSON.stringify(t.engine.calls[1])).toMatch(/rỗng|trùng/);
  expect((await new GraphStore(t.dir).load()).claims.map((c) => c.text)).toEqual(["Đạo hàm là độ dốc tức thời"]);
});

test("a subject deleted while its notes are being read is not written onto the new claims", async () => {
  let t!: Awaited<ReturnType<typeof setup>>;
  let subjectId = "";
  t = await setup(async () => {
    expect((await t.json("DELETE", `/api/subjects/${subjectId}`)).status).toBe(200);
    return { claims: [{ key: "k1", text: "Đạo hàm là độ dốc tức thời", kind: "concept", nodeId: "n1" }], same: [], inferences: [] };
  });
  subjectId = (await (await t.json("POST", "/api/subjects", { name: "Giải tích", field: "Toán" })).json()).id;
  expect((await t.json("POST", "/api/notes/import", { paths: ["Toán/Đạo hàm.md"], subjectId })).status).toBe(200);
  expect((await new GraphStore(t.dir).load()).claims.map((c) => c.subjectId)).toEqual([null]);
});

test("a broken link or a file that vanishes while listing the vault is skipped, not a failure of the whole list", async () => {
  const vault = await mkdtemp(join(tmpdir(), "lh-vault-"));
  await writeFile(join(vault, "Đạo hàm.md"), "# Đạo hàm");
  await symlink(join(vault, "đã xóa.md"), join(vault, "Lối tắt.md"));
  await mkdir(join(vault, "Thư mục.md"));
  await symlink(join(vault, "Thư mục.md"), join(vault, "Lối tắt thư mục.md"));
  expect((await listVaultNotes(vault, {})).notes.map((n) => n.path)).toEqual(["Đạo hàm.md"]);
});

test("R40-27: an import picked from one vault is refused after another tab switched the vault, and import history is kept per vault", async () => {
  const t = await setup();
  const list = await (await t.json("GET", "/api/notes/vault")).json();
  const other = join(t.dir, "vault-b");
  await mkdir(join(other, "Toán"), { recursive: true });
  await writeFile(join(other, "Toán", "Đạo hàm.md"), "Nội dung của vault B");
  await saveSettings(t.dir, { ...(await loadSettings(t.dir)), vaultPath: other });
  const r = await t.json("POST", "/api/notes/import", { paths: ["Toán/Đạo hàm.md"], subjectId: null, vault: list.vault });
  expect(r.status).toBe(409);
  expect(t.engine.calls).toHaveLength(0);
  // Nhập ở vault A rồi chuyển sang B: note cùng đường dẫn ở B vẫn là "mới".
  await saveSettings(t.dir, { ...(await loadSettings(t.dir)), vaultPath: t.vault });
  expect((await t.json("POST", "/api/notes/import", { paths: ["Toán/Đạo hàm.md"], subjectId: null, vault: t.vault })).status).toBe(200);
  await saveSettings(t.dir, { ...(await loadSettings(t.dir)), vaultPath: other });
  const b = await (await t.json("GET", "/api/notes/vault")).json();
  expect(b.notes.find((n: { path: string }) => n.path === "Toán/Đạo hàm.md").status).toBe("new");
});

test("a vault moved to another path keeps its import history once the sync has marked it with a vault id", async () => {
  const t = await setup();
  expect((await t.json("POST", "/api/notes/import", { paths: ["Toán/Đạo hàm.md"], subjectId: null, vault: t.vault })).status).toBe(200);
  // Phần đồng bộ ghi file đánh dấu vault sau lần nhập (lịch sử đang theo đường dẫn): lần liệt kê sau chuyển sang mã vault.
  await writeFile(join(t.vault, "LearnHarness", ".lh-vault-id"), "vault-abc\n");
  const status = async () => (await (await t.json("GET", "/api/notes/vault")).json()).notes.find((n: { path: string }) => n.path === "Toán/Đạo hàm.md").status;
  expect(await status()).toBe("imported");
  const moved = join(t.dir, "vault-moved");
  await rename(t.vault, moved);
  await saveSettings(t.dir, { ...(await loadSettings(t.dir)), vaultPath: moved });
  expect(await status()).toBe("imported");
});

test("R40-36: a note longer than one part is read whole in several parts, not cut at 12,000 characters", async () => {
  const t = await setup();
  const para = "Một đoạn ghi chú dài về đạo hàm. ".repeat(100);
  const long = Array.from({ length: 5 }, () => para).join("\n\n") + "\n\nĐIỀU Ở CUỐI GHI CHÚ";
  expect(long.length).toBeGreaterThan(12_000);
  await writeFile(join(t.vault, "Toán", "Dài.md"), long);
  expect((await t.json("POST", "/api/notes/import", { paths: ["Toán/Dài.md"], subjectId: null })).status).toBe(200);
  const prompts = t.engine.calls.map((c) => c.prompt).join("\n");
  expect(prompts).toContain("ĐIỀU Ở CUỐI GHI CHÚ");
  expect(prompts).toContain("Toán/Dài.md (phần 2/2)");
  // Quá dài hẳn thì từ chối, không đánh dấu đã nhập.
  await writeFile(join(t.vault, "Toán", "Rất dài.md"), "x".repeat(130_000));
  expect((await t.json("POST", "/api/notes/import", { paths: ["Toán/Rất dài.md"], subjectId: null })).status).toBe(400);
  const list = await (await t.json("GET", "/api/notes/vault")).json();
  expect(list.notes.find((n: { path: string }) => n.path === "Toán/Rất dài.md").status).toBe("new");
});

test("R40-37: the vault list reports the total and can be searched, so notes beyond the newest 500 can be found", async () => {
  const t = await setup();
  for (let i = 0; i < 503; i++) await writeFile(join(t.vault, `n${i}.md`), "x");
  const old = new Date("2020-01-01");
  await utimes(join(t.vault, "Toán", "Giới hạn.md"), old, old);
  const all = await (await t.json("GET", "/api/notes/vault")).json();
  expect(all.notes).toHaveLength(500);
  expect(all.total).toBe(505);
  expect(all.notes.some((n: { path: string }) => n.path === "Toán/Giới hạn.md")).toBe(false);
  const found = await (await t.json("GET", `/api/notes/vault?q=${encodeURIComponent("giới")}`)).json();
  expect(found.notes.map((n: { path: string }) => n.path)).toEqual(["Toán/Giới hạn.md"]);
  expect(found.total).toBe(1);
});

test("R40b-36: splitting a long note never cuts an emoji (surrogate pair) in half", async () => {
  const { splitNote } = await import("../server/importer");
  const parts = splitNote("a".repeat(11999) + "😀z");
  // Không có nửa cặp surrogate nào lẻ loi ở đầu hay cuối một phần.
  expect(parts.some((x) => /[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/.test(x))).toBe(false);
  expect(parts.join("")).toBe("a".repeat(11999) + "😀z");
});

test("R40b-27: import history from the old version is tied once to the vault in use, so another vault's note at the same path is new", async () => {
  const t = await setup();
  await new GraphStore(t.dir).change((g) => ({ graph: { ...g, notes: { "Toán/Đạo hàm.md": "2999-01-01T00:00:00.000Z" } }, out: null }));
  const a = await (await t.json("GET", "/api/notes/vault")).json();
  expect(a.notes.find((n: { path: string }) => n.path === "Toán/Đạo hàm.md").status).toBe("imported");
  const other = join(t.dir, "vault-b");
  await mkdir(join(other, "Toán"), { recursive: true });
  await writeFile(join(other, "Toán", "Đạo hàm.md"), "Ghi chú của vault B");
  await saveSettings(t.dir, { ...(await loadSettings(t.dir)), vaultPath: other });
  const b = await (await t.json("GET", "/api/notes/vault")).json();
  expect(b.notes.find((n: { path: string }) => n.path === "Toán/Đạo hàm.md").status).toBe("new");
});

test("R40b-37: an exact name match comes first even among 500 newer partial matches, and further pages load with offset", async () => {
  const t = await setup();
  const old = new Date("2020-01-01");
  await writeFile(join(t.vault, "a.md"), "x");
  await utimes(join(t.vault, "a.md"), old, old);
  for (let i = 1; i <= 500; i++) await writeFile(join(t.vault, `${i}a.md`), "x");
  const found = await (await t.json("GET", "/api/notes/vault?q=a.md")).json();
  expect(found.total).toBe(501);
  expect(found.notes[0].path).toBe("a.md");
  const next = await (await t.json("GET", "/api/notes/vault?q=a.md&offset=500")).json();
  expect(next.notes).toHaveLength(1);
});

test("moving import history onto the vault id keeps the later import when a note has both keys", async () => {
  const { migrateImportHistory } = await import("../server/importer");
  const vault = "/v";
  const out = migrateImportHistory({ "vault:abc::a.md": "2026-12-01T00:00:00.000Z", "/v::a.md": "2026-12-10T00:00:00.000Z", "vault:abc::b.md": "2026-12-10T00:00:00.000Z", "/v::b.md": "2026-12-01T00:00:00.000Z" }, vault, "vault:abc");
  expect(out).toEqual({ "vault:abc::a.md": "2026-12-10T00:00:00.000Z", "vault:abc::b.md": "2026-12-10T00:00:00.000Z" });
});
