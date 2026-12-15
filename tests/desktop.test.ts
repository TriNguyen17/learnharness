import { createRequire } from "node:module";
import { expect, test, vi } from "vitest";
import { VoiceRelay } from "../server/voice";
import { appPackageJson, shortcutScript } from "../scripts/install-app";

const lib = createRequire(import.meta.url)("../desktop/lib.cjs") as {
  serveArgs(c: { distro: string; repo: string; port: number; node: string }): string[];
  chromePath(env: Record<string, string | undefined>, exists: (p: string) => boolean): string | null;
  chromeArgs(url: string, profile: string): string[];
  isExternal(url: string, base: string): boolean;
  isAppUrl(url: string, base: string): boolean;
  stopServer(base: string, f: (url: string, init?: unknown) => Promise<{ ok: boolean }>, opts?: { waitMs?: number; everyMs?: number }): Promise<boolean>;
  lockRendererNetwork(app: unknown, port: number): void;
  ensureServer(d: { probe(): Promise<"up" | "starting" | "down" | "foreign">; start(): { exited(): boolean }; sleep(ms: number): Promise<void>; tries?: number }): Promise<boolean>;
  healthState(status: number, json: unknown): "up" | "starting" | "down" | "foreign";
  ownsFrom(json: unknown): boolean;
  voiceSessions(d: { create(): Promise<string>; cancel(id: string): Promise<void> }): {
    listen(wait: (id: string) => Promise<string | null>): Promise<string | null>;
    cancel(): Promise<void>;
  };
};

test("serveArgs starts serve.sh in the right distro with port and node", () => {
  expect(lib.serveArgs({ distro: "Ubuntu", repo: "/home/u/my repo", port: 4321, node: "/usr/bin/node" }))
    .toEqual(["-d", "Ubuntu", "--", "bash", "/home/u/my repo/scripts/serve.sh", "4321", "/usr/bin/node"]);
});

test("chromePath finds Chrome in Program Files, then per-user install; never Edge", () => {
  const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" };
  expect(lib.chromePath(env, (p) => p === "C:\\Users\\a\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe")).toBe("C:\\Users\\a\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe");
  expect(lib.chromePath(env, (p) => p.startsWith("C:\\Program Files\\Google"))).toBe("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");
  expect(lib.chromePath(env, (p) => p.includes("Edge"))).toBeNull();
});

test("chromeArgs opens a small app window with its own profile", () => {
  const a = lib.chromeArgs("http://127.0.0.1:4321/#/voice/abc", "C:\\L\\voice");
  expect(a).toContain("--app=http://127.0.0.1:4321/#/voice/abc");
  expect(a).toContain("--user-data-dir=C:\\L\\voice");
  expect(a.some((x) => x.startsWith("--window-size="))).toBe(true);
});

test("isExternal: only links leaving the app open in the default browser", () => {
  expect(lib.isExternal("https://vi.wikipedia.org/wiki/X", "http://127.0.0.1:4321")).toBe(true);
  expect(lib.isExternal("http://127.0.0.1:4321/#/subjects", "http://127.0.0.1:4321")).toBe(false);
  expect(lib.isExternal("javascript:alert(1)", "http://127.0.0.1:4321")).toBe(false);
});

test("stopServer asks the server to shut down and waits until it is really gone", async () => {
  const seen: string[] = [];
  let alive = 3;
  const f = async (url: string) => {
    seen.push(url.replace("http://127.0.0.1:4321", ""));
    if (url.endsWith("/api/shutdown")) return { ok: true };
    if (alive-- > 0) return { ok: true };
    throw new Error("ECONNREFUSED");
  };
  expect(await lib.stopServer("http://127.0.0.1:4321", f, { everyMs: 1 })).toBe(true);
  expect(seen).toEqual(["/api/shutdown", "/api/health", "/api/health", "/api/health", "/api/health"]);
  // Server đã tắt sẵn (lệnh tắt lỗi) thì không chờ.
  expect(await lib.stopServer("http://127.0.0.1:4321", async () => { throw new Error("down"); }, { everyMs: 1 })).toBe(false);
});

test("VoiceRelay: wait resolves when text arrives, cancel gives null, unknown or expired tickets are gone", async () => {
  vi.useFakeTimers();
  const r = new VoiceRelay(60_000);
  const id = r.create();
  const waiting = r.wait(id, 10_000);
  expect(r.put(id, "câu trả lời B")).toBe(true);
  expect(await waiting).toEqual({ status: "done", text: "câu trả lời B" });
  const id2 = r.create();
  r.put(id2, null);
  expect(await r.wait(id2, 10_000)).toEqual({ status: "cancelled", text: null });
  const id3 = r.create();
  const pending = r.wait(id3, 5_000);
  await vi.advanceTimersByTimeAsync(5_001);
  expect(await pending).toEqual({ status: "pending", text: null });
  expect(r.put("nope", "x")).toBe(false);
  await vi.advanceTimersByTimeAsync(61_000);
  expect(await r.wait(id3, 10)).toEqual({ status: "missing", text: null });
  vi.useRealTimers();
});

test("VoiceRelay.peek shows the state without taking the ticket, so the app can still read the text", async () => {
  const r = new VoiceRelay(60_000);
  const id = r.create();
  expect(r.peek(id)).toBe("pending");
  r.put(id, "đáp án C");
  expect(r.peek(id)).toBe("done");
  expect(r.peek(id)).toBe("done");
  expect(await r.wait(id, 10)).toEqual({ status: "done", text: "đáp án C" });
  expect(r.peek(id)).toBe("missing");
  const id2 = r.create();
  r.put(id2, null);
  expect(r.peek(id2)).toBe("cancelled");
});

test("installer: Electron app package and shortcut straight to LearnHarness.exe", () => {
  expect(JSON.parse(appPackageJson())).toMatchObject({ name: "learnharness", productName: "LearnHarness", main: "main.cjs" });
  const s = shortcutScript({ target: "C:\\U\\LearnHarness\\app\\LearnHarness.exe", icon: "C:\\U\\LearnHarness\\app\\LearnHarness.exe", lnkPath: "C:\\D\\LearnHarness.lnk" });
  expect(s).toContain(".TargetPath = 'C:\\U\\LearnHarness\\app\\LearnHarness.exe'");
  expect(s).not.toContain("wscript");
});

test("isAppUrl: only the app's own origin may load inside the window; userinfo tricks and data: are refused", () => {
  const base = "http://127.0.0.1:4321";
  expect(lib.isAppUrl("http://127.0.0.1:4321/#/graph", base)).toBe(true);
  expect(lib.isAppUrl("http://127.0.0.1:4321@evil.example/", base)).toBe(false);
  expect(lib.isAppUrl("http://127.0.0.1:43210/", base)).toBe(false);
  expect(lib.isAppUrl("data:text/html,<script>1</script>", base)).toBe(false);
  expect(lib.isAppUrl("not a url", base)).toBe(false);
  expect(lib.isExternal("http://127.0.0.1:4321@evil.example/", base)).toBe(true);
});

test("isExternal lets obsidian://open links through to Obsidian, but no other custom protocol", () => {
  const base = "http://127.0.0.1:4321";
  expect(lib.isExternal("obsidian://open?vault=Hoc&file=LearnHarness%2FKi%E1%BA%BFn%20th%E1%BB%A9c%2FX", base)).toBe(true);
  expect(lib.isExternal("obsidian://delete?file=X", base)).toBe(false);
  expect(lib.isExternal("file:///C:/Windows/System32/calc.exe", base)).toBe(false);
  expect(lib.isExternal("ms-settings:privacy", base)).toBe(false);
});

test("lockRendererNetwork: the window reaches only the app's server, resolves no names, and WebRTC may not send UDP around the proxy", () => {
  const switches: [string, string][] = [];
  let onCreated: ((e: unknown, wc: { setWebRTCIPHandlingPolicy(p: string): void }) => void) | null = null;
  lib.lockRendererNetwork({
    commandLine: { appendSwitch: (k: string, v: string) => switches.push([k, v]) },
    on: (ev: string, fn: typeof onCreated) => { if (ev === "web-contents-created") onCreated = fn; },
  }, 4321);
  expect(Object.fromEntries(switches)).toEqual({
    "proxy-server": "http://127.0.0.1:9",
    "proxy-bypass-list": "<-loopback>;127.0.0.1:4321",
    "host-resolver-rules": "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  });
  const policies: string[] = [];
  onCreated!({}, { setWebRTCIPHandlingPolicy: (p) => policies.push(p) });
  expect(policies).toEqual(["disable_non_proxied_udp"]);
});

test("one voice listen at a time; cancelling while its ticket is still being created cancels that ticket and never opens Chrome", async () => {
  const cancelled: string[] = [];
  const waited: string[] = [];
  let created!: (id: string) => void;
  const v = lib.voiceSessions({ create: () => new Promise<string>((r) => { created = r; }), cancel: async (id) => { cancelled.push(id); } });
  const first = v.listen(async (id) => { waited.push(id); return "chữ"; });
  // Trong lúc vé đầu còn đang được tạo trên server: bấm micro ở ô khác thì bị từ chối; bấm lại micro (hay rời trang) thì hủy.
  await expect(v.listen(async () => "khác")).rejects.toThrow("Đang nghe ở một cửa sổ khác.");
  await v.cancel();
  created("v1");
  expect(await first).toBeNull();
  expect(cancelled).toEqual(["v1"]);
  expect(waited).toEqual([]);

  // Phiên sau chạy bình thường; hủy lúc đang nghe thì hủy đúng vé của phiên đó.
  let heard!: (text: string | null) => void;
  const second = v.listen((id) => new Promise<string | null>((r) => { waited.push(id); heard = r; }));
  created("v2");
  await vi.waitFor(() => expect(waited).toEqual(["v2"]));
  await v.cancel();
  expect(cancelled).toEqual(["v1", "v2"]);
  heard(null);
  expect(await second).toBeNull();
  const third = v.listen(async () => "xin chào");
  created("v3");
  expect(await third).toBe("xin chào");
});

test("ensureServer waits for a server that is still starting (503) instead of starting another one and giving up", async () => {
  const answers: ("up" | "starting" | "down")[] = ["starting", "starting", "starting", "up"];
  const start = vi.fn(() => ({ exited: () => true }));
  const ok = await lib.ensureServer({ probe: async () => answers.shift() ?? "up", start, sleep: async () => {} });
  expect(ok).toBe(true);
  expect(start).not.toHaveBeenCalled();
  // Không có server: bật một, chờ tới khi nó trả lời; nó thoát sớm thì báo lỗi ngay.
  const down = vi.fn(() => ({ exited: () => false }));
  const seq: ("up" | "starting" | "down")[] = ["down", "down", "starting", "up"];
  expect(await lib.ensureServer({ probe: async () => seq.shift() ?? "up", start: down, sleep: async () => {} })).toBe(true);
  expect(down).toHaveBeenCalledTimes(1);
  expect(await lib.ensureServer({ probe: async () => "down", start: () => ({ exited: () => true }), sleep: async () => {} })).toBe(false);
});

test("R40-21: the desktop app only uses a LearnHarness server that serves the app, and never starts a second one over another server", async () => {
  expect(lib.healthState(200, { ok: true, app: "learnharness", ui: true, desktop: true })).toBe("up");
  // Server dev (không phục vụ giao diện): trang / trả 404.
  expect(lib.healthState(200, { ok: true, app: "learnharness", ui: false })).toBe("foreign");
  expect(lib.healthState(200, { hello: "khác" })).toBe("foreign");
  expect(lib.healthState(200, null)).toBe("foreign");
  // Server LearnHarness bản cũ.
  expect(lib.healthState(200, { ok: true })).toBe("up");
  expect(lib.healthState(503, null)).toBe("starting");
  expect(lib.healthState(500, null)).toBe("down");
  const start = vi.fn(() => ({ exited: () => false }));
  expect(await lib.ensureServer({ probe: async () => "foreign", start, sleep: async () => {} })).toBe(false);
  expect(start).not.toHaveBeenCalled();
});

test("R40b-21: the desktop app stops on close only a server its launcher started; an older server it found running is used but left alone", () => {
  expect(lib.ownsFrom({ ok: true, app: "learnharness", ui: true, desktop: true })).toBe(true);
  expect(lib.ownsFrom({ ok: true, app: "learnharness", ui: true, desktop: false })).toBe(false);
  expect(lib.ownsFrom({ ok: true })).toBe(false);
  expect(lib.ownsFrom(null)).toBe(false);
});
