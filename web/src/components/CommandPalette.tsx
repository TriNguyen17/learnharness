import { BookOpen, Layers3, LayoutDashboard, Library, Network, Plus, RotateCcw, Settings2, UserRound } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Claim } from "../../../shared/graph";
import { fold } from "../../../shared/subjects";
import { api } from "@/api";
import { SubjectDot } from "@/components/SubjectDialog";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PHASE } from "@/labels";
import { useLibrary } from "@/library";
import { go } from "@/router";

type Item = { id: string; group: string; label: string; hint?: string; icon: ReactNode; to: string; keys: string };

/** Mở ô tìm nhanh từ nơi khác (nút ở thanh bên). */
export const openSearch = () => window.dispatchEvent(new Event("lh:search"));

/**
 * Ô tìm nhanh (Ctrl+K hoặc Ctrl+F): trang, môn học, buổi học, mệnh đề; gõ không dấu vẫn tìm được.
 * cmdk lo bàn phím và chọn mục; việc lọc do app làm (bỏ dấu, giới hạn số mục mỗi nhóm), nên tắt bộ lọc của cmdk.
 */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const { sessions, subjects } = useLibrary(open);
  const [claims, setClaims] = useState<Claim[]>([]);
  useEffect(() => { if (open) api.graph().then((g) => setClaims(g.claims)).catch(() => {}); }, [open]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "f" || e.key.toLowerCase() === "k")) { e.preventDefault(); setOpen((o) => !o); }
    };
    const show = () => setOpen(true);
    window.addEventListener("keydown", key);
    window.addEventListener("lh:search", show);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("lh:search", show); };
  }, []);
  useEffect(() => { if (open) setQ(""); }, [open]);

  const groups = useMemo(() => {
    const byId = new Map(subjects.map((s) => [s.id, s]));
    const pages: Item[] = [
      { id: "p-new", group: "Đi tới", label: "Buổi học mới", icon: <Plus />, to: "/", keys: "buoi hoc moi tao" },
      { id: "p-graph", group: "Đi tới", label: "Đồ thị tri thức", icon: <Network />, to: "/", keys: "do thi tri thuc menh de trang chu" },
      { id: "p-overview", group: "Đi tới", label: "Tổng quan", icon: <LayoutDashboard />, to: "/overview", keys: "tong quan on hom nay thong ke" },
      { id: "p-subjects", group: "Đi tới", label: "Môn học", icon: <Library />, to: "/subjects", keys: "mon hoc" },
      { id: "p-cards", group: "Đi tới", label: "Thẻ ôn", icon: <Layers3 />, to: "/cards", keys: "the on flashcard fsrs" },
      { id: "p-review", group: "Đi tới", label: "Ôn thẻ đến hạn", icon: <Layers3 />, to: "/review", keys: "on the den han review" },
      { id: "p-profile", group: "Đi tới", label: "Hồ sơ học", icon: <UserRound />, to: "/profile", keys: "ho so" },
      { id: "p-settings", group: "Đi tới", label: "Cài đặt", icon: <Settings2 />, to: "/settings", keys: "cai dat model prompt" },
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
    const list = words.length
      ? [...pages.filter(hit), ...subs.filter(hit), ...sess.filter(hit).slice(0, 12), ...know.filter(hit).slice(0, 8)]
      : [...pages.slice(0, 4), ...subs.slice(0, 6), ...sess.slice(0, 6)];
    const out = new Map<string, Item[]>();
    for (const i of list) out.set(i.group, [...(out.get(i.group) ?? []), i]);
    return [...out.entries()];
  }, [q, sessions, subjects, claims]);

  const pick = (i: Item) => {
    setOpen(false);
    go(i.to);
    if (i.id === "p-new") setTimeout(() => document.getElementById("goal")?.focus(), 80);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent showCloseButton={false} className="top-[14vh] max-w-[620px] translate-y-0 gap-0 overflow-hidden border-line-strong bg-surface p-0 sm:max-w-[620px]">
        <DialogTitle className="sr-only">Tìm nhanh</DialogTitle>
        <DialogDescription className="sr-only">Gõ để tìm trang, môn học, buổi học hoặc mệnh đề; gõ không dấu cũng được.</DialogDescription>
        <Command shouldFilter={false} className="bg-transparent">
          <CommandInput value={q} onValueChange={setQ} placeholder="Tìm môn học, buổi học, mệnh đề… (gõ không dấu cũng được)" className="h-12 text-[14px] focus-visible:outline-none" />
          <CommandList className="max-h-[420px]">
            <CommandEmpty className="py-8 text-center text-[13px] text-muted">Không tìm thấy "{q}".</CommandEmpty>
            {groups.map(([group, items]) => (
              <CommandGroup key={group} heading={group} className="[&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10.5px] [&_[cmdk-group-heading]]:tracking-[0.08em] [&_[cmdk-group-heading]]:text-faint [&_[cmdk-group-heading]]:uppercase">
                {items.map((i) => (
                  <CommandItem key={i.id} value={i.id} onSelect={() => pick(i)} className="h-9 gap-3 text-[13px] text-text data-[selected=true]:bg-raised data-[selected=true]:text-bright [&_svg]:text-faint">
                    {i.icon}
                    <span className="min-w-0 flex-1 truncate">{i.label}</span>
                    {i.hint && <span className="max-w-[40%] truncate text-xs text-muted">{i.hint}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
          <div className="flex items-center gap-4 border-t border-line px-4 py-2 font-mono text-[10.5px] text-faint">
            <span>↵ mở</span><span>↑ ↓ chọn</span><span className="ml-auto">Esc đóng · Ctrl K mở lại</span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
