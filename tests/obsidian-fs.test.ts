import { readFileSync, utimesSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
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
  // Lỗi giả do test cài vào globalThis.__lhFsFault: gọi trước mỗi thao tác, ném lỗi thì thao tác đó thất bại.
  const wrap = <F extends (...a: never[]) => unknown>(name: string, f: F, n = 1) =>
    ((...a: unknown[]) => {
      // Như fs.promises thật: lỗi trả về dưới dạng promise bị từ chối, không ném đồng bộ.
      try {
        (globalThis as { __lhFsFault?: (fn: string, args: unknown[]) => void }).__lhFsFault?.(name, a);
      } catch (e) {
        return Promise.reject(e);
      }
      return f(...(a.map((x, i) => (i < n ? fold(x) : x)) as Parameters<F>));
    }) as unknown as F;
  const mocked = {
    ...fs,
    mkdir: wrap("mkdir", fs.mkdir), readFile: wrap("readFile", fs.readFile), readdir: wrap("readdir", fs.readdir), stat: wrap("stat", fs.stat),
    unlink: wrap("unlink", fs.unlink), writeFile: wrap("writeFile", fs.writeFile), rename: wrap("rename", fs.rename, 2), rm: wrap("rm", fs.rm),
    utimes: wrap("utimes", fs.utimes), copyFile: wrap("copyFile", fs.copyFile, 2), link: wrap("link", fs.link, 2),
  };
  return { ...mocked, default: mocked };
});

test("renaming a session so only letter case changes keeps its note and the learner's notes on a case-insensitive vault", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-case-"));
  const vault = join(await mkdtemp(join(tmpdir(), "lh-case-")), "vault-ci");
  // Thư mục vault có sẵn, như khi người học lưu đường dẫn trong Cài đặt (đồng bộ nền không tự tạo vault).
  await mkdir(vault);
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

const errno = (code: string) => Object.assign(new Error(`${code}: giả lập`), { code });
const fault = (f?: (fn: string, args: unknown[]) => void) => { (globalThis as { __lhFsFault?: unknown }).__lhFsFault = f; };

async function renameSetup() {
  const dir = await mkdtemp(join(tmpdir(), "lh-case-"));
  const vault = await mkdtemp(join(tmpdir(), "lh-vault-cs-"));
  const sync = new ObsidianSync({
    dir, graph: new GraphStore(dir), cards: new CardStore(dir), vaultPath: async () => vault,
    sessions: async () => new Map(), now: () => "2026-12-12T00:00:00.000Z",
  });
  const s = makeSession({ kind: "learn", title: "toán cao cấp" });
  await sync.exportSession(s);
  const sdir = join(vault, "LearnHarness", "Buổi học");
  const [file] = (await readdir(sdir)).filter((f) => f.endsWith(".md"));
  await writeFile(join(sdir, file), (await readFile(join(sdir, file), "utf8")).replace("## Ghi chú của tôi", "## Ghi chú của tôi\nGhi chú riêng của tôi."));
  return { sync, s, sdir, file, newFile: file.replace("toán", "Toán") };
}

test("a file already at the new name is never replaced, even when checking it fails: the note keeps its old name and notes", async () => {
  const t = await renameSetup();
  await writeFile(join(t.sdir, t.newFile), "File tôi tự tạo trong Obsidian.\n");
  fault((fn, args) => { if (fn === "stat" && String(args[0]).endsWith(t.newFile)) throw errno("EIO"); });
  try {
    await t.sync.exportSession({ ...t.s, title: "Toán cao cấp" });
  } catch {
    // Báo lỗi cũng được; điều cần giữ là không file nào mất nội dung.
  } finally {
    fault();
  }
  expect(await readFile(join(t.sdir, t.newFile), "utf8")).toBe("File tôi tự tạo trong Obsidian.\n");
  expect(await readFile(join(t.sdir, t.file), "utf8")).toContain("Ghi chú riêng của tôi.");
});

test("another app note already at the new name does not swallow this note's own notes", async () => {
  const t = await renameSetup();
  await writeFile(join(t.sdir, t.newFile), "---\nlh_managed: true\n---\n# Note khác\n\n## Ghi chú của tôi\nCủa note khác.\n");
  await t.sync.exportSession({ ...t.s, title: "Toán cao cấp" }).catch(() => {});
  expect(await readFile(join(t.sdir, t.newFile), "utf8")).toContain("Của note khác.");
  const left = (await readdir(t.sdir)).filter((f) => f.endsWith(".md"));
  const texts = await Promise.all(left.map((f) => readFile(join(t.sdir, f), "utf8")));
  expect(texts.some((x) => x.includes("Ghi chú riêng của tôi."))).toBe(true);
});

test("if the second rename step fails, the note goes back to its old name instead of vanishing from the vault", async () => {
  const t = await renameSetup();
  let n = 0;
  // Bước hai (dời từ tên tạm sang tên mới) lỗi, dù làm bằng rename hay sao chép.
  fault((fn, args) => { if ((fn === "rename" || fn === "copyFile") && String(args[1]).endsWith(t.newFile) && n++ === 0) throw errno("EBUSY"); });
  try {
    await t.sync.exportSession({ ...t.s, title: "Toán cao cấp" }).catch(() => {});
  } finally {
    fault();
  }
  const left = (await readdir(t.sdir)).filter((f) => f.endsWith(".md"));
  expect(left).toEqual([t.file]);
  expect(await readFile(join(t.sdir, t.file), "utf8")).toContain("Ghi chú riêng của tôi.");
});

test("a rename cut off between its two steps (app closed) is finished on the next export, notes intact", async () => {
  const t = await renameSetup();
  fault((fn, args) => { if (fn === "rename" && String(args[1]).endsWith(t.newFile)) throw errno("EBUSY"); });
  // Bước hai lỗi mà không kịp hoàn tác (giả lập tắt app): file nằm ở tên tạm.
  const { rename: realRename } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const tmp = (await readdir(t.sdir)).length;
  expect(tmp).toBe(1);
  fault();
  await realRename(join(t.sdir, t.file), join(t.sdir, `.${t.file}.doi-ten.tmp`));
  await t.sync.exportSession({ ...t.s, title: "Toán cao cấp" });
  const left = (await readdir(t.sdir)).filter((f) => f.endsWith(".md"));
  expect(left).toEqual([t.newFile]);
  expect(await readFile(join(t.sdir, t.newFile), "utf8")).toContain("Ghi chú riêng của tôi.");
});

test("a claim note that fails to read once (busy drive) is not rewritten in that round, so the learner's edit survives", async () => {
  const { GraphStore: GS } = await import("../server/store/graph");
  const { utimes } = await import("node:fs/promises");
  const dir = await mkdtemp(join(tmpdir(), "lh-busy-"));
  const vault = await mkdtemp(join(tmpdir(), "lh-vault-busy-"));
  const graph = new GS(dir);
  const A = { id: "aaaaaa111", text: "Đạo hàm là giới hạn của tỉ số", kind: "concept" as const, subjectId: null, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" };
  await graph.change(() => ({ graph: { version: 1, claims: [A], edges: [] }, out: null }));
  const sync = new ObsidianSync({ dir, graph, cards: new CardStore(dir), vaultPath: async () => vault, sessions: async () => new Map(), now: () => "2026-12-12T00:00:00.000Z" });
  await sync.exportClaims([A.id]);
  const kdir = join(vault, "LearnHarness", "Kiến thức");
  const [file] = await readdir(kdir);
  const path = join(kdir, file);
  await writeFile(path, (await readFile(path, "utf8")).replace(A.text, "Đạo hàm là giới hạn của tỉ số gia số"));
  const later = new Date(Date.now() + 60_000);
  await utimes(path, later, later);
  let n = 0;
  fault((fn, args) => { if (fn === "readFile" && String(args[0]) === path && n++ === 0) throw errno("EBUSY"); });
  try {
    await sync.exportClaims([A.id]);
  } finally {
    fault();
  }
  expect(await readFile(path, "utf8")).toContain("Đạo hàm là giới hạn của tỉ số gia số");
  await sync.pull();
  expect((await graph.load()).claims[0].text).toBe("Đạo hàm là giới hạn của tỉ số gia số");
});

async function claimSetup(vaultName: string) {
  const dir = await mkdtemp(join(tmpdir(), "lh-scan-"));
  const vault = join(await mkdtemp(join(tmpdir(), "lh-scan-")), vaultName);
  await mkdir(vault);
  const graph = new GraphStore(dir);
  const A = { id: "aaaaaa111", text: "Đạo hàm là giới hạn của tỉ số", kind: "concept" as const, subjectId: null, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" };
  await graph.change(() => ({ graph: { version: 1, claims: [A], edges: [] }, out: null }));
  const sync = new ObsidianSync({ dir, graph, cards: new CardStore(dir), vaultPath: async () => vault, sessions: async () => new Map(), now: () => "2026-12-12T00:00:00.000Z" });
  await sync.exportClaims([A.id]);
  const kdir = join(vault, "LearnHarness", "Kiến thức");
  const [file] = await readdir(kdir);
  return { sync, graph, A, kdir, file };
}
const bump = async (path: string) => { const { utimes } = await import("node:fs/promises"); const t = new Date(Date.now() + 60_000); await utimes(path, t, t); };

test("an edit saved between the scan and the write is not overwritten: it is pulled on the next sync", async () => {
  const t = await claimSetup("vault-race");
  const path = join(t.kdir, t.file);
  const edited = (await readFile(path, "utf8")).replace(t.A.text, "Đạo hàm là giới hạn của tỉ số gia số");
  let n = 0;
  // Lần quét thấy note không đổi; đúng lúc app sắp ghi lại note, người học lưu một chỉnh sửa trong Obsidian.
  fault((fn, args) => {
    if (fn === "readFile" && String(args[0]) === path && n++ === 0) { writeFileSync(path, edited); utimesSync(path, new Date(Date.now() + 60_000), new Date(Date.now() + 60_000)); }
  });
  try {
    await t.sync.exportClaims([t.A.id]);
  } finally {
    fault();
  }
  expect(await readFile(path, "utf8")).toContain("Đạo hàm là giới hạn của tỉ số gia số");
  await t.sync.pull();
  expect((await t.graph.load()).claims[0].text).toBe("Đạo hàm là giới hạn của tỉ số gia số");
});

test("a note the learner creates at the name of a new note just before it is written is not replaced", async () => {
  const t = await claimSetup("vault-new");
  const B = { ...t.A, id: "bbbbbb222", text: "Tích phân là diện tích có dấu" };
  await t.graph.change((g) => ({ graph: { ...g, claims: [...g.claims, B] }, out: null }));
  let target = "";
  fault((fn, args) => {
    // App vừa thấy tên còn trống (ENOENT); người học tạo file ở đúng tên đó trước khi app ghi xong.
    const f = String(args[0]);
    if (fn === "writeFile" && f.includes("(bbbbbb)") && f.endsWith(".tmp") && !target) { target = f.replace(/\.\d+\.[0-9a-f]+\.tmp$/, ""); writeFileSync(target, "File của tôi.\n"); }
  });
  try {
    await t.sync.exportClaims([B.id]).catch(() => {});
  } finally {
    fault();
  }
  expect(target).not.toBe("");
  expect(await readFile(target, "utf8")).toBe("File của tôi.\n");
});

test("a write put off because the folder could not be listed still updates the neighbours' links later", async () => {
  const t = await claimSetup("vault-defer");
  const B = { ...t.A, id: "bbbbbb222", text: "Tích phân là diện tích có dấu" };
  await t.graph.change((g) => ({ graph: { ...g, claims: [...g.claims, B], edges: [{ from: t.A.id, to: B.id }] }, out: null }));
  let n = 0;
  fault((fn, args) => { if (fn === "readdir" && String(args[0]) === t.kdir && n++ === 0) throw errno("EIO"); });
  try {
    await t.sync.exportClaims([B.id]);
  } finally {
    fault();
  }
  await t.sync.pull();
  // Note A phải có mục "Dẫn tới" trỏ tới B, như khi B được ghi ngay.
  expect(await readFile(join(t.kdir, t.file), "utf8")).toContain("Tích phân là diện tích có dấu");
});

test("on a case-sensitive vault, a note renamed only by letter case (same mtime) is followed, not written again under the old name", async () => {
  const t = await claimSetup("vault-cs");
  const { rename: mv } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const lower = t.file.replace("Đạo hàm", "đạo hàm");
  // Đổi tên giữ nguyên mtime.
  await mv(join(t.kdir, t.file), join(t.kdir, lower));
  await t.sync.exportClaims([t.A.id]);
  expect((await readdir(t.kdir)).filter((f) => f.endsWith(".md"))).toEqual([lower]);
});

test("if the notes folder cannot be listed once, nothing is written that round, and the edit is pulled on the next one", async () => {
  const t = await claimSetup("vault-scan");
  const path = join(t.kdir, t.file);
  await writeFile(path, (await readFile(path, "utf8")).replace(t.A.text, "Đạo hàm là giới hạn của tỉ số gia số"));
  await bump(path);
  let n = 0;
  fault((fn, args) => { if (fn === "readdir" && String(args[0]) === t.kdir && n++ === 0) throw errno("EIO"); });
  try {
    await t.sync.exportClaims([t.A.id]);
  } finally {
    fault();
  }
  expect(await readFile(path, "utf8")).toContain("Đạo hàm là giới hạn của tỉ số gia số");
  await t.sync.pull();
  expect((await t.graph.load()).claims[0].text).toBe("Đạo hàm là giới hạn của tỉ số gia số");
});

test("on a vault where letter case does not matter, a note renamed by case and edited is not overwritten when it fails to read once", async () => {
  const t = await claimSetup("vault-ci");
  const lower = t.file.replace("Đạo hàm", "đạo hàm");
  const { rename: mv } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  // Trên ổ giả lập, mọi tên đều được đưa về chữ thường: đổi tên chỉ khác hoa/thường là cùng một file.
  const path = join(t.kdir, lower);
  await writeFile(path, (await readFile(path, "utf8")).replace(t.A.text, "Đạo hàm là giới hạn của tỉ số gia số"));
  await bump(path);
  void mv;
  let n = 0;
  fault((fn, args) => { if (fn === "readFile" && String(args[0]).toLowerCase().endsWith(lower.toLowerCase()) && n++ === 0) throw errno("EBUSY"); });
  try {
    await t.sync.exportClaims([t.A.id]);
  } finally {
    fault();
  }
  expect(await readFile(path, "utf8")).toContain("Đạo hàm là giới hạn của tỉ số gia số");
});

test("finishing a cut-off rename never replaces a file the learner put back at the old name, even if checking it fails", async () => {
  const t = await renameSetup();
  const { rename: mv } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const tmp = join(t.sdir, `.${t.file}.doi-ten.tmp`);
  await mv(join(t.sdir, t.file), tmp);
  await writeFile(join(t.sdir, t.file), "File tôi khôi phục.\n");
  let n = 0;
  fault((fn, args) => { if (fn === "stat" && String(args[0]) === join(t.sdir, t.file) && n++ === 0) throw errno("EIO"); });
  try {
    await t.sync.exportSession({ ...t.s, title: "Toán cao cấp" }).catch(() => {});
  } finally {
    fault();
  }
  expect(await readFile(join(t.sdir, t.file), "utf8")).toBe("File tôi khôi phục.\n");
  expect(await readFile(tmp, "utf8")).toContain("Ghi chú riêng của tôi.");
});

test("both the old name and the temp copy of a cut-off rename are app notes: the rename stops and neither copy is lost", async () => {
  const t = await renameSetup();
  const { rename: mv } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const tmp = join(t.sdir, `.${t.file}.doi-ten.tmp`);
  // Bản tạm giữ ghi chú riêng; người học khôi phục một bản khác của cùng note (cũng là note của app) ở tên cũ.
  const original = await readFile(join(t.sdir, t.file), "utf8");
  await mv(join(t.sdir, t.file), tmp);
  await writeFile(join(t.sdir, t.file), original.replace("Ghi chú riêng của tôi.", "Bản tôi khôi phục."));
  await t.sync.exportSession({ ...t.s, title: "Toán cao cấp" }).catch(() => {});
  expect(await readFile(tmp, "utf8")).toContain("Ghi chú riêng của tôi.");
  const all = await Promise.all((await readdir(t.sdir)).map((f) => readFile(join(t.sdir, f), "utf8")));
  expect(all.some((x) => x.includes("Bản tôi khôi phục."))).toBe(true);
});

test("renaming a session never moves a note that now belongs to another item (lh_id checked before moving)", async () => {
  const t = await renameSetup();
  const other = "---\nlh_managed: true\nlh_id: buoi-khac\n---\n# Buổi khác\n\n## Ghi chú của tôi\nCủa buổi khác.\n";
  await writeFile(join(t.sdir, t.file), other);
  await t.sync.exportSession({ ...t.s, title: "Toán cao cấp" }).catch(() => {});
  expect(await readFile(join(t.sdir, t.file), "utf8")).toBe(other);
});

test("a move whose copy succeeded but whose temp file could not be removed leaves one note, not two", async () => {
  const t = await renameSetup();
  fault((fn, args) => { if (fn === "unlink" && String(args[0]).endsWith(".doi-ten.tmp")) throw errno("EBUSY"); });
  try {
    await t.sync.exportSession({ ...t.s, title: "Toán cao cấp" }).catch(() => {});
  } finally {
    fault();
  }
  const notes = (await readdir(t.sdir)).filter((f) => f.endsWith(".md"));
  expect(notes).toEqual([t.newFile]);
  expect(await readFile(join(t.sdir, t.newFile), "utf8")).toContain("Ghi chú riêng của tôi.");
});

test("an app note without lh_id at the target name is not overwritten", async () => {
  const t = await renameSetup();
  const bare = "---\nlh_managed: true\n---\n# Note không có id\n";
  await writeFile(join(t.sdir, t.file), bare);
  await t.sync.exportSession(t.s).catch(() => {});
  expect(await readFile(join(t.sdir, t.file), "utf8")).toBe(bare);
});

test("an edit saved to the note while it is being moved to its new name is not lost", async () => {
  const t = await renameSetup();
  const from = join(t.sdir, t.file);
  fault((fn, args) => {
    // Bước một của lần dời: đúng lúc app sắp bỏ (hay đổi tên) bản ở tên cũ, Obsidian lưu thêm một đoạn ghi chú vào chính file đó.
    if ((fn === "unlink" || fn === "rename") && String(args[0]) === from) writeFileSync(from, readFileSync(from, "utf8").replace("Ghi chú riêng của tôi.", "Ghi chú riêng của tôi.\nĐoạn vừa lưu."));
  });
  try {
    await t.sync.exportSession({ ...t.s, title: "Toán cao cấp" });
  } finally {
    fault();
  }
  const all = await Promise.all((await readdir(t.sdir)).filter((f) => f.endsWith(".md")).map((f) => readFile(join(t.sdir, f), "utf8")));
  expect(all.join("\n")).toContain("Đoạn vừa lưu.");
  expect((await readdir(t.sdir)).filter((f) => f.endsWith(".md"))).toEqual([t.newFile]);
});

test("a file that appears at the new name in the middle of a rename is not replaced", async () => {
  const t = await renameSetup();
  const target = join(t.sdir, t.newFile);
  fault((fn, args) => {
    // Đúng lúc note vừa được dời sang tên tạm, người học tạo một file ở tên mới.
    if (fn === "rename" && String(args[1]).endsWith(".doi-ten.tmp")) writeFileSync(target, "File mới của tôi.\n");
  });
  try {
    await t.sync.exportSession({ ...t.s, title: "Toán cao cấp" }).catch(() => {});
  } finally {
    fault();
  }
  expect(await readFile(target, "utf8")).toBe("File mới của tôi.\n");
  const texts = await Promise.all((await readdir(t.sdir)).map((f) => readFile(join(t.sdir, f), "utf8")));
  expect(texts.some((x) => x.includes("Ghi chú riêng của tôi."))).toBe(true);
});

test("an app note that belongs to another item (different lh_id) is never overwritten", async () => {
  const t = await renameSetup();
  const { unlink: rmFile } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  await rmFile(join(t.sdir, t.file));
  const other = "---\nlh_managed: true\nlh_id: buoi-khac\n---\n# Buổi khác\n\n## Ghi chú của tôi\nCủa buổi khác.\n";
  await writeFile(join(t.sdir, t.newFile), other);
  await t.sync.exportSession({ ...t.s, title: "Toán cao cấp" }).catch(() => {});
  expect(await readFile(join(t.sdir, t.newFile), "utf8")).toBe(other);
});

test("a claim note links its session by the note's real file name, also when the session note kept its old name", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-link-"));
  const vault = await mkdtemp(join(tmpdir(), "lh-vault-link-"));
  const graph = new GraphStore(dir);
  const s = makeSession({ kind: "learn", title: "toán cao cấp" });
  const A = { id: "aaaaaa111", text: "Đạo hàm là giới hạn", kind: "concept" as const, subjectId: null, sources: [{ sessionId: s.id, nodeId: "a", eventId: null, note: null }], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" };
  await graph.change(() => ({ graph: { version: 1, claims: [A], edges: [] }, out: null }));
  const meta = new Map([[s.id, { title: s.title, createdAt: s.createdAt }]]);
  const sync = new ObsidianSync({ dir, graph, cards: new CardStore(dir), vaultPath: async () => vault, sessions: async () => meta, now: () => "2026-12-12T00:00:00.000Z" });
  await sync.exportSession(s);
  const sdir = join(vault, "LearnHarness", "Buổi học");
  const [oldFile] = (await readdir(sdir)).filter((f) => f.endsWith(".md"));
  // Tên mới đã có file khác: note buổi học giữ tên cũ.
  await writeFile(join(sdir, oldFile.replace("toán", "Toán")), "File khác.\n");
  meta.set(s.id, { title: "Toán cao cấp", createdAt: s.createdAt });
  await sync.exportSession({ ...s, title: "Toán cao cấp" });
  await sync.exportClaims([A.id]);
  const kdir = join(vault, "LearnHarness", "Kiến thức");
  const [claimFile] = await readdir(kdir);
  expect(await readFile(join(kdir, claimFile), "utf8")).toContain(`[[${oldFile.replace(/\.md$/, "")}]]`);
});
