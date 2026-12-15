import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { DataDirLocked, lockDataDir } from "../server/store/lock";

const fresh = () => mkdtemp(join(tmpdir(), "lh-lock-"));

test("one server per data folder: a second is refused and told the holder's pid; after release another may take it", async () => {
  const dir = await fresh();
  const release = await lockDataDir(dir);
  const err = await lockDataDir(dir).catch((e) => e);
  expect(err).toBeInstanceOf(DataDirLocked);
  expect(err.pid).toBe(process.pid);
  expect(err.message).toContain(`pid ${process.pid}`);
  release();
  (await lockDataDir(dir))();
});

test("the same folder reached by another path (trailing slash, symlink) is the same lock", async () => {
  const dir = await fresh();
  const link = join(await fresh(), "lien-ket");
  await symlink(dir, link);
  const release = await lockDataDir(dir);
  await expect(lockDataDir(`${dir}/`)).rejects.toBeInstanceOf(DataDirLocked);
  await expect(lockDataDir(link)).rejects.toBeInstanceOf(DataDirLocked);
  release();
});

test("a data folder that does not exist yet (first run, new LH_DATA_DIR) is created, then locked", async () => {
  const dir = join(await fresh(), "moi", "chua-co");
  const release = await lockDataDir(dir);
  await expect(lockDataDir(dir)).rejects.toBeInstanceOf(DataDirLocked);
  release();
});

test("the lock follows the data store itself, not the path: two mounts of one folder share it, two folders with one path name do not", async () => {
  const dir = await fresh();
  const release = await lockDataDir(dir);
  // Một thư mục khác có cùng định danh kho (như cùng thư mục Windows gắn ở hai đường dẫn): cùng một khóa.
  const other = await fresh();
  await writeFile(join(other, ".lh-store-id"), await readFile(join(dir, ".lh-store-id"), "utf8"));
  await expect(lockDataDir(other)).rejects.toBeInstanceOf(DataDirLocked);
  release();
  // Hai kho khác nhau không chặn nhau.
  const a = await lockDataDir(await fresh());
  const b = await lockDataDir(await fresh());
  a();
  b();
});

test("a lock folder left by a server of the previous version that is still running is respected", async () => {
  const dir = await fresh();
  // Bản trước: thư mục .server.lock chứa "<pid> <dấu khởi động>"; chủ là một server còn sống.
  await mkdir(join(dir, ".server.lock"));
  // Chủ: một tiến trình còn sống (tiến trình cha của test), với đúng dấu khởi động của nó.
  const live = process.ppid;
  const stat = await readFile(`/proc/${live}/stat`, "utf8");
  await writeFile(join(dir, ".server.lock", "owner"), `${live} ${stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]}`);
  const err = await lockDataDir(dir, { isServer: (pid) => pid === live }).catch((e) => e);
  expect(err).toBeInstanceOf(DataDirLocked);
  expect(err.pid).toBe(live);
  // Chủ không còn là server (đã chết, PID dùng lại): bỏ qua, lấy khóa như thường.
  (await lockDataDir(dir, { isServer: () => false }))();
  // PID cũ trùng PID của chính server mới (máy vừa khởi động lại): không tự chặn mình.
  await writeFile(join(dir, ".server.lock", "owner"), `${process.pid} x`);
  (await lockDataDir(dir, { isServer: () => true }))();
});

test("a server of the version that named its lock after the folder path, still running, is respected", async () => {
  const dir = await fresh();
  const { createHash } = await import("node:crypto");
  const { realpath } = await import("node:fs/promises");
  const { createServer } = await import("node:net");
  const legacy = createServer((c) => c.end("4243\n"));
  const name = `\0learnharness-data-${createHash("sha256").update(await realpath(dir)).digest("hex").slice(0, 32)}`;
  await new Promise<void>((ok) => legacy.listen({ path: name }, ok));
  try {
    const err = await lockDataDir(dir).catch((e) => e);
    expect(err).toBeInstanceOf(DataDirLocked);
    expect(err.pid).toBe(4243);
  } finally {
    legacy.close();
  }
  (await lockDataDir(dir))();
});

test("an old lock owner whose start mark no longer matches its pid (pid reused after a restart) is ignored", async () => {
  const dir = await fresh();
  await mkdir(join(dir, ".server.lock"));
  // PID của tiến trình test còn sống, nhưng dấu khởi động ghi trong owner là của một tiến trình khác đã chết.
  await writeFile(join(dir, ".server.lock", "owner"), `${process.ppid} 1`);
  (await lockDataDir(dir, { isServer: () => true }))();
});

test("two servers starting at the same moment: exactly one gets the lock", async () => {
  const dir = await fresh();
  const r = await Promise.allSettled([lockDataDir(dir), lockDataDir(dir), lockDataDir(dir)]);
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  for (const x of r) if (x.status === "fulfilled") x.value();
});

test("a server killed outright (kill -9, crash, WSL shut down) leaves no lock behind: the next one starts at once", async () => {
  const dir = await fresh();
  const scripts = await fresh();
  const script = join(scripts, "giu-khoa.mts");
  await writeFile(script, `import { lockDataDir } from ${JSON.stringify(join(process.cwd(), "server/store/lock.ts"))};\nawait lockDataDir(process.argv[2]);\nconsole.log("da-khoa");\nsetInterval(() => {}, 1000);\n`);
  // Chạy thẳng node (không qua vỏ tsx) để SIGKILL trúng đúng tiến trình giữ khóa.
  const child = spawn(process.execPath, ["--import", "tsx", script, dir], { cwd: process.cwd(), stdio: ["ignore", "pipe", "inherit"] });
  const exited = new Promise((ok) => child.on("exit", ok));
  await new Promise<void>((ok, fail) => {
    child.stdout.on("data", (b: Buffer) => { if (b.toString().includes("da-khoa")) ok(); });
    child.on("exit", (c) => fail(new Error(`tiến trình giữ khóa thoát (${c})`)));
  });
  await expect(lockDataDir(dir)).rejects.toBeInstanceOf(DataDirLocked);
  child.kill("SIGKILL");
  await exited;
  (await lockDataDir(dir))();
}, 30_000);

test("a real second server on the same data folder exits before touching media-tmp", async () => {
  const dir = await fresh();
  const env = { ...process.env, LH_DATA_DIR: dir, LH_ENGINE: "fake", NODE_ENV: "production", LH_PORT: "0" };
  const tsx = join(process.cwd(), "node_modules", ".bin", "tsx");
  const first = spawn(tsx, ["server/main.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
  const firstExit = new Promise<number | null>((ok) => first.on("exit", ok));
  let base = "";
  try {
    await Promise.race([
      new Promise<void>((ok) => first.stdout.on("data", (b: Buffer) => { const m = /LearnHarness chạy ở (\S+)/.exec(b.toString()); if (m) { base = m[1]; ok(); } })),
      firstExit.then((c) => { throw new Error(`server đầu thoát (${c})`); }),
      new Promise((_, fail) => setTimeout(() => fail(new Error("server đầu không khởi động")), 40_000)),
    ]);
    await writeFile(join(dir, "media-tmp", "dang-chep.wav"), "x");
    const second = spawn(tsx, ["server/main.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    second.stderr.on("data", (b: Buffer) => { err += b.toString(); });
    const code = await new Promise<number | null>((ok) => second.on("exit", ok));
    expect(code).toBe(1);
    expect(err).toContain("đang được một LearnHarness khác dùng");
    expect(await readdir(join(dir, "media-tmp"))).toEqual(["dang-chep.wav"]);
    // Server đầu vẫn phục vụ bình thường, kể cả lệnh tắt chỉ nhận từ chính máy này (cần địa chỉ người gọi).
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
    expect((await fetch(`${base}/api/shutdown`, { method: "POST" })).status).toBe(202);
    expect(await firstExit).toBe(0);
  } finally {
    if (first.exitCode === null) first.kill("SIGTERM");
    await firstExit;
  }
  // Server đầu đã tắt: khóa được nhả, server khác lấy được ngay.
  (await lockDataDir(dir))();
}, 90_000);

/** Chạy lockDataDir trong một tiến trình riêng (khởi động sau mọi tiến trình đã có); trả "da-khoa" hoặc "bi-chan <pid>". */
async function lockInChild(dir: string): Promise<string> {
  const scripts = await fresh();
  const script = join(scripts, "thu-khoa.mts");
  await writeFile(script, `import { lockDataDir } from ${JSON.stringify(join(process.cwd(), "server/store/lock.ts"))};\ntry { (await lockDataDir(process.argv[2]))(); console.log("da-khoa"); } catch (e) { console.log("bi-chan " + (e.pid ?? "")); }\n`);
  const child = spawn(process.execPath, ["--import", "tsx", script, dir], { cwd: process.cwd(), stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  child.stdout.on("data", (b: Buffer) => { out += b.toString(); });
  await new Promise((ok) => child.on("exit", ok));
  return out.trim();
}

/** Một "server master" giả (không khóa gì): tiến trình có server/main.ts trong dòng lệnh, chạy tới khi bị dừng. */
async function fakeOldServer(env: Record<string, string>, cwd = process.cwd(), nodeOpts: string[] = []) {
  const child = spawn(process.execPath, [...nodeOpts, "-e", "setInterval(() => {}, 1000)", "server/main.ts"], { cwd, env: { ...process.env, LH_DATA_DIR: "", ...env }, stdio: "ignore" });
  await new Promise((ok) => setTimeout(ok, 200));
  return { pid: child.pid!, stop: async () => { child.kill("SIGKILL"); await new Promise((ok) => child.on("exit", ok)); } };
}

test("an older LearnHarness without any lock (master) on the same data folder, on any port, is respected", async () => {
  const dir = await fresh();
  const old = await fakeOldServer({ LH_DATA_DIR: dir });
  try {
    expect(await lockInChild(dir)).toBe(`bi-chan ${old.pid}`);
    // Cùng thư mục qua một đường dẫn khác (symlink): vẫn là kho đó.
    const link = join(await fresh(), "lien-ket");
    await symlink(dir, link);
    expect(await lockInChild(link)).toBe(`bi-chan ${old.pid}`);
    // Server cũ dùng thư mục khác: không chặn.
    expect(await lockInChild(await fresh())).toBe("da-khoa");
  } finally {
    await old.stop();
  }
  expect(await lockInChild(dir)).toBe("da-khoa");
}, 60_000);

test("an older server's relative LH_DATA_DIR is read against its own working folder", async () => {
  const parent = await fresh();
  await mkdir(join(parent, "du-lieu"));
  const old = await fakeOldServer({ LH_DATA_DIR: "du-lieu" }, parent);
  try {
    expect(await lockInChild(join(parent, "du-lieu"))).toBe(`bi-chan ${old.pid}`);
  } finally {
    await old.stop();
  }
}, 60_000);

test("an old lock owner written without a start mark ('<pid> -') is still checked as a server", async () => {
  const dir = await fresh();
  await mkdir(join(dir, ".server.lock"));
  await writeFile(join(dir, ".server.lock", "owner"), `${process.ppid} -`);
  const err = await lockDataDir(dir, { isServer: (pid) => pid === process.ppid }).catch((e) => e);
  expect(err).toBeInstanceOf(DataDirLocked);
  expect(err.pid).toBe(process.ppid);
});

test.each([
  ["404", (r: import("node:http").ServerResponse) => { r.statusCode = 404; r.end(); }],
  ["an HTML page", (r: import("node:http").ServerResponse) => { r.setHeader("content-type", "text/html"); r.end("<!doctype html><p>khác</p>"); }],
  ["204 with no body", (r: import("node:http").ServerResponse) => { r.statusCode = 204; r.end(); }],
])("a real server whose port is taken by another program (answering %s) exits before touching media-tmp", async (_name, answer) => {
  const dir = await fresh();
  const { createServer } = await import("node:http");
  // Chương trình khác chiếm cổng.
  const other = createServer((_q, r) => answer(r));
  await new Promise<void>((ok) => other.listen(0, "127.0.0.1", ok));
  const port = (other.address() as { port: number }).port;
  try {
    await mkdir(join(dir, "media-tmp"), { recursive: true });
    await writeFile(join(dir, "media-tmp", "dang-chep.wav"), "x");
    const env = { ...process.env, LH_DATA_DIR: dir, LH_ENGINE: "fake", NODE_ENV: "production", LH_PORT: String(port) };
    const tsx = join(process.cwd(), "node_modules", ".bin", "tsx");
    const server = spawn(tsx, ["server/main.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    server.stderr.on("data", (b: Buffer) => { err += b.toString(); });
    const code = await new Promise<number | null>((ok) => server.on("exit", ok));
    expect(code).toBe(1);
    expect(err).toContain(`Cổng ${port} đang bị một chương trình khác dùng`);
    expect(await readdir(join(dir, "media-tmp"))).toEqual(["dang-chep.wav"]);
  } finally {
    other.close();
  }
}, 60_000);

/** Chạy một tiến trình sống tới khi bị dừng, với dòng lệnh cho trước (argv sau node) và LH_DATA_DIR = dir. */
async function longLived(cmd: string, args: string[], dir: string) {
  const child = spawn(cmd, args, { cwd: process.cwd(), env: { ...process.env, LH_DATA_DIR: dir }, stdio: "ignore" });
  await new Promise((ok) => setTimeout(ok, 300));
  return { pid: child.pid!, stop: async () => { child.kill("SIGKILL"); await new Promise((ok) => child.on("exit", ok)); } };
}

test("a launcher or watcher still waiting (tsx, tsx watch) or an editor with server/main.ts open is not taken for a server", async () => {
  const dir = await fresh();
  const bin = join(await fresh(), "node_modules", ".bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "tsx"), "setInterval(() => {}, 1000);\n");
  const watcher = await longLived(process.execPath, [join(bin, "tsx"), "watch", "server/main.ts"], dir);
  const editor = await longLived("sh", ["-c", "sleep 60", "server/main.ts"], dir);
  try {
    expect(await lockInChild(dir)).toBe("da-khoa");
  } finally {
    await watcher.stop();
    await editor.stop();
  }
}, 60_000);

test("two new servers racing from two processes: the younger one winning the lock is not blocked by the older one that lost", async () => {
  const dir = await fresh();
  // Server mới A (cũ hơn) thử khóa khi khóa đang bị giữ: thua, nhưng còn sống thêm một lúc (đang thoát).
  const root = await fresh();
  await mkdir(join(root, "server"));
  await writeFile(join(root, "package.json"), '{ "type": "module" }\n');
  const entry = join(root, "server", "main.ts");
  await writeFile(entry, `import { lockDataDir } from ${JSON.stringify(join(process.cwd(), "server/store/lock.ts"))};\ntry { await lockDataDir(process.argv[2]); console.log("thang"); } catch { console.log("thua"); }\nsetInterval(() => {}, 1000);\n`);
  const held = await lockDataDir(dir);
  const a = spawn(process.execPath, ["--import", "tsx", entry, dir], { cwd: process.cwd(), env: { ...process.env, LH_DATA_DIR: dir }, stdio: ["ignore", "pipe", "inherit"] });
  try {
    await new Promise<void>((ok, fail) => {
      a.stdout.on("data", (b: Buffer) => { if (b.toString().includes("thua")) ok(); });
      a.on("exit", (c) => fail(new Error(`A thoát (${c})`)));
    });
    held();
    // Server mới B (trẻ hơn) lấy được khóa: A đang thoát là server đời mới, không phải server cũ chưa có khóa.
    expect(await lockInChild(dir)).toBe("da-khoa");
  } finally {
    a.kill("SIGKILL");
    await new Promise((ok) => a.on("exit", ok));
  }
}, 60_000);

test("an older server started with node options that take their value as the next argument (--env-file .env) is still seen", async () => {
  for (const opts of [["--env-file", "/dev/null"], ["--env-file-if-exists", "/dev/null"], ["--disable-warning", "ExperimentalWarning"], ["--inspect-port", "0"]]) {
    const dir = await fresh();
    const old = await fakeOldServer({ LH_DATA_DIR: dir }, process.cwd(), opts);
    try {
      expect(await lockInChild(dir)).toBe(`bi-chan ${old.pid}`);
    } finally {
      await old.stop();
    }
  }
}, 60_000);
