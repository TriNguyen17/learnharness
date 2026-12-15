import { join } from "node:path";
import { z } from "zod";
import type { GraphData } from "../../shared/graph";
import { readJson, writeJsonAtomic } from "./files";

const Claim = z.strictObject({
  id: z.string(),
  text: z.string(),
  kind: z.enum(["concept", "fact", "procedure"]),
  subjectId: z.string().nullable(),
  sources: z.array(z.strictObject({ sessionId: z.string().nullable(), nodeId: z.string().nullable(), eventId: z.string().nullable(), note: z.string().nullable().default(null) })),
  evidence: z.strictObject({ correct: z.number().int(), total: z.number().int(), recent: z.array(z.union([z.boolean(), z.strictObject({ ok: z.boolean(), at: z.string(), op: z.string().optional() })])).default([]),
    log: z.array(z.strictObject({ source: z.enum(["check", "practice", "review"]), result: z.enum(["correct", "partial", "incorrect"]), hintsUsed: z.number().int(), at: z.string(), mistake: z.string().optional(), op: z.string().optional() })).optional(),
  }),
  createdAt: z.string(),
  updatedAt: z.string(),
  userNote: z.string().nullable().default(null),
});
const GraphFile = z.strictObject({
  version: z.literal(1),
  claims: z.array(Claim),
  edges: z.array(z.strictObject({ from: z.string(), to: z.string(), inf: z.string().optional() })),
  notes: z.record(z.string(), z.string()).default({}),
  ops: z.array(z.string()).optional(),
  reviewReps: z.record(z.string(), z.number()).optional(),
});

/** Đồ thị tri thức chung của mọi buổi học, lưu ở <dir>/graph.json; ghi tuần tự. */
export class GraphStore {
  private readonly path: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(dir: string) {
    this.path = join(dir, "graph.json");
  }

  async load(): Promise<GraphData> {
    return ((await readJson(this.path, GraphFile)) as GraphData | null) ?? { version: 1, claims: [], edges: [], notes: {} };
  }

  /** Đọc bản mới nhất, đổi, rồi ghi; fn trả đồ thị mới và giá trị cần trả ra. */
  change<T>(fn: (g: GraphData) => { graph: GraphData; out: T }): Promise<T> {
    const run = this.queue.then(async () => {
      const { graph, out } = fn(await this.load());
      await writeJsonAtomic(this.path, graph);
      return out;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}
