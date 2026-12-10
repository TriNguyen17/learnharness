import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { Session } from "../../shared/schemas";
import { readJson, writeJsonAtomic } from "./files";

export type SessionSummary = Pick<Session, "id" | "kind" | "title" | "phase" | "goalType" | "createdAt" | "updatedAt" | "reviewOf"> & {
  /** Số bước trong lộ trình và số bước đã học xong (0 khi chưa có lộ trình). */
  nodes: number;
  done: number;
  /** Thời điểm người học trả lời, để vẽ nhịp học trên trang chủ. */
  activity: string[];
  /** Số câu đã chấm và số câu đúng. */
  graded: number;
  correct: number;
  /** Chỗ còn hổng và bước tiếp theo từ phần tổng kết gần nhất. */
  gaps: string[];
  nextSteps: string[];
  /** Môn học của buổi; điền ở tầng API từ subjects.json. */
  subjectId: string | null;
};

export function summarize(s: Session): SessionSummary {
  const { id, kind, title, phase, goalType, createdAt, updatedAt, reviewOf } = s;
  const finish = s.events.findLast((e) => e.type === "finish");
  return {
    id, kind, title, phase, goalType, createdAt, updatedAt, reviewOf,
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
  private readonly cache = new Map<string, { mtimeMs: number; size: number; session: Session }>();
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
   * Mọi buổi học. Mỗi lượt AI đều cần (tính độ tự tin so với thực tế…), nên file nào không đổi (cùng mtime, cùng cỡ)
   * thì dùng lại bản đã đọc thay vì parse lại JSON. File hỏng thì bỏ qua, không làm hỏng cả danh sách.
   */
  async all(): Promise<Session[]> {
    let names: string[];
    try {
      names = await readdir(this.root);
    } catch {
      return [];
    }
    const files = names.filter((n) => n.endsWith(".json"));
    const loaded = await Promise.all(files.map(async (n) => {
      try {
        const st = await stat(join(this.root, n));
        const hit = this.cache.get(n);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.session;
        const session = await this.load(n.slice(0, -5));
        if (session) this.cache.set(n, { mtimeMs: st.mtimeMs, size: st.size, session });
        return session;
      } catch (e) {
        console.error(`Bỏ qua file buổi học không đọc được: ${n}`, (e as Error).message);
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
