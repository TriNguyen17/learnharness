// Sao lưu hằng ngày các file dữ liệu nhỏ mà lỗi ghi có thể làm hỏng cả kho (đồ thị, thẻ, môn, hồ sơ, cài đặt…).
// Buổi học (sessions/) mỗi buổi một file, ghi nguyên tử, nên không chép ở đây. Không chép keys.json (chứa API key).
import { copyFile, mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const TMP_PREFIX = ".tmp-";

export const BACKUP_FILES = ["graph.json", "cards.json", "subjects.json", "profile.json", "settings.json", "focus.json", "obsidian-sync.json"];

/**
 * Chép các file trên vào <dir>/backups/<YYYY-MM-DD>/ nếu hôm nay chưa chép, rồi chỉ giữ `keep` ngày gần nhất (cộng ngày còn bản
 * tốt gần nhất của file không có bản tốt nào trong các ngày đó). Trả tên thư mục vừa tạo, hoặc null nếu hôm nay đã có bản sao. Có file hỏng thì ném lỗi
 * kể tên file, sau khi đã sao lưu và dọn xong.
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
      // File hỏng (JSON sai) không chép: chép vào thì sau `keep` ngày mọi bản sao của nó đều hỏng. Các file còn tốt vẫn sao lưu.
      for (const f of await badFiles(tmp)) await rm(join(tmp, f), { force: true });
      await rename(tmp, target);
    } catch (e) {
      await rm(tmp, { recursive: true, force: true });
      throw e;
    }
  }
  const names = await readdir(root);
  for (const n of names.filter((n) => n.startsWith(TMP_PREFIX))) await rm(join(root, n), { recursive: true, force: true });
  const days = names.filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort();
  // File không có bản tốt nào trong `keep` ngày gần nhất (đang hỏng, hay hỏng rồi bị người dùng dời đi): giữ ngày cũ gần nhất
  // còn bản tốt của nó, dù ngày đó đã quá `keep`. Xét mọi file chứ không chỉ file đang hỏng: file hỏng đã dời đi không còn hỏng.
  const bad = await badFiles(dir);
  const recent = days.slice(-keep);
  const spare = new Set<string>();
  for (const f of BACKUP_FILES) {
    // Ngày gần nhất còn bản tốt: nằm trong `keep` ngày thì không cần giữ thêm ngày nào.
    for (const d of [...days].reverse()) {
      if (!(await hasGoodCopy(root, d, f))) continue;
      if (!recent.includes(d)) spare.add(d);
      break;
    }
  }
  for (const old of days.slice(0, Math.max(0, days.length - keep))) if (!spare.has(old)) await rm(join(root, old), { recursive: true, force: true });
  if (bad.length) {
    throw new Error(`File dữ liệu hỏng (không phải JSON hợp lệ): ${bad.join(", ")}. Các file khác vẫn được sao lưu; bản sao tốt gần nhất của file hỏng được giữ lại trong backups/.`);
  }
  return exists ? null : day;
}

/** Các file dữ liệu trong `folder` có mà không phải JSON hợp lệ. */
async function badFiles(folder: string): Promise<string[]> {
  const bad: string[] = [];
  for (const f of BACKUP_FILES) {
    const text = await readFile(join(folder, f), "utf8").catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e; });
    if (text === null) continue;
    try {
      JSON.parse(text);
    } catch {
      bad.push(f);
    }
  }
  return bad;
}

/** Bản sao của ngày `d` có file `f` hợp lệ không (bản sao cũ, trước khi app bỏ file hỏng, có thể chứa bản hỏng). */
async function hasGoodCopy(root: string, d: string, f: string): Promise<boolean> {
  try {
    JSON.parse(await readFile(join(root, d, f), "utf8"));
    return true;
  } catch {
    return false;
  }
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
