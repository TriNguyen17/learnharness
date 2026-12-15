import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { Session } from "../../shared/schemas";
import { StoreError, readJson, writeJsonAtomic } from "./files";

// Kiểu dùng chung server/web nằm ở shared/; giữ tên xuất ở đây cho code cũ.
import type { SessionSummary } from "../../shared/summary";
export type { SessionSummary };

export function summarize(s: Session): SessionSummary {
  const { id, kind, title, phase, goalType, createdAt, updatedAt, completedAt, reviewOf } = s;
  const finish = s.events.findLast((e) => e.type === "finish");
  const status = s.turn.status === "running" ? "running" : s.turn.status === "error" ? "error"
    : s.pending || (s.phase === "plan" && s.plan && !s.planAccepted) || s.phase === "report" || (s.kind === "practice" && s.phase === "practice") ? "waiting" : "idle";
  return {
    id, kind, title, phase, goalType, createdAt, updatedAt, completedAt, reviewOf, status,
    nodes: s.plan?.nodes.length ?? 0,
    done: s.completedNodeIds.length,
    activity: s.events.filter((e) => e.type === "answer").map((e) => e.at),
    graded: s.events.filter((e) => e.type === "answer" && e.correct !== null).length,
    correct: s.events.filter((e) => e.type === "answer" && e.correct === true).length,
    gaps: finish?.gaps ?? [],
    nextSteps: finish?.nextSteps ?? [],
    subjectId: null,
  };
}

/** Lưu mỗi session ở <dir>/sessions/<id>.json; dir là thư mục dữ liệu gốc. */
export class SessionStore {
  private readonly root: string;
  private readonly cache = new Map<string, { ino: number; mtimeMs: number; size: number; session: Session }>();
  constructor(dir: string) {
    this.root = join(dir, "sessions");
  }

  private file(id: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Id session không hợp lệ: ${id}`);
    return join(this.root, `${id}.json`);
  }

  async load(id: string): Promise<Session | null> {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
    return readJson(this.file(id), Session);
  }

  async save(s: Session): Promise<void> {
    await writeJsonAtomic(this.file(s.id), s);
  }

  /**
   * Mọi buổi học. Mỗi lượt AI đều cần (tính độ tự tin so với thực tế…), nên file nào không đổi (cùng inode, mtime và cỡ)
   * thì dùng lại bản đã đọc thay vì parse lại JSON. File hỏng thì bỏ qua, không làm hỏng cả danh sách.
   */
  async all(): Promise<Session[]> {
    let names: string[];
    try {
      names = await readdir(this.root);
    } catch (e) {
      // Chỉ "chưa có thư mục" mới là chưa có buổi nào; lỗi đọc khác mà coi là rỗng thì tạo trùng buổi ôn, bỏ sót buổi đang chạy.
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    const files = names.filter((n) => n.endsWith(".json"));
    const loaded = await Promise.all(files.map(async (n) => {
      try {
        const st = await stat(join(this.root, n));
        const hit = this.cache.get(n);
        // So cả inode: mỗi lần ghi nguyên tử tạo file mới (rename đè), nên hai lần ghi cùng cỡ trong cùng một nhịp đồng hồ
        // của hệ thống file (mtime giống nhau) vẫn phân biệt được.
        if (hit && hit.ino === st.ino && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.session;
        const session = await this.load(n.slice(0, -5));
        if (session) this.cache.set(n, { ino: st.ino, mtimeMs: st.mtimeMs, size: st.size, session });
        return session;
      } catch (e) {
        // File vừa bị xóa: bỏ qua. Lỗi đọc ổ (EIO, quyền): ném, kẻo coi như buổi đó không có (tạo trùng buổi ôn, bỏ sót buổi
        // đang chạy). Chỉ file có nội dung hỏng mới được bỏ qua để danh sách còn dùng được.
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "ENOENT") return null;
        if (code || (e instanceof StoreError && e.io)) throw e;
        console.error(`Bỏ qua file buổi học hỏng: ${n}`, (e as Error).message);
        return null;
      }
    }));
    const present = new Set(files);
    for (const k of this.cache.keys()) if (!present.has(k)) this.cache.delete(k);
    return loaded.filter((x): x is Session => !!x);
  }

  async list(): Promise<SessionSummary[]> {
    return (await this.all())
      .map(summarize)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
}
