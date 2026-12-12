import { spawn } from "node:child_process";
import { mkdtemp, readdir, symlink, writeFile } from "node:fs/promises";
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
  // Server đầu đã tắt: khóa được nhả, server khác lấy được ngay.
  (await lockDataDir(dir))();
}, 90_000);
