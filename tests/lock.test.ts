import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { DataDirLocked, lockDataDir } from "../server/store/lock";

const fresh = () => mkdtemp(join(tmpdir(), "lh-lock-"));

test("the first server takes the data folder lock with its pid; releasing removes the lock file", async () => {
  const dir = await fresh();
  const release = await lockDataDir(dir);
  expect((await readFile(join(dir, ".server.lock"), "utf8")).trim()).toBe(String(process.pid));
  release();
  await expect(readFile(join(dir, ".server.lock"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
});

test("a second server is refused while the first is alive, and the message names its pid", async () => {
  const dir = await fresh();
  await writeFile(join(dir, ".server.lock"), "4242\n");
  const err = await lockDataDir(dir, { waitMs: 50, isAlive: (pid) => pid === 4242 }).catch((e) => e);
  expect(err).toBeInstanceOf(DataDirLocked);
  expect(err.message).toContain("4242");
  // Khóa của server kia vẫn nguyên.
  expect((await readFile(join(dir, ".server.lock"), "utf8")).trim()).toBe("4242");
});

test("a lock left by a server that died is taken over; a lock that frees up while waiting is taken", async () => {
  const dir = await fresh();
  await writeFile(join(dir, ".server.lock"), "999999\n");
  const release = await lockDataDir(dir, { waitMs: 50, isAlive: () => false });
  expect((await readFile(join(dir, ".server.lock"), "utf8")).trim()).toBe(String(process.pid));
  release();

  // Bản cũ (tsx watch đang khởi động lại) tắt trong lúc chờ: bản mới lấy được khóa.
  await writeFile(join(dir, ".server.lock"), "4343\n");
  let alive = true;
  setTimeout(() => { alive = false; }, 30);
  const again = await lockDataDir(dir, { waitMs: 1000, isAlive: () => alive });
  expect((await readFile(join(dir, ".server.lock"), "utf8")).trim()).toBe(String(process.pid));
  again();
});

test("releasing never removes a lock that now belongs to another server", async () => {
  const dir = await fresh();
  const release = await lockDataDir(dir);
  await writeFile(join(dir, ".server.lock"), "5151\n");
  release();
  expect((await readFile(join(dir, ".server.lock"), "utf8")).trim()).toBe("5151");
});
