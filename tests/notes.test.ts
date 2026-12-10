import { mkdir, mkdtemp, utimes, writeFile } from "node:fs/promises";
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

async function setup() {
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
  const engine = new FakeEngine((req: EngineRequest) => {
    const labels = [...req.prompt.matchAll(/^## \[(n\d+)\]/gm)].map((m) => m[1]);
    return {
      claims: labels.map((l, i) => ({ key: `k${i + 1}`, text: `Mệnh đề từ ${l}`, kind: "concept", nodeId: l })),
      same: [], edges: labels.length > 1 ? [{ from: "k2", to: "k1" }] : [],
    };
  });
  const hub = new SessionHub();
  const orch = new Orchestrator({ dir, sessions: new SessionStore(dir), loadSettings: () => loadSettings(dir), loadProfile: async () => null, saveProfile: async () => {}, engineFor: () => engine, hub, exporter: null });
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
