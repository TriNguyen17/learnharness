import { ChevronDown, ChevronRight, Folder, NotebookPen } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { inferencesOf, type Claim, type Edge } from "../../../shared/graph";
import { clusterLabel, clustersOf } from "../graphView";
import { cn } from "../lib/cn";
import { InlineMarkdown } from "./Markdown";

/** Một dòng của danh sách: bước suy luận (các tiền đề ⟹ kết luận) hoặc mệnh đề chưa nối với gì. */
type Row = { id: string; premises: Claim[]; conclusion: Claim };
type Group = { key: string; label: string; isNote: boolean; rows: Row[] };

/** Gom bước suy luận theo buổi học/ghi chú của kết luận; một bước có thể nằm ở nhiều buổi. */
export function chainGroups(claims: Claim[], edges: Edge[], sessionTitles: Map<string, string>): Group[] {
  const byId = new Map(claims.map((c) => [c.id, c]));
  const rows: Row[] = [];
  const used = new Set<string>();
  for (const x of inferencesOf(edges)) {
    const conclusion = byId.get(x.conclusion);
    const premises = x.premises.map((p) => byId.get(p)).filter((c): c is Claim => !!c);
    if (!conclusion || premises.length !== x.premises.length) continue;
    rows.push({ id: x.id, premises, conclusion });
    used.add(conclusion.id);
    for (const p of premises) used.add(p.id);
  }
  for (const c of claims) if (!used.has(c.id)) rows.push({ id: `one:${c.id}`, premises: [], conclusion: c });
  const groups = new Map<string, Group>();
  for (const r of rows) {
    const keys = clustersOf(r.conclusion);
    for (const k of keys.length ? keys : ["_"]) {
      const g = groups.get(k) ?? { key: k, label: k === "_" ? "Không rõ nguồn" : clusterLabel(k, sessionTitles), isNote: k.startsWith("n:"), rows: [] };
      g.rows.push(r);
      groups.set(k, g);
    }
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, "vi"));
}

const ids = (r: Row) => [...r.premises.map((p) => p.id), r.conclusion.id];
const short = (t: string, n = 48) => {
  const s = t.replace(/\$/g, "");
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

function Tick({ state, onChange, label }: { state: "on" | "off" | "some"; onChange: () => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = state === "some"; }, [state]);
  return <input ref={ref} type="checkbox" aria-label={label} checked={state === "on"} onChange={onChange} onClick={(e) => e.stopPropagation()} className="size-3.5 shrink-0 cursor-pointer accent-[#d2a85b]" />;
}

/** Danh sách "chuỗi suy luận" theo buổi học: mỗi dòng A ∧ B ⟹ C, mở ra thấy câu đầy đủ; tick để chọn mệnh đề đem luyện. */
export function ChainList({ claims, edges, outside, sessionTitles, picked, setPicked, onOpen }: {
  claims: Claim[]; edges: Edge[]; sessionTitles: Map<string, string>;
  /** Tiền đề thuộc môn khác (đang lọc theo môn): ghi "ngoài môn" cạnh câu. */
  outside?: Set<string>;
  picked: Set<string>; setPicked: (s: Set<string>) => void; onOpen: (id: string) => void;
}) {
  const groups = useMemo(() => chainGroups(claims, edges, sessionTitles), [claims, edges, sessionTitles]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [openRow, setOpenRow] = useState<Set<string>>(new Set());
  const flip = (s: Set<string>, k: string) => {
    const n = new Set(s);
    if (n.has(k)) n.delete(k); else n.add(k);
    return n;
  };
  const stateOf = (xs: string[]): "on" | "off" | "some" => {
    const n = xs.filter((x) => picked.has(x)).length;
    return n === 0 ? "off" : n === xs.length ? "on" : "some";
  };
  const toggle = (xs: string[]) => {
    const n = new Set(picked);
    if (stateOf(xs) === "on") for (const x of xs) n.delete(x);
    else for (const x of xs) n.add(x);
    setPicked(n);
  };
  if (!groups.length) return <p className="p-8 text-sm text-muted">Chưa có chuỗi suy luận nào.</p>;
  return (
    <div className="h-full overflow-y-auto px-6 py-4 font-mono text-[12.5px]">
      {groups.map((g) => {
        const all = [...new Set(g.rows.flatMap(ids))];
        const isOpen = open.has(g.key);
        return (
          <div key={g.key} className="border-b border-line/60 py-1">
            <div role="button" tabIndex={0} onClick={() => setOpen(flip(open, g.key))} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(flip(open, g.key)); } }}
              className="flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 text-text hover:bg-raised">
              <Tick state={stateOf(all)} onChange={() => toggle(all)} label={`Chọn mọi mệnh đề của ${g.label}`} />
              {isOpen ? <ChevronDown className="size-3.5 text-faint" /> : <ChevronRight className="size-3.5 text-faint" />}
              {g.isNote ? <NotebookPen className="size-3.5 text-faint" /> : <Folder className="size-3.5 text-faint" />}
              <span className="truncate">{g.label}</span>
              <span className="ml-auto text-[11px] text-faint">{g.rows.length}</span>
            </div>
            {isOpen && (
              <ul className="mb-2 ml-6 flex flex-col">
                {g.rows.map((r) => {
                  const rk = `${g.key}|${r.id}`;
                  const rowOpen = openRow.has(rk);
                  return (
                    <li key={rk}>
                      <div role="button" tabIndex={0} onClick={() => setOpenRow(flip(openRow, rk))} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpenRow(flip(openRow, rk)); } }}
                        className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-raised">
                        <Tick state={stateOf(ids(r))} onChange={() => toggle(ids(r))} label="Chọn bước suy luận này" />
                        {rowOpen ? <ChevronDown className="size-3 shrink-0 text-faint" /> : <ChevronRight className="size-3 shrink-0 text-faint" />}
                        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          {r.premises.map((p, i) => (
                            <span key={p.id} className="flex items-center gap-1.5">
                              {i > 0 && <span className="text-star">∧</span>}
                              <span className={cn("rounded border border-line px-1.5 py-0.5", outside?.has(p.id) ? "text-muted" : "text-text")}>
                                {short(p.text)}{outside?.has(p.id) && <span className="ml-1 text-faint">(ngoài môn)</span>}
                              </span>
                            </span>
                          ))}
                          {r.premises.length > 0 && <span className="text-star">⟹</span>}
                          <span className="rounded border border-line-strong px-1.5 py-0.5 text-bright">{short(r.conclusion.text)}</span>
                        </span>
                      </div>
                      {rowOpen && (
                        <ul className="mb-1.5 ml-9 flex flex-col gap-1 font-sans text-[13px]">
                          {[...r.premises, r.conclusion].map((c, i) => (
                            <li key={c.id} className="flex items-start gap-2">
                              <span className="mt-0.5 w-14 shrink-0 text-[11px] text-faint">{i < r.premises.length ? "tiền đề" : r.premises.length ? "kết luận" : ""}</span>
                              <button type="button" onClick={() => onOpen(c.id)} className={cn("cursor-pointer text-left text-muted hover:text-text")}>
                                <InlineMarkdown>{c.text}</InlineMarkdown>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
