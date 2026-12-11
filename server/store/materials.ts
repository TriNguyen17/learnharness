import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { MaterialMeta } from "../../shared/schemas";
import { writeTextAtomic } from "./files";

const SAFE = /^[A-Za-z0-9_-]+$/;
const file = (dir: string, sessionId: string, materialId: string) => {
  if (!SAFE.test(sessionId) || !SAFE.test(materialId)) throw new Error("Id tài liệu không hợp lệ");
  return join(dir, "materials", sessionId, `${materialId}.txt`);
};

export async function saveMaterialText(dir: string, sessionId: string, materialId: string, text: string): Promise<void> {
  await writeTextAtomic(file(dir, sessionId, materialId), text);
}

/** Đọc chữ của các tài liệu theo đúng thứ tự metas; file thiếu → "". */
export async function loadMaterialTexts(dir: string, sessionId: string, metas: MaterialMeta[]): Promise<{ meta: MaterialMeta; text: string }[]> {
  return Promise.all(metas.map(async (meta) => ({ meta, text: await readFile(file(dir, sessionId, meta.id), "utf8").catch(() => "") })));
}

export async function deleteMaterialText(dir: string, ownerId: string, materialId: string): Promise<void> {
  await rm(file(dir, ownerId, materialId), { force: true });
}

/** Xóa cả thư mục chữ của một chủ (buổi học hoặc môn). */
export async function deleteAllMaterials(dir: string, ownerId: string): Promise<void> {
  if (!SAFE.test(ownerId)) throw new Error("Id tài liệu không hợp lệ");
  await rm(join(dir, "materials", ownerId), { recursive: true, force: true });
}
