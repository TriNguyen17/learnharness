import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, readdir, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { DataDirLocked, lockDataDir, processStart } from "../server/store/lock";

const fresh = () => mkdtemp(join(tmpdir(), "lh-lock-"));
const LOCK = ".server.lock";
const ownerPid = (dir: string) => readFile(join(dir, LOCK, "owner"), "utf8").then((x) => x.trim().split(/\s+/)[0]);
const ago = async (path: string, ms: number) => { const t = new Date(Date.now() - ms); await utimes(path, t, t); };
/** Tiến trình giả: pid → dấu khởi động (không có trong bảng: không còn tiến trình đó). */
const procs = (table: Record<number, string>) => ({ identify: (pid: number) => table[pid] ?? null, isAlive: (pid: number) => pid in table });

test("processStart reads this process's start mark from /proc, and null for a pid that does not exist", () => {
  expect(processStart(process.pid)).toMatch(/^\d+$/);
  expect(processStart(2 ** 22 + 12345)).toBeNull();
});

test("the first server takes the lock (a folder with its pid and start mark); releasing removes it", async () => {
  const dir = await fresh();
  const release = await lockDataDir(dir);
  expect((await stat(join(dir, LOCK))).isDirectory()).toBe(true);
  expect((await readFile(join(dir, LOCK, "owner"), "utf8")).trim()).toBe(`${process.pid} ${processStart(process.pid)}`);
  release();
  await expect(stat(join(dir, LOCK))).rejects.toMatchObject({ code: "ENOENT" });
});

test("two servers starting at the same moment: exactly one gets the lock", async () => {
  const dir = await fresh();
  const p = procs({ 111: "s111", 222: "s222" });
  const r = await Promise.allSettled([
    lockDataDir(dir, { pid: 111, ...p, waitMs: 200 }),
    lockDataDir(dir, { pid: 222, ...p, waitMs: 200 }),
  ]);
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(DataDirLocked);
});

test("a lock just created whose owner is not written yet is not taken as broken", async () => {
  const dir = await fresh();
  await mkdir(join(dir, LOCK));
  await expect(lockDataDir(dir, { waitMs: 100 })).rejects.toBeInstanceOf(DataDirLocked);
  expect(await readdir(join(dir, LOCK))).toEqual([]);
});

test("a live server keeps its lock even when its heartbeat has stopped (process paused, laptop asleep)", async () => {
  const dir = await fresh();
  const p = procs({ 4242: "s4242" });
  await lockDataDir(dir, { pid: 4242, ...p, heartbeatMs: 60_000 });
  await ago(join(dir, LOCK), 60_000);
  const err = await lockDataDir(dir, { waitMs: 100, ...p }).catch((e) => e);
  expect(err).toBeInstanceOf(DataDirLocked);
  expect(err.message).toContain("4242");
  expect(await ownerPid(dir)).toBe("4242");
});

test("a lock whose server died is taken over at once; so is one whose pid now belongs to another process", async () => {
  const dir = await fresh();
  await lockDataDir(dir, { pid: 999_999, ...procs({ 999_999: "s1" }), heartbeatMs: 60_000 });
  const release = await lockDataDir(dir, { waitMs: 100, ...procs({}) });
  expect(await ownerPid(dir)).toBe(String(process.pid));
  release();

  // PID 5151 vẫn "sống" nhưng là một tiến trình khác (dấu khởi động khác): khóa cũ đã chết.
  await lockDataDir(dir, { pid: 5151, ...procs({ 5151: "s-old" }), heartbeatMs: 60_000 });
  const again = await lockDataDir(dir, { waitMs: 100, ...procs({ 5151: "s-new" }) });
  expect(await ownerPid(dir)).toBe(String(process.pid));
  again();
});

test("two servers reclaiming the same dead lock at once: exactly one gets it", async () => {
  const dir = await fresh();
  await lockDataDir(dir, { pid: 777, ...procs({ 777: "s777" }), heartbeatMs: 60_000 });
  const p = procs({ 111: "s111", 222: "s222" });
  const r = await Promise.allSettled([
    lockDataDir(dir, { pid: 111, ...p, waitMs: 300 }),
    lockDataDir(dir, { pid: 222, ...p, waitMs: 300 }),
  ]);
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(["111", "222"]).toContain(await ownerPid(dir));
});

test("an old pid-file lock (previous version): kept while a LearnHarness server owns that pid, taken over otherwise, never on a read error", async () => {
  const dir = await fresh();
  await writeFile(join(dir, LOCK), "4343\n");
  await expect(lockDataDir(dir, { waitMs: 100, isAlive: () => true, isServerProcess: () => true })).rejects.toBeInstanceOf(DataDirLocked);
  await chmod(join(dir, LOCK), 0o000);
  try {
    await expect(lockDataDir(dir, { waitMs: 100, isAlive: () => false, isServerProcess: () => false })).rejects.toBeInstanceOf(DataDirLocked);
  } finally {
    await chmod(join(dir, LOCK), 0o644);
  }
  // PID còn sống nhưng là chương trình khác (đã dùng lại PID): khóa cũ đã chết.
  const release = await lockDataDir(dir, { waitMs: 100, isAlive: () => true, isServerProcess: () => false });
  expect(await ownerPid(dir)).toBe(String(process.pid));
  release();
});

test("a lock that cannot be removed fails within the wait instead of looping forever", async () => {
  const dir = await fresh();
  await lockDataDir(dir, { pid: 7070, ...procs({ 7070: "s" }), heartbeatMs: 60_000 });
  await chmod(dir, 0o555);
  try {
    const t0 = Date.now();
    const err = await lockDataDir(dir, { waitMs: 200, ...procs({}) }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(Date.now() - t0).toBeLessThan(5_000);
  } finally {
    await chmod(dir, 0o755);
  }
});

test("releasing never removes a lock that now belongs to another server", async () => {
  const dir = await fresh();
  const release = await lockDataDir(dir);
  await writeFile(join(dir, LOCK, "owner"), "5151 s\n");
  release();
  expect(await ownerPid(dir)).toBe("5151");
});

test("a real second server on the same data folder exits before touching media-tmp", async () => {
  const dir = await fresh();
  const env = { ...process.env, LH_DATA_DIR: dir, LH_ENGINE: "fake", NODE_ENV: "production", LH_PORT: "0" };
  const tsx = join(process.cwd(), "node_modules", ".bin", "tsx");
  const first = spawn(tsx, ["server/main.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
  const firstExit = new Promise<number | null>((ok) => first.on("exit", ok));
  try {
    await Promise.race([
      new Promise<void>((ok) => first.stdout.on("data", (b: Buffer) => { if (b.toString().includes("LearnHarness chạy")) ok(); })),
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
  } finally {
    if (first.exitCode === null) first.kill("SIGTERM");
    await firstExit;
  }
  await expect(stat(join(dir, LOCK))).rejects.toMatchObject({ code: "ENOENT" });
}, 90_000);
