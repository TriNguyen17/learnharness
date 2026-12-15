import { Check, FileText, Loader2, Network, Paperclip, X } from "lucide-react";
import { useRef, useState } from "react";
import { graphWindow, plainMath, returnStep, topoOrder } from "../../../../shared/plan";
import type { PlanNode, Session } from "../../../../shared/schemas";
import { KIND_LABEL, MAX_FILE_MB, MAX_MATERIALS_PER_SESSION, isMediaFile } from "../../../../shared/filetypes";
import { api } from "../../api";
import { useDropTarget, useUploader } from "../../drop";
import { transcribeMedia } from "../../media";
import { UploadQueue } from "../UploadQueue";
import { SourceList } from "../Sources";
import { cn } from "../../lib/cn";
import { InlineMarkdown } from "../Markdown";
import { SidePanel } from "./SidePanel";

type Status = "done" | "current" | "todo";

/**
 * Ghi phần đã học tới giờ vào đồ thị tri thức khi buổi còn đang dạy. Cuối buổi app vẫn tự ghi nốt phần còn lại.
 * Chỉ bấm được khi có bài giảng mới từ lần ghi trước và không có lượt nào đang chạy hay đang lỗi.
 */
function GraphSoFar({ s }: { s: Session }) {
  const [err, setErr] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  if (s.kind !== "learn" || (s.phase !== "teach" && s.phase !== "wrapup")) return null;
  // Cùng cửa sổ với server: chỉ các bước đã học xong; bước đang học dở ghi được khi xong.
  const w = graphWindow(s);
  const fresh = s.events.slice(w.start, w.end).filter((e) => e.type === "explanation").length;
  const inProgress = s.events.slice(w.end).some((e) => e.type === "explanation");
  const running = s.turn.status === "running" && s.turn.role === "extractor";
  return (
    <div className="mt-3 flex flex-col gap-1.5">
      <button type="button" disabled={!fresh || s.turn.status !== "idle" || asked}
        onClick={async () => { setAsked(true); setErr(null); try { await api.extract(s.id); } catch (e) { setErr((e as Error).message); } finally { setAsked(false); } }}
        className="flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-line-strong px-2 py-1.5 text-xs text-muted transition-colors hover:border-star/50 hover:text-text disabled:cursor-default disabled:opacity-50 disabled:hover:border-line-strong disabled:hover:text-muted">
        {running || asked ? <Loader2 className="size-3.5 animate-spin" /> : <Network className="size-3.5" />}
        {running ? "Đang rút mệnh đề phần đã học…" : "Ghi phần đã học vào đồ thị"}
      </button>
      <p className="text-[11px] text-faint">
        {fresh
          ? s.graphedThrough ? `${fresh} bài giảng mới chưa ghi.` : "Cuối buổi app tự ghi; bấm để ghi sớm các bước đã học xong và luyện ngay."
          : inProgress ? "Bước đang học sẽ ghi được khi bạn học xong bước đó." : s.graphedThrough ? "Đã ghi hết phần đã học." : "Cuối buổi app tự ghi vào đồ thị."}
      </p>
      {err && <p className="text-[11px] text-bad">{err}</p>}
    </div>
  );
}
const statusOf = (s: Session, id: string): Status => (s.completedNodeIds.includes(id) ? "done" : s.currentNodeId === id ? "current" : "todo");

/** Lộ trình vẽ thành chòm sao: hàng theo độ sâu phụ thuộc, nút đã học sáng, nút đang học vàng. */
export function PlanMap({ nodes, status }: { nodes: PlanNode[]; status: (id: string) => Status }) {
  const depth = new Map<string, number>();
  for (const id of topoOrder(nodes)) {
    const n = nodes.find((x) => x.id === id)!;
    depth.set(id, Math.max(0, ...n.dependsOn.map((d) => (depth.get(d) ?? 0) + 1)));
  }
  const rows: string[][] = [];
  for (const n of nodes) (rows[depth.get(n.id) ?? 0] ??= []).push(n.id);
  const W = 312, rowH = 58, pad = 22;
  const H = rows.length * rowH + pad;
  // label: số ký tự tối đa và nhãn nằm dưới hay trên chấm, để nhãn các nút cùng hàng không đè lên nhau.
  const pos = new Map<string, { x: number; y: number; chars: number; above: boolean }>();
  rows.forEach((row, r) => row.forEach((id, i) => {
    const jitter = ((id.charCodeAt(0) * 37 + id.length * 11) % 17) - 8;
    // Hàng một nút thì so le trái/phải để chuỗi tuần tự trông như chòm sao, không phải một cột thẳng.
    const zig = row.length === 1 ? (r % 2 === 0 ? -1 : 1) * Math.min(70, 18 + r * 14) : 0;
    // Nhãn so le trên/dưới thì mỗi nhãn có chỗ rộng gấp đôi khoảng cách giữa hai nút (khoảng 5,6px mỗi ký tự).
    const room = row.length === 1 ? W : ((row.length > 2 ? 2 : 1) * W) / (row.length + 1);
    pos.set(id, { x: ((i + 1) * W) / (row.length + 1) + jitter + zig, y: pad + r * rowH, chars: Math.max(8, Math.min(24, Math.floor((room - 10) / 5.6))), above: row.length > 2 && i % 2 === 1 });
  }));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Sơ đồ lộ trình">
      <defs>
        <radialGradient id="glow"><stop offset="0" stopColor="#d2a85b" stopOpacity=".55" /><stop offset="1" stopColor="#d2a85b" stopOpacity="0" /></radialGradient>
      </defs>
      {nodes.flatMap((n) => n.dependsOn.map((d) => {
        const a = pos.get(d), b = pos.get(n.id);
        if (!a || !b) return null;
        const lit = status(d) === "done" && status(n.id) !== "todo";
        return <line key={`${d}-${n.id}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={lit ? "#d2a85b" : "#2a2f39"} strokeOpacity={lit ? 0.6 : 1} strokeWidth={1} strokeDasharray={lit ? undefined : "3 4"} />;
      }))}
      {nodes.map((n) => {
        const p = pos.get(n.id)!, st = status(n.id);
        return (
          <g key={n.id}>
            <title>{`${plainMath(n.title)}\n${plainMath(n.summary)}`}</title>
            {st === "current" && <circle cx={p.x} cy={p.y} r={17} fill="url(#glow)" className="plan-glow" />}
            <circle cx={p.x} cy={p.y} r={st === "current" ? 6 : st === "done" ? 4.5 : 3.5} fill={st === "current" ? "#d2a85b" : st === "done" ? "#bfc4cd" : "#0d0f13"} className={st === "todo" ? "stroke-faint" : undefined} strokeWidth={1.2} />
            <text x={p.x} y={p.above ? p.y - 11 : p.y + 19} textAnchor="middle" fontSize="10.5" className={st === "todo" ? "fill-faint" : st === "current" ? "fill-bright" : "fill-muted"} fontFamily="Be Vietnam Pro, sans-serif">
              {(() => { const t = plainMath(n.title); return t.length > p.chars ? `${t.slice(0, p.chars - 1)}…` : t; })()}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Một mục của cột phải; mặc định thu gọn (chỉ lộ trình mở sẵn) để cột gọn như video. */
function Section({ title, children, open = false }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group border-b border-line px-4 py-3">
      <summary className="label-caption flex cursor-pointer list-none items-center gap-1.5 select-none hover:text-muted [&::-webkit-details-marker]:hidden">
        <span className="inline-block transition-transform group-open:rotate-90">›</span>{title}
      </summary>
      <div className="mt-2.5">{children}</div>
    </details>
  );
}

function MaterialsPanel({ s }: { s: Session }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const up = useUploader(async (f, report, signal) => {
    // Âm thanh/video: chép lời trên máy (vài phút) rồi mới thêm bản chép lời làm tài liệu.
    if (isMediaFile(f.name, f.type)) return api.addMaterialFromJob(s.id, await transcribeMedia(f, report, signal));
    if (f.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`Lớn hơn ${MAX_FILE_MB} MB.`);
    return api.addMaterial(s.id, f);
  });
  const closed = s.turn.status === "running" || s.phase === "done" || s.kind !== "learn";
  const room = MAX_MATERIALS_PER_SESSION - s.materials.length;
  const add = (files: File[]) => {
    setError(files.length > room ? `Buổi học nhận tối đa ${MAX_MATERIALS_PER_SESSION} tài liệu; bỏ qua ${files.length - room} file.` : null);
    up.add(files.slice(0, Math.max(0, room)));
  };
  // Thả file chỉ lấy số file còn chỗ: DropOverlay báo phần bỏ qua, không thì hai nơi báo hai con số khác nhau.
  useDropTarget(closed || room <= 0 ? null : { label: "Thả để thêm tài liệu vào buổi học này", owner: `session:${s.id}`, onFiles: add, limit: room });
  return (
    <Section title={`Tài liệu (${s.materials.length}/${MAX_MATERIALS_PER_SESSION})`}>
      {s.materials.length > 0 && (
        <ul className="mb-3 flex flex-col gap-1">
          {s.materials.map((m) => (
            <li key={m.id} className="group flex items-start gap-2 text-[13px]">
              <FileText className="mt-0.5 size-3.5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{m.name}</span>
                <span className="text-xs text-muted">{KIND_LABEL[m.kind]}, {m.chars.toLocaleString("vi-VN")} ký tự{m.truncated ? ", đã cắt bớt" : ""}</span>
              </span>
              {!closed && (
                <button type="button" aria-label={`Bỏ ${m.name}`} title="Bỏ tài liệu này"
                  onClick={async () => { try { await api.removeMaterial(s.id, m.id); } catch (e) { setError((e as Error).message); } }}
                  className="cursor-pointer rounded p-0.5 text-faint opacity-0 transition-opacity group-hover:opacity-100 hover:text-bad focus-visible:opacity-100">
                  <X className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <UploadQueue items={up.items} onDismiss={up.dismiss} onCancel={up.cancel} className="mb-2" />
      <button type="button" disabled={closed || room <= 0} onClick={() => input.current?.click()} className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-muted hover:text-text disabled:cursor-default disabled:opacity-40">
        {up.busy ? <Loader2 className="size-3.5 animate-spin" /> : <Paperclip className="size-3.5" />}
        Đính kèm hoặc thả file vào đây
      </button>
      <input ref={input} type="file" multiple hidden onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ""; }} />
      {error && <p className="mt-2 text-xs text-bad">{error}</p>}
    </Section>
  );
}

export function PlanPanel({ s }: { s: Session }) {
  const plan = s.plan;
  const open = s.openQuestions.filter((q) => q.status !== "answered");
  const order = plan ? topoOrder(plan.nodes) : [];
  return (
    <SidePanel label="lộ trình buổi học">
      {plan ? (
        <>
          <Section title="Bức tranh lớn"><p className="font-serif text-[14.5px] leading-relaxed text-text"><InlineMarkdown>{plan.bigPicture}</InlineMarkdown></p></Section>
          <Section title="Lộ trình" open>
            <div className="mb-3 flex items-center gap-3">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-raised"><div className="h-full rounded-full bg-star/80 transition-[width] duration-500" style={{ width: `${(s.completedNodeIds.length / Math.max(1, plan.nodes.length)) * 100}%` }} /></div>
              <span className="tabular text-xs text-muted">{s.completedNodeIds.length}/{plan.nodes.length}</span>
            </div>
            <PlanMap nodes={plan.nodes} status={(id) => statusOf(s, id)} />
            <ol className="mt-3 flex flex-col gap-1">
              {order.map((id, i) => {
                const n = plan.nodes.find((x) => x.id === id)!, st = statusOf(s, id);
                return (
                  <li key={id} className={cn("flex items-start gap-2.5 rounded-md px-2 py-1.5 text-[13px]", st === "current" && "bg-star-dim text-bright")}>
                    <span className={cn("tabular mt-px flex size-[18px] shrink-0 items-center justify-center rounded text-[10.5px]", st === "done" ? "bg-good/15 text-good" : st === "current" ? "bg-star text-void" : "border border-line-strong text-faint")}>
                      {st === "done" ? <Check className="size-3" /> : i + 1}
                    </span>
                    {(() => {
                      // Bước đã học hoặc đang học: bấm để cuộn tới bài giảng đầu tiên của bước đó.
                      const lecture = st === "todo" ? undefined : s.events.find((e) => e.type === "explanation" && e.nodeId === id)?.id;
                      const label = <span className={cn(st === "todo" && "text-muted", st === "done" && "text-muted line-through decoration-faint")} title={plainMath(n.summary)}><InlineMarkdown>{n.title}</InlineMarkdown></span>;
                      return lecture
                        ? <button type="button" className="cursor-pointer text-left hover:underline" onClick={() => document.getElementById(`ev-${lecture}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}>{label}</button>
                        : label;
                    })()}
                  </li>
                );
              })}
            </ol>
            <GraphSoFar s={s} />
          </Section>
          <Section title="Học cách học chủ đề này">
            <dl className="flex flex-col gap-2 text-sm">
              <div><dt className="text-xs text-muted">Vì sao học</dt><dd>{plan.metalearning.why}</dd></div>
              {plan.metalearning.concepts.length > 0 && <div><dt className="text-xs text-muted">Khái niệm cần hiểu</dt><dd><InlineMarkdown>{plan.metalearning.concepts.join("; ")}</InlineMarkdown></dd></div>}
              {plan.metalearning.facts.length > 0 && <div><dt className="text-xs text-muted">Điều cần nhớ</dt><dd><InlineMarkdown>{plan.metalearning.facts.join("; ")}</InlineMarkdown></dd></div>}
              {plan.metalearning.procedures.length > 0 && <div><dt className="text-xs text-muted">Kỹ năng cần luyện</dt><dd><InlineMarkdown>{plan.metalearning.procedures.join("; ")}</InlineMarkdown></dd></div>}
              <div><dt className="text-xs text-muted">Cách học</dt><dd>{plan.metalearning.how}</dd></div>
            </dl>
          </Section>
        </>
      ) : (
        <Section title="Lộ trình" open><p className="text-sm text-muted">{s.kind === "profile" ? "Buổi phỏng vấn không có lộ trình." : "Lộ trình sẽ hiện ở đây sau khi AI đo xong hiểu biết của bạn."}</p></Section>
      )}
      <Section title={`Câu hỏi đang mở (${open.length})`} open={open.length > 0}>
        {open.length ? (
          <ul className="flex flex-col gap-1.5 text-sm">{open.map((q) => <li key={q.id} className="flex gap-2"><span className="text-nebula">?</span><span className={cn(q.status === "parked" && "text-muted")}>{q.text}{q.status === "parked" ? ` (để sau${returnStep(s, q) ? `, trả lời ở bước "${returnStep(s, q)}"` : ""})` : ""}</span></li>)}</ul>
        ) : <p className="text-sm text-muted">Có thắc mắc thì ghi vào ô "Câu hỏi của tôi", AI sẽ trả lời khi tới đúng chỗ.</p>}
      </Section>
      {s.kind === "learn" && <MaterialsPanel s={s} />}
      {s.kind === "learn" && <Section title="Nguồn đáng đọc"><SourceList sources={s.sources} onSearch={() => api.research(s.id)} compact background={!!s.researchStartedAt} /></Section>}
    </SidePanel>
  );
}
