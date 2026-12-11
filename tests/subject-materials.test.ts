import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { MAX_SUBJECT_MATERIALS } from "../shared/filetypes";

// Chen một việc vào ngay trước khi ghi chữ tài liệu, để dựng đúng lúc môn bị xóa giữa chừng.
const hook = vi.hoisted(() => ({ beforeSave: null as null | (() => Promise<void>) }));
vi.mock("../server/store/materials", async (orig) => {
  const m = await orig<typeof import("../server/store/materials")>();
  return {
    ...m,
    saveMaterialText: async (...a: Parameters<typeof m.saveMaterialText>) => {
      const f = hook.beforeSave;
      hook.beforeSave = null;
      if (f) await f();
      return m.saveMaterialText(...a);
    },
  };
});
const { SubjectNotFound, SubjectStore } = await import("../server/store/subjects");

const doc = (name: string) => ({ name, kind: "text" as const, text: "x", truncated: false });

test("two uploads racing for the last place in a subject's library: one is refused and leaves no text file behind", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-submat-"));
  const store = new SubjectStore(dir);
  const sub = await store.create({ name: "Giải tích", field: "" });
  await Promise.all(Array.from({ length: MAX_SUBJECT_MATERIALS - 1 }, (_, i) => store.addMaterial(sub.id, doc(`f${i}.txt`))));
  const r = await Promise.allSettled([store.addMaterial(sub.id, doc("a.txt")), store.addMaterial(sub.id, doc("b.txt"))]);
  expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  const after = (await store.load()).subjects.find((s) => s.id === sub.id)!;
  expect(after.materials).toHaveLength(MAX_SUBJECT_MATERIALS);
  expect(await readdir(join(dir, "materials", `subject-${sub.id}`))).toHaveLength(MAX_SUBJECT_MATERIALS);
});

test("a subject deleted while a file's text is being saved leaves no folder behind", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-submat-"));
  const store = new SubjectStore(dir);
  const sub = await store.create({ name: "Giải tích", field: "" });
  hook.beforeSave = () => store.remove(sub.id);
  await expect(store.addMaterial(sub.id, doc("a.txt"))).rejects.toBeInstanceOf(SubjectNotFound);
  expect(await readdir(join(dir, "materials")).catch(() => [])).not.toContain(`subject-${sub.id}`);
});
