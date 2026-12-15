// Prompt hệ thống xem và sửa được trong app. Bản gốc nằm ở server/prompts/vi/*.md (đi theo code); bản người học sửa
// nằm ở <dataDir>/prompts/<tên>.md và được dùng thay bản gốc. Xóa bản sửa là về lại bản gốc.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeTextAtomic } from "./store/files";

export const MAX_PROMPT_CHARS = 100_000;
const BUILTIN = fileURLToPath(new URL("./prompts/vi/", import.meta.url));

/** Thư mục bản sửa đang dùng cho mọi lượt AI; main.ts đặt bằng thư mục dữ liệu. null: chỉ dùng bản gốc. */
let overrideDir: string | null = null;
const listeners = new Set<() => void>();
export function setPromptOverrideDir(dir: string | null): void {
  overrideDir = dir;
  for (const f of listeners) f();
}
/** Báo khi bản sửa đổi (để bỏ cache prompt). */
export function onPromptsChanged(f: () => void): void {
  listeners.add(f);
}

const overridePath = (dir: string, name: string) => join(dir, "prompts", `${name}.md`);
/** Mã băm của bản gốc lúc người học lưu bản sửa: bản gốc đổi sau đó (app thêm hay đổi trường AI phải ghi) thì báo bản sửa đã cũ. */
const basePath = (dir: string, name: string) => join(dir, "prompts", `${name}.base`);
const hash = (t: string) => createHash("sha1").update(t).digest("hex");

/** Tên các prompt gốc (không đuôi .md), xếp theo chữ cái. */
export async function promptNames(): Promise<string[]> {
  return (await readdir(BUILTIN)).filter((f) => /^[a-z][a-z0-9-]*\.md$/.test(f)).map((f) => f.slice(0, -3)).sort();
}

export class PromptNotFound extends Error {
  constructor(name: string) {
    super(`Không có prompt "${name}".`);
  }
}

/** Chỉ nhận tên có trong danh sách prompt gốc: không cho đường dẫn lạ đi vào join(). */
async function known(name: string): Promise<string> {
  if (!(await promptNames()).includes(name)) throw new PromptNotFound(name);
  return name;
}

export const readBuiltin = (name: string): Promise<string> => readFile(join(BUILTIN, `${name}.md`), "utf8");

async function readOverride(dir: string, name: string): Promise<string | null> {
  return readFile(overridePath(dir, name), "utf8").catch(() => null);
}

/** Chữ prompt đang dùng: bản sửa (nếu đã đặt thư mục và có file) hoặc bản gốc. */
export async function effectivePrompt(name: string): Promise<string> {
  const o = overrideDir ? await readOverride(overrideDir, name) : null;
  return o ?? readBuiltin(name);
}

/** Bản sửa làm theo một bản gốc cũ hơn bản gốc hiện tại; bản sửa từ trước khi app ghi mã bản gốc cũng tính là cũ. */
async function outdated(dir: string, name: string, original: string): Promise<boolean> {
  return (await readFile(basePath(dir, name), "utf8").catch(() => null))?.trim() !== hash(original);
}

export async function listPrompts(dir: string): Promise<{ name: string; edited: boolean; outdated: boolean }[]> {
  return Promise.all((await promptNames()).map(async (name) => {
    const edited = (await readOverride(dir, name)) !== null;
    return { name, edited, outdated: edited && (await outdated(dir, name, await readBuiltin(name))) };
  }));
}

export async function getPrompt(dir: string, name: string): Promise<{ name: string; text: string; original: string; edited: boolean; outdated: boolean }> {
  await known(name);
  const [original, o] = await Promise.all([readBuiltin(name), readOverride(dir, name)]);
  return { name, text: o ?? original, original, edited: o !== null, outdated: o !== null && (await outdated(dir, name, original)) };
}

/** Lưu bản sửa; trùng bản gốc thì xóa bản sửa (coi như khôi phục). */
export async function savePrompt(dir: string, name: string, text: string): Promise<void> {
  await known(name);
  const original = await readBuiltin(name);
  if (text === original) return resetPrompt(dir, name);
  await mkdir(join(dir, "prompts"), { recursive: true });
  await writeTextAtomic(overridePath(dir, name), text);
  await writeTextAtomic(basePath(dir, name), hash(original));
  for (const f of listeners) f();
}

export async function resetPrompt(dir: string, name: string): Promise<void> {
  await known(name);
  await rm(overridePath(dir, name), { force: true });
  await rm(basePath(dir, name), { force: true });
  for (const f of listeners) f();
}
