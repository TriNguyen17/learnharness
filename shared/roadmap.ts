// Lộ trình dài hạn của một môn: chuỗi buổi học có phụ thuộc. Hàm thuần, dùng chung server và web.
import { z } from "zod";

export const RoadmapItem = z.strictObject({
  id: z.string(),
  title: z.string(),
  /** Mục tiêu của buổi học tương ứng (điền sẵn khi bắt đầu). */
  goal: z.string(),
  why: z.string(),
  dependsOn: z.array(z.string()),
  sessionId: z.string().nullable(),
});
export const Roadmap = z.strictObject({
  goal: z.string(),
  message: z.string(),
  items: z.array(RoadmapItem),
  updatedAt: z.string(),
});
export type Roadmap = z.infer<typeof Roadmap>;
export type RoadmapItem = z.infer<typeof RoadmapItem>;
export type ItemStatus = "done" | "active" | "ready" | "locked";

/** Trạng thái từng buổi trong lộ trình, suy từ phase của buổi học đã gắn. */
export function roadmapStatus(r: Roadmap, phaseOf: Map<string, string>): Record<string, ItemStatus> {
  const done = new Set(r.items.filter((i) => i.sessionId && phaseOf.get(i.sessionId) === "done").map((i) => i.id));
  return Object.fromEntries(r.items.map((i) => [i.id,
    done.has(i.id) ? "done"
    : i.sessionId && phaseOf.has(i.sessionId) ? "active"
    : i.dependsOn.every((d) => done.has(d)) ? "ready" : "locked"]));
}
