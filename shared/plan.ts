import type { OpenQuestion, PlanNode, Session } from "./schemas";

const ID_RE = /^[a-z0-9_-]{1,40}$/;

/** Lỗi của một lộ trình (tiếng Việt). Mảng rỗng nghĩa là hợp lệ. */
export function validatePlan(nodes: PlanNode[], size: { min: number; max: number } = { min: 2, max: 20 }): string[] {
  const errors: string[] = [];
  if (nodes.length < size.min) errors.push(`Lộ trình cần ít nhất ${size.min} nút (đang có ${nodes.length}).`);
  if (nodes.length > size.max) errors.push(`Lộ trình tối đa ${size.max} nút (đang có ${nodes.length}).`);
  for (const n of nodes) if (!n.title.trim() || !n.summary.trim()) errors.push(`Nút "${n.id}" cần có title và summary không rỗng.`);
  const ids = new Set<string>();
  for (const n of nodes) {
    if (!ID_RE.test(n.id)) errors.push(`Id nút "${n.id}" không khớp ^[a-z0-9_-]{1,40}$.`);
    if (ids.has(n.id)) errors.push(`Id nút "${n.id}" bị trùng.`);
    ids.add(n.id);
  }
  for (const n of nodes) {
    if (new Set(n.dependsOn).size !== n.dependsOn.length) errors.push(`Nút "${n.id}" có phụ thuộc bị trùng trong dependsOn.`);
    for (const d of n.dependsOn) {
      if (d === n.id) errors.push(`Nút "${n.id}" phụ thuộc chính nó.`);
      else if (!ids.has(d)) errors.push(`Nút "${n.id}" phụ thuộc nút không tồn tại "${d}".`);
    }
  }
  if (errors.length === 0) {
    const order = topoOrder(nodes);
    if (order.length < nodes.length) {
      const stuck = nodes.filter((n) => !order.includes(n.id)).map((n) => n.id);
      errors.push(`Lộ trình có vòng phụ thuộc giữa các nút: ${stuck.join(", ")}.`);
    }
  }
  return errors;
}

/** Thứ tự học (Kahn); khi hòa thì nút đứng trước trong mảng đi trước. Nút nằm trong vòng bị bỏ qua. */
export function topoOrder(nodes: PlanNode[]): string[] {
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const indeg = new Map(nodes.map((n) => [n.id, new Set(n.dependsOn.filter((d) => index.has(d) && d !== n.id)).size]));
  const done = new Set<string>();
  const out: string[] = [];
  for (;;) {
    const ready = nodes.find((n) => !done.has(n.id) && indeg.get(n.id) === 0);
    if (!ready) return out;
    done.add(ready.id);
    out.push(ready.id);
    for (const n of nodes) {
      if (n.dependsOn.includes(ready.id) && n.id !== ready.id) indeg.set(n.id, (indeg.get(n.id) ?? 0) - 1);
    }
  }
}

export type NodeStatus = "done" | "current" | "todo";

/** Sơ đồ Mermaid do app tự sinh từ JSON, không để model tự viết. */
const MATH_SYMBOLS: Record<string, string> = { cdot: "·", times: "×", to: "→", infty: "∞", neq: "≠", le: "≤", ge: "≥", approx: "≈", pi: "π", sqrt: "√", lim: "lim" };

/** Bỏ dấu $ và lệnh LaTeX đơn giản, để tên bước có công thức đọc được ở chỗ không vẽ được KaTeX (nhãn SVG, Mermaid). */
export function plainMath(s: string): string {
  return s
    .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)")
    .replace(/\\([a-zA-Z]+)/g, (_, cmd: string) => MATH_SYMBOLS[cmd] ?? "")
    .replace(/[{}$]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function planToMermaid(nodes: PlanNode[], status: Record<string, NodeStatus>): string {
  // Id trong sơ đồ là n<chỉ số>: id như "end" hay chứa "--" không phá cú pháp Mermaid, và không thể trùng nhau.
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const id = (x: string) => `n${index.get(x) ?? x}`;
  const lines = ["graph TD"];
  for (const n of nodes) lines.push(`  ${id(n.id)}["${plainMath(n.title).replace(/"/g, "'")}"]`);
  for (const n of nodes) for (const d of new Set(n.dependsOn)) lines.push(`  ${id(d)} --> ${id(n.id)}`);
  lines.push("  classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d");
  lines.push("  classDef current fill:#dbeafe,stroke:#2563eb,stroke-width:3px,color:#1e3a8a");
  lines.push("  classDef todo fill:#f8fafc,stroke:#94a3b8,color:#334155");
  for (const n of nodes) lines.push(`  class ${id(n.id)} ${status[n.id] ?? "todo"}`);
  return lines.join("\n");
}

/**
 * Phần buổi học được ghi vào đồ thị ở lần ghi tới (chỉ số [start, end) trong events): từ sau mốc đã ghi (`graphedThrough`)
 * tới trước bước đang học dở. Lúc đang dạy, bước hiện tại (câu đoán, bài giảng, câu kiểm tra còn chờ) để lần sau, cùng câu
 * trả lời của nó: ghi luôn thì câu kiểm tra đang chờ nằm trước mốc, câu trả lời nằm sau, và không bao giờ được tính vào mức
 * hiểu. Buổi đã sang tổng kết hay đã xong thì lấy hết.
 */
export function graphWindow(s: Pick<Session, "events" | "graphedThrough" | "phase" | "currentNodeId" | "completedNodeIds">): { start: number; end: number } {
  const start = (s.graphedThrough ? s.events.findIndex((e) => e.id === s.graphedThrough) : -1) + 1;
  let end = s.events.length;
  if (s.phase === "teach" && s.currentNodeId && !s.completedNodeIds.includes(s.currentNodeId)) {
    const first = s.events.findIndex((e, i) => i >= start && (e.type === "question" || e.type === "explanation") && e.nodeId === s.currentNodeId);
    if (first >= 0) end = first;
  }
  return { start, end: Math.max(start, end) };
}

/** Tên bước gia sư hẹn quay lại trả lời một câu hỏi để sau; null nếu chưa hẹn bước (hay bước không còn trong kế hoạch). */
export const returnStep = (s: Pick<Session, "plan">, q: Pick<OpenQuestion, "returnNodeId">): string | null =>
  s.plan?.nodes.find((n) => n.id === q.returnNodeId)?.title ?? null;
