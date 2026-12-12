import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, readdir, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { DataDirLocked, lockDataDir } from "../server/store/lock";

const fresh = () => mkdtemp(join(tmpdir(), "lh-lock-"));
const LOCK = ".server.lock";
const owner = (dir: string) => readFile(join(dir, LOCK, "owner"), "utf8").then((x) => x.trim());
const ago = async (path: string, ms: number) => { const t = new Date(Date.now() - ms); await utimes(path, t, t); };

test("the first server takes the lock (a folder holding its pid); releasing removes it", async () => {
  const dir = await fresh();
  const release = await lockDataDir(dir);
  expect((await stat(join(dir, LOCK))).isDirectory()).toBe(true);
  expect(await owner(dir)).toBe(String(process.pid));
  release();
  await expect(stat(join(dir, LOCK))).rejects.toMatchObject({ code: "ENOENT" });
});

test("two servers starting at the same moment: exactly one gets the lock", async () => {
  const dir = await fresh();
  const alive = (pid: number) => pid === 111 || pid === 222;
  const r = await Promise.allSettled([
    lockDataDir(dir, { pid: 111, isAlive: alive, waitMs: 200 }),
    lockDataDir(dir, { pid: 222, isAlive: alive, waitMs: 200 }),
  ]);
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(DataDirLocked);
});

test("a lock just created whose pid is not written yet is not taken as broken", async () => {
  const dir = await fresh();
  await mkdir(join(dir, LOCK));
  await expect(lockDataDir(dir, { waitMs: 100 })).rejects.toBeInstanceOf(DataDirLocked);
  expect((await readdir(join(dir, LOCK)))).toEqual([]);
});

test("a live server is respected, and the message names its pid", async () => {
  const dir = await fresh();
  await lockDataDir(dir, { pid: 4242, isAlive: () => true, heartbeatMs: 60_000 });
  const err = await lockDataDir(dir, { waitMs: 100, isAlive: (p) => p === 4242 }).catch((e) => e);
  expect(err).toBeInstanceOf(DataDirLocked);
  expect(err.message).toContain("4242");
  expect(await owner(dir)).toBe("4242");
});

test("a lock whose server died is taken over at once; one whose pid lives on in another process is taken once it stops beating", async () => {
  const dir = await fresh();
  await lockDataDir(dir, { pid: 999_999, isAlive: () => true, heartbeatMs: 60_000 });
  const release = await lockDataDir(dir, { waitMs: 100, isAlive: (p) => p !== 999_999 });
  expect(await owner(dir)).toBe(String(process.pid));
  release();

  // PID của server cũ bị tiến trình khác dùng lại: vẫn "sống", nhưng khóa không còn ai chạm (nhịp tim dừng).
  await lockDataDir(dir, { pid: 5151, isAlive: () => true, heartbeatMs: 60_000 });
  await ago(join(dir, LOCK), 60_000);
  const again = await lockDataDir(dir, { waitMs: 100, isAlive: () => true, staleMs: 15_000 });
  expect(await owner(dir)).toBe(String(process.pid));
  again();
});

test("an old pid-file lock (previous version) is honoured while its server lives and taken over once it is gone", async () => {
  const dir = await fresh();
  await writeFile(join(dir, LOCK), "4343\n");
  await expect(lockDataDir(dir, { waitMs: 100, isAlive: (p) => p === 4343 })).rejects.toBeInstanceOf(DataDirLocked);
  const release = await lockDataDir(dir, { waitMs: 100, isAlive: () => false });
  expect(await owner(dir)).toBe(String(process.pid));
  release();
});

test("a lock that cannot be removed fails within the wait instead of looping forever", async () => {
  const dir = await fresh();
  await lockDataDir(dir, { pid: 7070, isAlive: () => true, heartbeatMs: 60_000 });
  await chmod(dir, 0o555);
  try {
    const t0 = Date.now();
    const err = await lockDataDir(dir, { waitMs: 200, isAlive: () => false }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(Date.now() - t0).toBeLessThan(5_000);
  } finally {
    await chmod(dir, 0o755);
  }
});

test("releasing never removes a lock that now belongs to another server", async () => {
  const dir = await fresh();
  const release = await lockDataDir(dir);
  await writeFile(join(dir, LOCK, "owner"), "5151\n");
  release();
  expect(await owner(dir)).toBe("5151");
});

test("a real second server on the same data folder exits before touching media-tmp", async () => {
  const dir = await fresh();
  const env = { ...process.env, LH_DATA_DIR: dir, LH_ENGINE: "fake", NODE_ENV: "production", LH_PORT: "0" };
  const tsx = join(process.cwd(), "node_modules", ".bin", "tsx");
  const first = spawn(tsx, ["server/main.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
  try {
    await new Promise<void>((ok, fail) => {
      const t = setTimeout(() => fail(new Error("server đầu không khởi động")), 40_000);
      first.stdout.on("data", (b: Buffer) => { if (b.toString().includes("LearnHarness chạy")) { clearTimeout(t); ok(); } });
      first.on("exit", (c) => fail(new Error(`server đầu thoát (${c})`)));
    });
    await writeFile(join(dir, "media-tmp", "dang-chep.wav"), "x");
    const second = spawn(tsx, ["server/main.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    second.stderr.on("data", (b: Buffer) => { err += b.toString(); });
    const code = await new Promise<number | null>((ok) => second.on("exit", ok));
    expect(code).toBe(1);
    expect(err).toContain("đang được một LearnHarness khác dùng");
    expect(await readdir(join(dir, "media-tmp"))).toEqual(["dang-chep.wav"]);
  } finally {
    first.kill("SIGTERM");
    await new Promise((ok) => first.on("exit", ok));
  }
  await expect(stat(join(dir, LOCK))).rejects.toMatchObject({ code: "ENOENT" });
}, 90_000);
