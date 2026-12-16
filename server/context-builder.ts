// Dựng các mục ngữ cảnh cho prompt của từng lượt AI: tài liệu, trí nhớ theo môn, lộ trình dài hạn, nguồn đã kiểm,
// mệnh đề đang luyện, kiến thức cũ liên quan. Chỉ đọc dữ liệu, không ghi; tách khỏi orchestrator cho gọn.
import { claimLine, relatedClaims, type GraphData } from "../shared/graph";
import type { MaterialMeta, Session, Source } from "../shared/schemas";
import { formatSubjectMemory } from "./agents/context";
import { roadmapSection } from "./curriculum";
import type { Exporter } from "./orchestrator";
import type { GraphStore } from "./store/graph";
import { loadMaterialTexts } from "./store/materials";
import { subjectOwner, type SubjectStore } from "./store/subjects";

export class ContextBuilder {
  constructor(private readonly d: { dir: string; subjects: SubjectStore; graph: GraphStore; exporter: Exporter | null }) {}

  async sessionNotes(): Promise<Record<string, string>> {
    return (await this.d.exporter?.sessionNotes?.().catch(() => ({}))) ?? {};
  }

  /** Tài liệu của buổi cộng kho tài liệu của môn chứa buổi đó. */
  async materialsFor(s: Session): Promise<{ meta: MaterialMeta; text: string }[]> {
    const own = await loadMaterialTexts(this.d.dir, s.id, s.materials);
    if (s.kind === "profile") return own;
    const subjects = this.d.subjects;
    const [file, subjectOf] = await Promise.all([subjects.load(), subjects.resolver()]);
    const sub = file.subjects.find((x) => x.id === subjectOf(s));
    return sub?.materials.length ? [...own, ...(await loadMaterialTexts(this.d.dir, subjectOwner(sub.id), sub.materials))] : own;
  }

  /** Trí nhớ theo môn: các buổi khác cùng môn, bỏ buổi này và buổi gốc (buổi gốc đã có mục riêng). */
  async memoryFor(s: Session, all: Session[]): Promise<string | null> {
    if (s.kind !== "learn") return null;
    const subjects = this.d.subjects;
    const [file, subjectOf, graph] = await Promise.all([subjects.load(), subjects.resolver(), this.d.graph.load()]);
    const id = subjectOf(s);
    const sub = id ? file.subjects.find((x) => x.id === id) : undefined;
    const peers = sub ? all.filter((x) => x.kind === "learn" && x.id !== s.id && x.id !== s.reviewOf && subjectOf(x) === id) : [];
    // Mệnh đề liên quan trong đồ thị, kể cả của môn khác: buổi mới nối được với kiến thức cũ.
    const related = relatedClaims(graph, `${s.goal} ${s.context}`, id, 15).filter((c) => !c.sources.some((x) => x.sessionId === s.id));
    const graphPart = related.length
      ? `# Đồ thị tri thức liên quan\nMệnh đề người học đã học ở các buổi trước, kèm mức hiểu theo câu kiểm tra.\n${related.map((c) => claimLine(c)).join("\n")}`
      : "";
    const parts = [sub ? formatSubjectMemory(sub, peers, await this.sessionNotes()) : null, graphPart].filter(Boolean);
    return parts.length ? parts.join("\n\n") : null;
  }

  /** Vị trí của buổi trong lộ trình dài hạn của môn (nếu buổi được mở từ lộ trình). */
  async roadmapFor(s: Session, all: Session[]): Promise<string | null> {
    if (!s.roadmapItemId) return null;
    const [file, subjectOf] = await Promise.all([this.d.subjects.load(), this.d.subjects.resolver()]);
    const rm = file.subjects.find((x) => x.id === subjectOf(s))?.roadmap;
    // Mục phải còn trỏ tới đúng buổi này: buổi đã chuyển sang môn khác có mục cùng id, hay lộ trình lập lại cho mục đó nội dung
    // khác, thì buổi không còn ở vị trí đó.
    return rm && rm.items.some((x) => x.id === s.roadmapItemId && x.sessionId === s.id) ? roadmapSection(rm, s.roadmapItemId, new Map(all.map((x) => [x.id, x.phase]))) : null;
  }

  /** Nguồn đã kiểm của buổi và của môn (bỏ link chết), để AI trích dẫn. */
  async sourcesFor(s: Session): Promise<Source[]> {
    const [file, subjectOf] = await Promise.all([this.d.subjects.load(), this.d.subjects.resolver()]);
    const sub = file.subjects.find((x) => x.id === subjectOf(s));
    return [...s.sources, ...(sub?.sources ?? [])].filter((x) => x.link !== "dead").slice(0, 8);
  }

  /** Mệnh đề đang luyện và tiền đề trực tiếp của chúng. */
  async practiceFor(s: Session): Promise<{ claims: GraphData["claims"]; premises: GraphData["claims"] }> {
    const g = await this.d.graph.load();
    const ids = new Set(s.practice?.claimIds ?? []);
    const pre = new Set(g.edges.filter((e) => ids.has(e.to) && !ids.has(e.from)).map((e) => e.from));
    return { claims: g.claims.filter((c) => ids.has(c.id)), premises: g.claims.filter((c) => pre.has(c.id)).slice(0, 15) };
  }

  /** Mệnh đề cũ gần với nút đang giảng (không tính mệnh đề của chính buổi này), để teacher nối bài với điều đã biết. */
  async priorFor(s: Session): Promise<GraphData["claims"]> {
    const [graph, subjectOf] = await Promise.all([this.d.graph.load(), this.d.subjects.resolver()]);
    const node = s.plan?.nodes.find((n) => n.id === s.currentNodeId);
    const query = node ? `${node.title} ${node.summary}` : s.goal;
    return relatedClaims(graph, query, subjectOf(s), 16).filter((c) => !c.sources.some((x) => x.sessionId === s.id)).slice(0, 8);
  }

  /** Mệnh đề cũ gần với buổi này, để extractor nối vào thay vì tạo trùng. */
  async relatedFor(s: Session): Promise<GraphData["claims"]> {
    const [graph, subjectOf] = await Promise.all([this.d.graph.load(), this.d.subjects.resolver()]);
    const steps = s.events.filter((e) => e.type === "explanation").map((e) => (e.type === "explanation" ? e.stepSummary : "")).join(" ");
    const query = `${s.goal} ${(s.plan?.nodes ?? []).map((n) => n.title).join(" ")} ${steps}`;
    // Buổi ôn: mệnh đề của buổi gốc đứng đầu, để extractor gộp vào chúng thay vì tạo mệnh đề trùng.
    // Đã rút một phần giữa buổi: mệnh đề đã ghi của chính buổi này cũng đứng đầu, để lần rút sau nối vào thay vì ghi lại.
    const fromRoot = graph.claims.filter((c) => c.sources.some((x) => (s.reviewOf && x.sessionId === s.reviewOf) || (s.graphedThrough && x.sessionId === s.id)));
    const seen = new Set(fromRoot.map((c) => c.id));
    // Không cắt mệnh đề của chính buổi (và buổi gốc): extractor dựa vào danh sách này để biết bước nào đã có mệnh đề, thiếu
    // một mệnh đề là bị bắt ghi lại thành mệnh đề trùng. Chỉ cắt phần mệnh đề liên quan khác.
    return [...fromRoot, ...relatedClaims(graph, query, subjectOf(s), 60).filter((c) => !seen.has(c.id)).slice(0, Math.max(0, 60 - fromRoot.length))];
  }
}
