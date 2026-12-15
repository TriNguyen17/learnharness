import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { MAX_SUBJECT_MATERIALS } from "../../shared/filetypes";
import { SUBJECT_COLORS, fold } from "../../shared/subjects";
import { Roadmap } from "../../shared/roadmap";
import { MaterialMeta, Source } from "../../shared/schemas";
import { readJson, writeJsonAtomic } from "./files";
import { deleteAllMaterials, deleteMaterialText, saveMaterialText } from "./materials";

export { MAX_SUBJECT_MATERIALS };
/** Thư mục chữ tài liệu của kho môn, cạnh thư mục của từng buổi học. */
export const subjectOwner = (subjectId: string) => `subject-${subjectId}`;

export const Subject = z.strictObject({
  id: z.string(),
  name: z.string(),
  field: z.string(),
  color: z.string(),
  createdAt: z.string(),
  /** Kho tài liệu của môn; chữ lưu ở materials/subject-<id>/. File cũ chưa có trường này → []. */
  materials: z.array(MaterialMeta).default([]),
  /** Nguồn đọc thêm cho cả môn. */
  sources: z.array(Source).default([]),
  /** Lộ trình dài hạn của môn; null nếu chưa lập. */
  roadmap: Roadmap.nullable().default(null),
});
export type Subject = z.infer<typeof Subject>;

const SubjectsFile = z.strictObject({
  version: z.literal(1),
  subjects: z.array(Subject),
  /** sessionId → subjectId. Lưu riêng khỏi file buổi học để đổi môn không đụng tới lượt AI đang lưu. */
  assignments: z.record(z.string(), z.string()),
  /** Môn đã gỡ khỏi danh sách mà chưa dọn xong mệnh đề và thẻ của nó: lần xóa lại hay lần khởi động sau dọn nốt. */
  deleting: z.array(z.string()).default([]),
});
export type SubjectsFile = z.infer<typeof SubjectsFile>;

export const SubjectInput = z.strictObject({
  name: z.string().trim().min(1, "Hãy đặt tên môn.").max(80),
  field: z.string().trim().max(60).default(""),
  color: z.string().regex(/^#[0-9a-f]{6}$/).optional(),
});
export type SubjectInput = z.input<typeof SubjectInput>;

export class SubjectNotFound extends Error {
  constructor(message = "Không tìm thấy môn học.") { super(message); }
}
export class SubjectInputError extends Error {}
const libraryFull = () => new SubjectInputError(`Kho tài liệu của môn tối đa ${MAX_SUBJECT_MATERIALS} file.`);

export class SubjectStore {
  private readonly path: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly dir: string) {
    this.path = join(dir, "subjects.json");
  }

  async load(): Promise<SubjectsFile> {
    return (await readJson(this.path, SubjectsFile)) ?? { version: 1, subjects: [], assignments: {}, deleting: [] };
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
      const s: Subject = { id: randomUUID().replace(/-/g, "").slice(0, 12), name: i.name, field: i.field, color, createdAt: new Date().toISOString(), materials: [], sources: [], roadmap: null };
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

  /**
   * Xóa môn, gỡ các buổi khỏi môn; id vào danh sách "đang xóa" cho tới khi nơi gọi dọn xong kho tài liệu (removeMaterials),
   * mệnh đề và thẻ (finishRemove). Gỡ môn trước khi dọn: từ lúc này không gì mới gán được vào môn (mọi nơi gán đều kiểm môn còn).
   * Môn không còn mà đang trong danh sách "đang xóa" (lần xóa trước bị cắt ngang): không lỗi, để nơi gọi dọn tiếp.
   */
  async remove(id: string): Promise<void> {
    await this.change((f) => {
      if (!f.subjects.some((s) => s.id === id)) {
        if (f.deleting.includes(id)) return;
        throw new SubjectNotFound();
      }
      f.subjects = f.subjects.filter((s) => s.id !== id);
      for (const [k, v] of Object.entries(f.assignments)) if (v === id) delete f.assignments[k];
      f.deleting = [...f.deleting, id];
    });
  }

  /** Xóa kho tài liệu của một môn đã gỡ; lỗi thì ném, để môn còn trong danh sách "đang xóa" và lần sau xóa lại. */
  removeMaterials(id: string): Promise<void> {
    return deleteAllMaterials(this.dir, subjectOwner(id));
  }

  /** Đã dọn xong mệnh đề và thẻ của môn đã xóa. */
  async finishRemove(id: string): Promise<void> {
    await this.change((f) => {
      f.deleting = f.deleting.filter((x) => x !== id);
    });
  }

  /** Môn còn tồn tại (không phải môn đã xóa hay đang xóa). */
  async exists(id: string): Promise<boolean> {
    return (await this.load()).subjects.some((s) => s.id === id);
  }

  /**
   * Thêm tài liệu vào kho môn: ghi chữ trước, rồi ghi thông tin mô tả. Môn và số file được xét lại trong khóa, vì môn có
   * thể bị xóa, hay một lần tải khác lấy mất chỗ cuối, trong lúc ghi chữ. Khi đó bỏ file chữ vừa ghi; môn đã xóa thì bỏ
   * cả thư mục mà lần ghi này vừa tạo lại.
   */
  /** Môn còn và kho còn chỗ. Route gọi trước khi đọc file, để ảnh hay PDF scan không tốn một lượt AI chép chữ khi kho đã đầy. */
  async assertCanAddMaterial(subjectId: string): Promise<void> {
    const sub = (await this.load()).subjects.find((s) => s.id === subjectId);
    if (!sub) throw new SubjectNotFound();
    if (sub.materials.length >= MAX_SUBJECT_MATERIALS) throw libraryFull();
  }

  async addMaterial(subjectId: string, m: { name: string; kind: MaterialMeta["kind"]; text: string; truncated: boolean }): Promise<Subject> {
    await this.assertCanAddMaterial(subjectId);
    const meta: MaterialMeta = { id: randomUUID().replace(/-/g, "").slice(0, 16), name: m.name, kind: m.kind, chars: m.text.length, truncated: m.truncated, addedAt: new Date().toISOString() };
    const owner = subjectOwner(subjectId);
    await saveMaterialText(this.dir, owner, meta.id, m.text);
    try {
      return await this.change((f) => {
        const s = f.subjects.find((x) => x.id === subjectId);
        if (!s) throw new SubjectNotFound();
        if (s.materials.length >= MAX_SUBJECT_MATERIALS) throw libraryFull();
        s.materials.push(meta);
        return s;
      });
    } catch (e) {
      await (e instanceof SubjectNotFound ? deleteAllMaterials(this.dir, owner) : deleteMaterialText(this.dir, owner, meta.id)).catch(() => {});
      throw e;
    }
  }

  async removeMaterial(subjectId: string, materialId: string): Promise<Subject> {
    const out = await this.change((f) => {
      const s = f.subjects.find((x) => x.id === subjectId);
      if (!s) throw new SubjectNotFound();
      if (!s.materials.some((m) => m.id === materialId)) throw new SubjectNotFound("Không tìm thấy tài liệu.");
      s.materials = s.materials.filter((m) => m.id !== materialId);
      return s;
    });
    await deleteMaterialText(this.dir, subjectOwner(subjectId), materialId);
    return out;
  }

  /** Sửa kho môn bằng một hàm (lộ trình…); ghi tuần tự như mọi thay đổi khác. */
  edit(subjectId: string, fn: (s: Subject) => void): Promise<Subject> {
    return this.change((f) => {
      const s = f.subjects.find((x) => x.id === subjectId);
      if (!s) throw new SubjectNotFound();
      fn(s);
      return s;
    });
  }

  setSources(subjectId: string, sources: Source[]): Promise<Subject> {
    return this.change((f) => {
      const s = f.subjects.find((x) => x.id === subjectId);
      if (!s) throw new SubjectNotFound();
      s.sources = sources;
      return s;
    });
  }

  /** subjectId null: người học chủ động bỏ môn; ghi "" để buổi ôn không còn theo môn của buổi gốc. */
  assign(sessionId: string, subjectId: string | null): Promise<void> {
    return this.change((f) => {
      if (subjectId === null) f.assignments[sessionId] = "";
      else {
        if (!f.subjects.some((s) => s.id === subjectId)) throw new SubjectNotFound();
        f.assignments[sessionId] = subjectId;
      }
      // Buổi rời môn cũ: mục lộ trình của môn cũ thôi trỏ tới nó (không còn tính là đã học, mở lại thì tạo buổi mới).
      for (const sub of f.subjects) {
        if (sub.id === subjectId) continue;
        for (const it of sub.roadmap?.items ?? []) if (it.sessionId === sessionId) it.sessionId = null;
      }
    });
  }

  /** Môn của một buổi; buổi ôn chưa từng gán (khác với đã chọn "Chưa xếp môn") thì theo buổi gốc. */
  async resolver(): Promise<(s: { id: string; reviewOf: string | null }) => string | null> {
    const { subjects, assignments } = await this.load();
    const ok = new Set(subjects.map((s) => s.id));
    const get = (id: string) => (assignments[id] && ok.has(assignments[id]) ? assignments[id] : null);
    return (s) => (Object.hasOwn(assignments, s.id) || !s.reviewOf ? get(s.id) : get(s.reviewOf));
  }
}
