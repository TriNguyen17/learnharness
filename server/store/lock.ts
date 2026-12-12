// Khóa thư mục dữ liệu: mỗi thư mục chỉ một server LearnHarness được dùng tại một thời điểm.
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { createConnection, createServer } from "node:net";

export class DataDirLocked extends Error {
  constructor(readonly pid: number | null, dir: string) {
    super(`Dữ liệu ở ${dir} đang được một LearnHarness khác dùng${pid ? ` (pid ${pid})` : ""}. Tắt server đó trước, hoặc chạy với LH_DATA_DIR khác.`);
  }
}

/**
 * Tên khóa: một unix socket trong vùng tên trừu tượng của Linux (bắt đầu bằng byte 0, không phải file). Chỉ một tiến trình
 * nghe được một tên, và nhân tự nhả tên khi tiến trình chết theo bất kỳ cách nào (kill -9, crash, tắt WSL). Nên không có
 * khóa bỏ lại nào phải đoán là đã chết rồi thu hồi, và không có lúc nào hai server cùng giữ khóa. Tên suy từ đường dẫn
 * thật của thư mục (đã giải symlink) để mọi cách viết đường dẫn tới cùng thư mục là cùng một khóa.
 */
async function lockName(dir: string): Promise<string> {
  return `\0learnharness-data-${createHash("sha256").update(await realpath(dir)).digest("hex").slice(0, 32)}`;
}

/** Hỏi server đang giữ khóa PID của nó (để báo lỗi rõ); không hỏi được thì null. */
function holderPid(name: string): Promise<number | null> {
  return new Promise((ok) => {
    let data = "";
    const c = createConnection({ path: name });
    const done = () => { c.destroy(); ok(/^\d+$/.test(data.trim()) ? Number(data.trim()) : null); };
    c.setEncoding("utf8");
    c.on("data", (x) => { data += x; });
    c.on("end", done);
    c.on("error", done);
    c.setTimeout(1_000, done);
  });
}

/**
 * Lấy khóa của thư mục dữ liệu, trả hàm nhả khóa. Đã có server khác giữ thì ném DataDirLocked. Khóa giữ tới khi gọi hàm nhả
 * hoặc tiến trình kết thúc; không làm tiến trình chạy tiếp chỉ vì nó.
 */
export async function lockDataDir(dir: string): Promise<() => void> {
  const name = await lockName(dir);
  const server = createServer((c) => c.end(`${process.pid}\n`));
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen({ path: name }, () => { server.off("error", fail); ok(); });
  }).catch(async (e: NodeJS.ErrnoException) => {
    if (e.code === "EADDRINUSE") throw new DataDirLocked(await holderPid(name), dir);
    throw e;
  });
  server.unref();
  return () => { server.close(); };
}
