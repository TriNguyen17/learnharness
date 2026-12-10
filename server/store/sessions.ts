import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Session } from "../../shared/schemas";
import { readJson, writeJsonAtomic } from "./files";

export type SessionSummary = Pick<Session, "id" | "kind" | "title" | "phase" | "goalType" | "updatedAt">;

/** Lưu mỗi session ở <dir>/sessions/<id>.json; dir là thư mục dữ liệu gốc. */
export class SessionStore {
  private readonly root: string;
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

  async all(): Promise<Session[]> {
    let names: string[];
    try {
      names = await readdir(this.root);
    } catch {
      return [];
    }
    const out: Session[] = [];
    for (const n of names) {
      if (!n.endsWith(".json")) continue;
      try {
        const s = await this.load(n.slice(0, -5));
        if (s) out.push(s);
      } catch (e) {
        console.error(`Bỏ qua file buổi học không đọc được: ${n}`, (e as Error).message);
      }
    }
    return out;
  }

  async list(): Promise<SessionSummary[]> {
    return (await this.all())
      .map(({ id, kind, title, phase, goalType, updatedAt }) => ({ id, kind, title, phase, goalType, updatedAt }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
}
