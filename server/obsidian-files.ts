// Ghi, dời và quét file note trong vault (không ghi đè note khác, giữ phần ghi chú của người học).
import { constants, copyFile, readFile, rename, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { Calibration, LearnerProfile } from "../shared/schemas";
import { DIR, PROFILE_FILE, isManaged, noteOwner, readOrNull, renderProfileNote, splitFrontmatter, writeManaged } from "./obsidian";

/**
 * Ghi note do app quản lý vào dir/file; trả tên file đã ghi. Tên đổi (tiêu đề buổi học đổi; note mệnh đề giữ tên từ lần ghi
 * đầu) thì dời chính note cũ sang tên mới, để giữ phần ghi chú của người học. Không bao giờ ghi đè một file khác đang nằm ở
 * tên mới, cũng không xóa note cũ: tên mới đã có file khác, hay không kiểm được tên mới, thì ghi tiếp vào tên cũ lần này.
 */
export async function writeRenamed(dir: string, file: string, prevFile: string | undefined, render: (existing: string | null) => string, id?: string, unchanged?: (existing: string) => boolean): Promise<{ file: string; text: string; mtime: number }> {
  // own: ghi vào chính note app biết (tên cũ, hay note vừa dời): kiểm nó còn đúng bản đã quét.
  const write = async (name: string, own = true) => {
    const path = join(dir, name);
    const text = await writeManaged(path, render, id, own ? unchanged : undefined);
    return { file: name, text, mtime: (await stat(path)).mtimeMs };
  };
  if (!prevFile || prevFile === file) return write(file);
  // Lần dời trước còn dở mà không hoàn tất được (có cả hai bản): không dời nữa, ghi vào tên cũ, để yên bản tạm.
  if (!(await finishRename(dir, prevFile))) return write(prevFile);
  const from = join(dir, prevFile);
  const old = await readOrNull(from);
  // Note cũ không còn (người học đã xóa), không phải của app, hay giờ là note của mục khác: ghi tên mới như một note mới, không
  // dời hay đụng file cũ.
  if (old === null || !isManaged(old) || (id && noteOwner(old) !== id)) return write(file, false);
  const to = join(dir, file);
  const [a, b] = await Promise.all([stat(from), stat(to).catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : e))]);
  // Không kiểm được tên mới, hay tên mới đã là một file khác: giữ tên cũ lần này.
  if (b instanceof Error || (b && (a.ino !== b.ino || a.dev !== b.dev))) return write(prevFile);
  // Tên mới còn trống, hoặc là chính file này (ổ không phân biệt hoa thường, hay chỉ khác dạng Unicode).
  return write((await moveNote(dir, prevFile, file)) ? file : prevFile);
}

/**
 * Dời file sang tên mới mà không bao giờ thay thế một file đã có ở đó (sao chép kèm cờ "không ghi đè", rồi xóa bản cũ).
 * Đã chép xong mà không xóa được bản cũ (ổ bận): leftover true (bản cũ là file tạm ẩn) thì vẫn là đã dời, bản cũ chỉ được
 * báo, không đưa về, kẻo thành hai note; false (bản cũ là note thật) thì bỏ bản chép và báo lỗi, note ở nguyên chỗ cũ.
 */
export async function moveNoClobber(from: string, to: string, leftover = true): Promise<boolean> {
  try {
    await copyFile(from, to, constants.COPYFILE_EXCL);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  }
  try {
    await unlink(from);
  } catch (e) {
    if (!leftover) {
      await unlink(to).catch(() => {});
      throw e;
    }
    console.warn(`Obsidian: đã dời note sang "${to}" nhưng chưa xóa được bản cũ "${from}": ${(e as Error).message}`);
  }
  return true;
}

/** Tên tạm khi dời note: suy được từ tên cũ, để lần sau nhận ra và đưa về nếu app tắt giữa hai bước. Không đuôi .md nên lần quét bỏ qua. */
export const renameTmp = (dir: string, prevFile: string) => join(dir, `.${prevFile}.doi-ten.tmp`);

/**
 * Dời note qua một tên tạm (để ổ không phân biệt hoa thường cũng nhận cách viết mới). Bước hai không bao giờ thay thế file
 * đã có ở tên mới (người học có thể vừa tạo file đó): vướng file thì đưa note về tên cũ và trả false. Bước hai lỗi cũng đưa
 * về tên cũ: để nguyên ở tên tạm thì vault không còn note, lần xuất sau tạo note mới mất phần ghi chú của người học.
 */
export async function moveNote(dir: string, prevFile: string, file: string): Promise<boolean> {
  const tmp = renameTmp(dir, prevFile);
  // Bước một cũng không thay thế: một bản tạm còn sót ở đó (của lần dời dở) có thể là bản duy nhất giữ ghi chú của người học.
  // Tên tạm là tên ẩn chỉ app tạo, nên kiểm nó trống rồi đổi tên (nguyên tử): không có khoảng chép-rồi-xóa để một chỉnh sửa
  // vừa lưu vào note bị xóa mất.
  const free = await stat(tmp).then(() => false, (e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return true;
    throw e;
  });
  if (!free) return false;
  await rename(join(dir, prevFile), tmp);
  let moved: boolean;
  try {
    moved = await moveNoClobber(tmp, join(dir, file));
  } catch (e) {
    await moveNoClobber(tmp, join(dir, prevFile)).catch(() => {});
    throw e;
  }
  if (!moved) await moveNoClobber(tmp, join(dir, prevFile));
  return moved;
}

/**
 * Lần dời trước bị cắt giữa hai bước (app tắt): note nằm ở tên tạm mà tên cũ trống thì đưa về tên cũ. Chỉ "không có file"
 * (ENOENT) mới là trống; lỗi khác thì dừng. Có cả hai bản thì giữ nguyên cả hai (không ghi đè bản nào), báo trong log, và
 * trả false: nơi gọi không được dời note lần này (dời sẽ đi qua đúng tên tạm đang giữ bản kia).
 */
export async function finishRename(dir: string, prevFile: string): Promise<boolean> {
  const tmp = renameTmp(dir, prevFile);
  const exists = (p: string) => stat(p).then(() => true, (e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return false;
    throw e;
  });
  if (!(await exists(tmp))) return true;
  if (await exists(join(dir, prevFile))) {
    console.warn(`Obsidian: có cả "${prevFile}" và bản tạm của một lần đổi tên dở; giữ nguyên cả hai, hãy gộp tay nếu cần.`);
    return false;
  }
  if (await moveNoClobber(tmp, join(dir, prevFile))) return true;
  console.warn(`Obsidian: không đưa được bản tạm về "${prevFile}" vì tên đó vừa có file.`);
  return false;
}

/**
 * Note .md trong dir có mtime khác lần trước (theo entries). Vault trên /mnt/c chậm, nên stat và đọc song song từng loạt.
 * same: id của note không đổi; changed: note của app có thay đổi (đã đọc nội dung); unreadable: note còn đó mà đọc lỗi
 * (không có quyền, ổ bận…), kèm id nếu app biết note đó, để không bị coi là đã xóa.
 */
export async function scanNotes(dir: string, listing: string[], entries: Record<string, { file: string; mtime: number }>) {
  const byFile = new Map(Object.entries(entries).map(([id, e]) => [e.file, id]));
  // Tên chỉ khác hoa/thường hay dạng Unicode (người học đổi tên trên ổ không phân biệt hoa thường): khớp khi chỉ có một note.
  const fold = (n: string) => n.normalize("NFC").toLowerCase();
  const byFold = new Map<string, string[]>();
  for (const [id, e] of Object.entries(entries)) byFold.set(fold(e.file), [...(byFold.get(fold(e.file)) ?? []), id]);
  const idOf = (file: string) => byFile.get(file) ?? (byFold.get(fold(file))?.length === 1 ? byFold.get(fold(file))![0] : undefined);
  const same: string[] = [];
  const changed: { file: string; mtime: number; raw: string }[] = [];
  const unreadable: { file: string; id: string | undefined; error: string }[] = [];
  const files = listing.filter((f) => /\.md$/i.test(f));
  for (let i = 0; i < files.length; i += 16) {
    await Promise.all(files.slice(i, i + 16).map(async (file) => {
      const path = join(dir, file);
      const known = idOf(file);
      // File vừa biến mất (ENOENT) thì coi như không có; lỗi khác thì giữ lại để báo, không coi là đã xóa.
      const mtime = await stat(path).then((x) => x.mtimeMs, (e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : e));
      if (mtime === null) return;
      if (mtime instanceof Error) return void unreadable.push({ file, id: known, error: mtime.message });
      // Không đổi chỉ khi đúng cả tên: khớp theo tên gấp chữ thường (người học đổi hoa/thường, rename giữ mtime) thì đọc lại
      // để cập nhật tên thật, kẻo lần ghi sau tạo lại note ở tên cũ (ổ phân biệt hoa thường: hai note cùng id).
      if (known && entries[known].mtime === mtime && entries[known].file === file) return void same.push(known);
      let raw: string | null;
      try {
        raw = await readOrNull(path);
      } catch (e) {
        return void unreadable.push({ file, id: known, error: (e as Error).message });
      }
      if (raw !== null && isManaged(raw)) changed.push({ file, mtime, raw });
    }));
  }
  return { same, changed, unreadable };
}

/**
 * Note hồ sơ chỉ ghi đè lên chính note hồ sơ (kind: profile, không có lh_id): note mệnh đề hay buổi học bị dời vào đúng tên
 * đó thì giữ nguyên, báo lỗi.
 */
export async function writeProfile(vault: string, p: LearnerProfile, c: Calibration): Promise<void> {
  const path = join(vault, DIR, PROFILE_FILE);
  await writeManaged(path, (ex) => renderProfileNote(p, c, ex), undefined, (ex) => {
    const { fm } = splitFrontmatter(ex);
    if (noteOwner(ex) || !/^kind:\s*"?profile"?\s*$/m.test(fm ?? "")) throw new Error(`Không ghi đè ${path}: đó không phải note hồ sơ (có thể là note khác bị dời vào đây).`);
    return true;
  });
}

/** File trong thư mục note của app ghi mã riêng của vault: nhận ra cùng vault dù đường dẫn viết khác, ổ không cho inode. */
export const MARKER = ".lh-vault-id";
export const isMissing = (e: unknown) => ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "");
/**
 * Mã vault đọc từ file đánh dấu, theo đúng đường dẫn mọi lần đọc ghi dùng (join bỏ ".." theo chữ). Vault có đó mà chưa có file
 * đánh dấu thì null. Chính thư mục vault chưa thấy (ổ chưa gắn) hay lỗi khác (ổ mạng chập chờn, vòng symlink) thì ném: chưa
 * biết đó là vault nào.
 */
export async function vaultMarker(vault: string): Promise<string | null> {
  try {
    return (await readFile(join(vault, DIR, MARKER), "utf8")).trim() || null;
  } catch (e) {
    if (!isMissing(e)) throw e;
  }
  await stat(join(vault));
  return null;
}
