// Sao lưu hằng ngày các file dữ liệu nhỏ mà lỗi ghi có thể làm hỏng cả kho (đồ thị, thẻ, môn, hồ sơ, cài đặt…).
// Buổi học (sessions/) mỗi buổi một file, ghi nguyên tử, nên không chép ở đây. Không chép keys.json (chứa API key).
import { copyFile, mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const TMP_PREFIX = ".tmp-";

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
    // Chép vào thư mục tạm rồi mới đổi tên: lỗi giữa chừng không để lại một bản sao thiếu file mà lần chạy sau trong ngày
    // tưởng là đã có. Thư mục tạm sót lại (máy tắt giữa chừng) bị xóa trước khi chép, và khi dọn bản cũ bên dưới.
    const tmp = join(root, `${TMP_PREFIX}${day}`);
    await rm(tmp, { recursive: true, force: true });
    await mkdir(tmp, { recursive: true });
    try {
      // App vẫn chạy trong lúc chép: một lần ghi giữa chừng (chấm thẻ ghi cả thẻ lẫn đồ thị) làm bản sao lẫn file trước và sau
      // lần ghi. Ghi lại dấu của mọi file trước khi chép, so lại sau khi chép; có file đổi thì chép lại cả bộ (tối đa vài lần).
      const mark = async () => (await Promise.all(BACKUP_FILES.map((f) => stat(join(dir, f)).then((x) => `${x.ino}:${x.mtimeMs}:${x.size}`, () => "-")))).join("|");
      for (let attempt = 0; ; attempt++) {
        const before = await mark();
        for (const f of BACKUP_FILES) {
          await copyFile(join(dir, f), join(tmp, f)).catch((e: NodeJS.ErrnoException) => {
            if (e.code !== "ENOENT") throw e;
          });
        }
        if ((await mark()) === before) break;
        if (attempt >= 4) throw new Error("Dữ liệu đổi liên tục trong lúc sao lưu; để lần sau.");
        await rm(tmp, { recursive: true, force: true });
        await mkdir(tmp, { recursive: true });
      }
      // File hỏng (JSON sai) mà chép vào thì sau `keep` ngày mọi bản sao đều hỏng: không sao lưu hôm nay, không xóa bản cũ.
      const bad: string[] = [];
      for (const f of BACKUP_FILES) {
        const text = await readFile(join(tmp, f), "utf8").catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e; });
        if (text === null) continue;
        try {
          JSON.parse(text);
        } catch {
          bad.push(f);
        }
      }
      if (bad.length) throw new Error(`File dữ liệu hỏng (không phải JSON hợp lệ): ${bad.join(", ")}. Không sao lưu hôm nay và giữ nguyên các bản sao cũ.`);
      await rename(tmp, target);
    } catch (e) {
      await rm(tmp, { recursive: true, force: true });
      throw e;
    }
  }
  const names = await readdir(root);
  for (const n of names.filter((n) => n.startsWith(TMP_PREFIX))) await rm(join(root, n), { recursive: true, force: true });
  const days = names.filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort();
  for (const old of days.slice(0, Math.max(0, days.length - keep))) await rm(join(root, old), { recursive: true, force: true });
  return exists ? null : day;
}

/**
 * Chạy sao lưu theo hẹn giờ trong lúc app mở (sao lưu mỗi ngày tự bỏ qua nếu hôm nay đã có bản). Lần trước chưa xong thì bỏ
 * qua lần này, không chạy chồng. Trả hàm dừng hẹn giờ.
 */
export function scheduleBackups(run: () => Promise<unknown>, everyMs = 60 * 60_000): () => void {
  let busy = false;
  const t = setInterval(() => {
    if (busy) return;
    busy = true;
    run().catch((e) => console.error("Sao lưu lỗi:", e)).finally(() => { busy = false; });
  }, everyMs);
  t.unref?.();
  return () => clearInterval(t);
}
