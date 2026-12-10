import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { SUBJECT_COLORS, fold } from "../../shared/subjects";
import { readJson, writeJsonAtomic } from "./files";

export const Subject = z.strictObject({
  id: z.string(),
  name: z.string(),
  field: z.string(),
  color: z.string(),
  createdAt: z.string(),
});
export type Subject = z.infer<typeof Subject>;

const SubjectsFile = z.strictObject({
  version: z.literal(1),
  subjects: z.array(Subject),
  /** sessionId → subjectId. Lưu riêng khỏi file buổi học để đổi môn không đụng tới lượt AI đang lưu. */
  assignments: z.record(z.string(), z.string()),
});
export type SubjectsFile = z.infer<typeof SubjectsFile>;

export const SubjectInput = z.strictObject({
  name: z.string().trim().min(1, "Hãy đặt tên môn.").max(80),
  field: z.string().trim().max(60).default(""),
  color: z.string().regex(/^#[0-9a-f]{6}$/).optional(),
});
export type SubjectInput = z.input<typeof SubjectInput>;

export class SubjectNotFound extends Error {
  constructor() { super("Không tìm thấy môn học."); }
}
export class SubjectInputError extends Error {}

export class SubjectStore {
  private readonly path: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(dir: string) {
    this.path = join(dir, "subjects.json");
  }

  async load(): Promise<SubjectsFile> {
    return (await readJson(this.path, SubjectsFile)) ?? { version: 1, subjects: [], assignments: {} };
  }

  /** Ghi tuần tự: mỗi thay đổi đọc bản mới nhất rồi ghi, không ghi đè lẫn nhau. */
  private change<T>(fn: (f: SubjectsFile) => T): Promise<T> {
    const run = this.queue.then(async () => {
      const f = await this.load();
      const out = fn(f);
      await writeJsonAtomic(this.path, f);
      return out;
    });
    this.queue = run.catch(() => {});
    return run;
  }

  private static check(f: SubjectsFile, name: string, except?: string) {
    if (f.subjects.some((s) => s.id !== except && fold(s.name) === fold(name))) throw new SubjectInputError(`Môn "${name}" đã có.`);
  }

  create(input: SubjectInput): Promise<Subject> {
    const i = SubjectInput.parse(input);
    return this.change((f) => {
      SubjectStore.check(f, i.name);
      const used = new Set(f.subjects.map((s) => s.color));
      const color = i.color ?? SUBJECT_COLORS.find((c) => !used.has(c)) ?? SUBJECT_COLORS[f.subjects.length % SUBJECT_COLORS.length];
      const s: Subject = { id: randomUUID().replace(/-/g, "").slice(0, 12), name: i.name, field: i.field, color, createdAt: new Date().toISOString() };
      f.subjects.push(s);
      return s;
    });
  }

  update(id: string, input: SubjectInput): Promise<Subject> {
    const i = SubjectInput.parse(input);
    return this.change((f) => {
      const s = f.subjects.find((x) => x.id === id);
      if (!s) throw new SubjectNotFound();
      SubjectStore.check(f, i.name, id);
      Object.assign(s, { name: i.name, field: i.field, ...(i.color ? { color: i.color } : {}) });
      return s;
    });
  }

  remove(id: string): Promise<void> {
    return this.change((f) => {
      if (!f.subjects.some((s) => s.id === id)) throw new SubjectNotFound();
      f.subjects = f.subjects.filter((s) => s.id !== id);
      for (const [k, v] of Object.entries(f.assignments)) if (v === id) delete f.assignments[k];
    });
  }

  assign(sessionId: string, subjectId: string | null): Promise<void> {
    return this.change((f) => {
      if (subjectId === null) delete f.assignments[sessionId];
      else {
        if (!f.subjects.some((s) => s.id === subjectId)) throw new SubjectNotFound();
        f.assignments[sessionId] = subjectId;
      }
    });
  }

  /** Môn của một buổi; buổi ôn chưa gán thì theo buổi gốc. */
  async resolver(): Promise<(s: { id: string; reviewOf: string | null }) => string | null> {
    const { subjects, assignments } = await this.load();
    const ok = new Set(subjects.map((s) => s.id));
    const get = (id: string) => (assignments[id] && ok.has(assignments[id]) ? assignments[id] : null);
    return (s) => get(s.id) ?? (s.reviewOf ? get(s.reviewOf) : null);
  }
}
