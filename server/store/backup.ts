// Sao lưu hằng ngày các file dữ liệu nhỏ mà lỗi ghi có thể làm hỏng cả kho (đồ thị, thẻ, môn, hồ sơ, cài đặt…).
// Buổi học (sessions/) mỗi buổi một file, ghi nguyên tử, nên không chép ở đây. Không chép keys.json (chứa API key).
import { copyFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

export const BACKUP_FILES = ["graph.json", "cards.json", "subjects.json", "profile.json", "settings.json", "focus.json", "obsidian-sync.json"];

/**
 * Chép các file trên vào <dir>/backups/<YYYY-MM-DD>/ nếu hôm nay chưa chép, rồi chỉ giữ `keep` ngày gần nhất.
 * Trả tên thư mục vừa tạo, hoặc null nếu hôm nay đã có bản sao.
 */
export async function backupDaily(dir: string, keep = 7, now = new Date()): Promise<string | null> {
  const root = join(dir, "backups");
  const day = now.toISOString().slice(0, 10);
  const target = join(root, day);
  const exists = await stat(target).then(() => true, () => false);
  if (!exists) {
    await mkdir(target, { recursive: true });
    for (const f of BACKUP_FILES) {
      await copyFile(join(dir, f), join(target, f)).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "ENOENT") throw e;
      });
    }
  }
  const days = (await readdir(root)).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort();
  for (const old of days.slice(0, Math.max(0, days.length - keep))) await rm(join(root, old), { recursive: true, force: true });
  return exists ? null : day;
}
