import { BookOpen, CornerDownLeft, FolderOpen, Layers3, LayoutDashboard, Library, Network, Plus, RotateCcw, Search, Settings2, UserRound } from "lucide-react";
import type { Claim } from "../../../shared/graph";
import { api } from "../api";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fold } from "../../../shared/subjects";
import { PHASE } from "../labels";
import { useLibrary } from "../library";
import { cn } from "../lib/cn";
import { go } from "../router";
import { SubjectDot } from "./SubjectDialog";

type Item = { id: string; group: string; label: string; hint?: string; icon: ReactNode; to: string; keys: string };

/** Mở ô tìm nhanh từ nơi khác (nút ở thanh bên). */
export const openSearch = () => window.dispatchEvent(new Event("lh:search"));

/** Ô tìm nhanh (Ctrl+F): trang, môn học, buổi học; gõ không dấu vẫn tìm được. */
export function CommandPalette() {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const { sessions, subjects } = useLibrary(open);
  const [claims, setClaims] = useState<Claim[]>([]);
  useEffect(() => { if (open) api.graph().then((g) => setClaims(g.claims)).catch(() => {}); }, [open]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Ctrl+F như người dùng đã chọn; Ctrl+K là phím quen thuộc của các app khác, dùng được cả hai.
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "f" || e.key.toLowerCase() === "k")) { e.preventDefault(); setOpen((o) => !o); }
    };
    const show = () => setOpen(true);
    window.addEventListener("keydown", key);
    window.addEventListener("lh:search", show);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("lh:search", show); };
  }, []);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { setQ(""); setActive(0); d.showModal(); }
    else if (!open && d.open) d.close();
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const byId = new Map(subjects.map((s) => [s.id, s]));
    const pages: Item[] = [
      { id: "p-new", group: "Đi tới", label: "Buổi học mới", icon: <Plus />, to: "/", keys: "buoi hoc moi tao" },
      { id: "p-home", group: "Đi tới", label: "Tổng quan", icon: <LayoutDashboard />, to: "/", keys: "tong quan trang chu" },
      { id: "p-subjects", group: "Đi tới", label: "Môn học", icon: <Library />, to: "/subjects", keys: "mon hoc" },
      { id: "p-graph", group: "Đi tới", label: "Đồ thị tri thức", icon: <Network />, to: "/graph", keys: "do thi tri thuc menh de" },
      { id: "p-cards", group: "Đi tới", label: "Thẻ ôn", icon: <Layers3 />, to: "/cards", keys: "the on flashcard fsrs" },
      { id: "p-review", group: "Đi tới", label: "Ôn thẻ đến hạn", icon: <Layers3 />, to: "/review", keys: "on the den han review" },
      { id: "p-profile", group: "Đi tới", label: "Hồ sơ học", icon: <UserRound />, to: "/profile", keys: "ho so" },
      { id: "p-settings", group: "Đi tới", label: "Cài đặt", icon: <Settings2 />, to: "/settings", keys: "cai dat model" },
    ];
    const subs: Item[] = subjects.map((s) => ({
      id: `m-${s.id}`, group: "Môn học", label: s.name, hint: s.field || undefined, icon: <SubjectDot color={s.color} className="mx-1" />, to: `/m/${s.id}`, keys: fold(`${s.name} ${s.field}`),
    }));
    const sess: Item[] = sessions.map((s) => {
      const sub = s.subjectId ? byId.get(s.subjectId) : undefined;
      return {
        id: `s-${s.id}`, group: "Buổi học", label: s.title, hint: [sub?.name, PHASE[s.phase]].filter(Boolean).join(", "),
        icon: s.reviewOf ? <RotateCcw /> : s.kind === "profile" ? <UserRound /> : <BookOpen />, to: `/s/${s.id}`, keys: fold(`${s.title} ${sub?.name ?? ""} ${sub?.field ?? ""}`),
      };
    });
    const know: Item[] = claims.map((c) => ({
      id: `c-${c.id}`, group: "Mệnh đề trong đồ thị", label: c.text.replace(/\$/g, ""), hint: c.subjectId ? byId.get(c.subjectId)?.name : undefined,
      icon: <Network />, to: `/graph?c=${c.id}`, keys: fold(c.text),
    }));
    const words = fold(q).split(/\s+/).filter(Boolean);
    const hit = (i: Item) => words.every((w) => i.keys.includes(w) || fold(i.label).includes(w));
    if (!words.length) return [...pages.slice(0, 3), ...subs.slice(0, 6), ...sess.slice(0, 6)];
    return [...pages.filter(hit), ...subs.filter(hit), ...sess.filter(hit).slice(0, 12), ...know.filter(hit).slice(0, 8)];
  }, [q, sessions, subjects, claims]);

  const pick = (i: Item | undefined) => {
    if (!i) return;
    setOpen(false);
    go(i.to);
    if (i.id === "p-new") setTimeout(() => document.getElementById("goal")?.focus(), 80);
  };

  let last = "";
  return (
    <dialog
      ref={ref}
      onClose={() => setOpen(false)}
      onClick={(e) => { if (e.target === ref.current) setOpen(false); }}
      className="mx-auto mt-[12vh] w-[620px] rounded-xl border border-line-strong bg-surface p-0 text-text shadow-[0_30px_80px_-20px_#000] backdrop:bg-black/60 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-4 shrink-0 text-faint" />
        <input
          autoFocus
          value={q}
          onChange={(e) => { setQ(e.target.value); setActive(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
            if (e.key === "Enter") { e.preventDefault(); pick(items[active]); }
          }}
          aria-label="Tìm môn học, buổi học"
          placeholder="Tìm môn học, buổi học… (gõ không dấu cũng được)"
          className="h-12 flex-1 bg-transparent text-[14.5px] text-bright placeholder:text-faint focus:outline-none focus-visible:outline-none"
        />
        <kbd className="tabular rounded border border-line-strong px-1.5 py-0.5 text-[11px] text-muted">Esc</kbd>
      </div>
      <ul role="listbox" className="max-h-[420px] overflow-y-auto p-2">
        {items.length === 0 && <li className="px-3 py-8 text-center text-[13px] text-muted">Không tìm thấy "{q}".</li>}
        {items.map((i, n) => {
          const head = i.group !== last ? i.group : null;
          last = i.group;
          return (
            <li key={i.id} role="option" aria-selected={n === active} ref={n === active ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}>
              {head && <p className="px-3 pt-2.5 pb-1 text-xs text-faint">{head}</p>}
              <button type="button" onMouseMove={() => setActive(n)} onClick={() => pick(i)}
                className={cn("flex h-9 w-full cursor-pointer items-center gap-3 rounded-md px-3 text-left text-[13.5px] [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-faint", n === active ? "bg-raised text-bright" : "text-text")}>
                {i.icon}
                <span className="min-w-0 flex-1 truncate">{i.label}</span>
                {i.hint && <span className="max-w-[40%] truncate text-xs text-muted">{i.hint}</span>}
                {n === active && <CornerDownLeft className="!text-muted" />}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center gap-4 border-t border-line px-4 py-2 text-[11px] text-faint">
        <span><FolderOpen className="mr-1 inline size-3" />Enter để mở</span><span>↑ ↓ để chọn</span><span className="ml-auto">Ctrl F để mở lại</span>
      </div>
    </dialog>
  );
}
