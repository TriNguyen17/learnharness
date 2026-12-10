import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { launcherArgs, shortcutScript, vbsScript } from "../scripts/install-app";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { SessionStore } from "../server/store/sessions";
import { loadSettings } from "../server/store/settings";

test("launcherArgs quotes repo paths with spaces and includes distro, port and browser path", () => {
  const args = launcherArgs({ distro: "Ubuntu", repo: "/home/u/my repo", port: 4321, browser: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", node: "/usr/bin/node" });
  expect(args).toEqual(["-Distro", "Ubuntu", "-Repo", "/home/u/my repo", "-Port", "4321", "-Browser", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "-Node", "/usr/bin/node"]);
  const vbs = vbsScript("C:\\Users\\A B\\AppData\\Local\\LearnHarness\\launcher.ps1", args);
  expect(vbs).toContain('""C:\\Users\\A B\\AppData\\Local\\LearnHarness\\launcher.ps1""');
  expect(vbs).toContain('""/home/u/my repo""');
  expect(vbs).toContain("-WindowStyle Hidden");
  expect(vbs.trim().endsWith(", 0, False")).toBe(true);
});

test("shortcutScript escapes single quotes and sets TargetPath, Arguments, IconLocation, WindowStyle 7", () => {
  const s = shortcutScript({ target: "C:\\Windows\\System32\\wscript.exe", args: '"C:\\Users\\O\'Neil\\launcher.vbs"', icon: "C:\\Users\\O'Neil\\icon.ico", lnkPath: "C:\\Users\\O'Neil\\Desktop\\LearnHarness.lnk" });
  expect(s).toContain("'C:\\Users\\O''Neil\\Desktop\\LearnHarness.lnk'");
  expect(s).toContain(".TargetPath = 'C:\\Windows\\System32\\wscript.exe'");
  expect(s).toContain(".Arguments = '\"C:\\Users\\O''Neil\\launcher.vbs\"'");
  expect(s).toContain(".IconLocation = 'C:\\Users\\O''Neil\\icon.ico'");
  expect(s).toContain(".WindowStyle = 7");
  expect(s).toContain(".Save()");
});

async function app(remote: string, onShutdown = () => {}) {
  const dir = await mkdtemp(join(tmpdir(), "lh-app-"));
  const hub = new SessionHub();
  const orch = new Orchestrator({ dir, sessions: new SessionStore(dir), loadSettings: () => loadSettings(dir), loadProfile: async () => null, saveProfile: async () => {}, engineFor: () => new FakeEngine(() => ({})), hub, exporter: null });
  return createApp({ orch, dir, hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }), remoteAddress: () => remote, onShutdown });
}

test("GET /api/health → 200 {ok:true}; POST /api/shutdown from a non-loopback address → 403", async () => {
  let stopped = 0;
  const local = await app("127.0.0.1", () => stopped++);
  expect(await (await local.request("http://localhost:4321/api/health")).json()).toEqual({ ok: true });
  expect((await local.request("http://localhost:4321/api/shutdown", { method: "POST" })).status).toBe(202);
  await new Promise((r) => setTimeout(r, 20));
  expect(stopped).toBe(1);
  const remote = await app("192.168.1.9", () => stopped++);
  expect((await remote.request("http://localhost:4321/api/shutdown", { method: "POST" })).status).toBe(403);
  expect(stopped).toBe(1);
});

test("requests from other websites are refused: foreign Origin on POST → 403, foreign Host (DNS rebinding) → 403", async () => {
  const a = await app("127.0.0.1");
  const body = JSON.stringify({ goal: "x", context: "", goalType: "deep" });
  const post = (origin: string | null, host = "http://localhost:4321") =>
    a.request(`${host}/api/sessions`, { method: "POST", body, headers: { "content-type": "application/json", ...(origin ? { origin } : {}) } });
  expect((await post("https://evil.example")).status).toBe(403);
  expect((await post("http://localhost:5173")).status).not.toBe(403);
  expect((await post(null)).status).not.toBe(403);
  expect((await a.request("http://evil.example:4321/api/health")).status).toBe(403);
  expect((await a.request("http://127.0.0.1:4321/api/health")).status).toBe(200);
});
