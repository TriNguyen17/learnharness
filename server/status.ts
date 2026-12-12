import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/** demo: server chạy engine giả (LH_ENGINE=fake); demoDataSeparate: và dùng thư mục dữ liệu riêng của demo (không có LH_DATA_DIR). */
export type Status = { claude: { ok: boolean; version: string | null; error: string | null }; demo?: boolean; demoDataSeparate?: boolean };
export type Runner = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string }>;

const HINT = "Không chạy được Claude Code. Mở terminal WSL, chạy `claude` rồi `/login` để đăng nhập, sau đó tải lại trang.";

/** Đường dẫn binary Claude Code đi kèm SDK; không có thì dùng `claude` trên PATH. */
export function claudeBinary(): string {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require.resolve("@anthropic-ai/claude-agent-sdk-linux-x64/package.json");
    const bin = join(dirname(pkg), "claude");
    if (existsSync(bin)) return bin;
  } catch {
    // không có gói nền tảng → dùng PATH
  }
  return "claude";
}

export const execRunner: Runner = (cmd, args) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 15_000 }, (err, stdout) => {
      if (err && (err as NodeJS.ErrnoException).code === "ENOENT") return reject(err);
      resolve({ code: err ? 1 : 0, stdout: String(stdout) });
    });
  });

export async function getStatus(run: Runner, bin = claudeBinary()): Promise<Status> {
  try {
    const r = await run(bin, ["--version"]);
    const version = r.stdout.match(/\d+\.\d+\.\d+/)?.[0] ?? null;
    if (r.code !== 0 || !version) return { claude: { ok: false, version, error: HINT } };
    return { claude: { ok: true, version, error: null } };
  } catch {
    return { claude: { ok: false, version: null, error: HINT } };
  }
}

/**
 * Trạng thái Claude có nhớ: kiểm phiên bản Claude Code là chạy hẳn một chương trình, nên chỉ kiểm lại sau ttlMs; các lời gọi
 * cùng lúc dùng chung một lần kiểm. Lần kiểm lỗi (ném lỗi, hay báo Claude Code không chạy được) thì không nhớ, lần sau kiểm lại.
 */
export function cachedStatus(fetch: () => Promise<Status>, ttlMs = 5 * 60_000, now: () => number = Date.now): () => Promise<Status> {
  let cached: { at: number; value: Promise<Status> } | null = null;
  return () => {
    if (!cached || now() - cached.at > ttlMs) {
      const value = fetch();
      cached = { at: now(), value };
      const forget = () => { if (cached?.value === value) cached = null; };
      value.then((x) => { if (!x.claude.ok) forget(); }, forget);
    }
    return cached.value;
  };
}
