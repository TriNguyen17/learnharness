import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { ObsidianSync } from "../server/obsidian-sync";
import { CardStore } from "../server/store/cards";
import { GraphStore } from "../server/store/graph";
import { makeSession } from "./helpers";

// Giả lập vault trên ổ không phân biệt hoa thường (ổ Windows qua /mnt/c, macOS): trong thư mục "vault-ci", "Toán.md" và
// "toán.md" là cùng một file. Chỉ phần đường dẫn sau "vault-ci/" bị đưa về chữ thường; ngoài vault giữ nguyên.
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  const MARK = "/vault-ci/";
  const fold = (p: unknown) => {
    if (typeof p !== "string") return p;
    const i = p.indexOf(MARK);
    return i < 0 ? p : p.slice(0, i + MARK.length) + p.slice(i + MARK.length).normalize("NFC").toLowerCase();
  };
  const wrap = <F extends (...a: never[]) => unknown>(f: F, n = 1) =>
    ((...a: unknown[]) => f(...(a.map((x, i) => (i < n ? fold(x) : x)) as Parameters<F>))) as unknown as F;
  const mocked = {
    ...fs,
    mkdir: wrap(fs.mkdir), readFile: wrap(fs.readFile), readdir: wrap(fs.readdir), stat: wrap(fs.stat),
    unlink: wrap(fs.unlink), writeFile: wrap(fs.writeFile), rename: wrap(fs.rename, 2), rm: wrap(fs.rm),
  };
  return { ...mocked, default: mocked };
});

test("renaming a session so only letter case changes keeps its note and the learner's notes on a case-insensitive vault", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-case-"));
  const vault = join(await mkdtemp(join(tmpdir(), "lh-case-")), "vault-ci");
  const sync = new ObsidianSync({
    dir, graph: new GraphStore(dir), cards: new CardStore(dir), vaultPath: async () => vault,
    sessions: async () => new Map(), now: () => "2026-12-12T00:00:00.000Z",
  });
  const s = makeSession({ kind: "learn", title: "toán cao cấp" });
  await sync.exportSession(s);
  const sdir = join(vault, "LearnHarness", "Buổi học");
  const [file] = (await readdir(sdir)).filter((f) => f.endsWith(".md"));
  const path = join(sdir, file);
  const text = await readFile(path, "utf8");
  await writeFile(path, text.replace("## Ghi chú của tôi", "## Ghi chú của tôi\nĐiều tôi tự viết, không được mất."));

  await sync.exportSession({ ...s, title: "Toán cao cấp" });

  const left = (await readdir(sdir)).filter((f) => f.endsWith(".md"));
  expect(left).toHaveLength(1);
  expect(await readFile(join(sdir, left[0]), "utf8")).toContain("Điều tôi tự viết, không được mất.");
});
