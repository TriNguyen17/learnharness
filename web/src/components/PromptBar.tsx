import { motion } from "motion/react";
import { AlertCircle, Check, ChevronDown, CornerDownLeft, Film, FileText, Library, Loader2, Paperclip, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { GoalType, Session, SessionModel } from "../../../shared/schemas";
import { api } from "@/api";
import { ErrorNote } from "@/components/ErrorNote";
import { BorderBeam } from "@/components/magicui/border-beam";
import { ModelPills } from "@/components/ModelPills";
import { ProfileBanner } from "@/components/ProfileBanner";
import { MicButton } from "@/components/session/Voice";
import { SubjectDialog, SubjectDot } from "@/components/SubjectDialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useDropTarget, usePending } from "@/drop";
import { GOAL_TYPE } from "@/labels";
import { libraryChanged, useLibrary } from "@/library";
import { cn } from "@/lib/cn";
import { useStoredState } from "@/lib/stored";
import { useNewSession } from "@/newSession";
import { promptAction } from "@/promptBar";
import { go } from "@/router";
import { MAX_OWN_PROBLEM, MAX_PRACTICE_FOCUS } from "../../../shared/practice";

type Mode = "learn" | "practice";
const PILL = "flex h-6 cursor-pointer items-center gap-1 rounded-md border border-line px-2 font-mono text-[11px] text-muted transition-colors hover:border-line-strong hover:text-text [&_svg]:size-3";

/**
 * Thanh nhập nổi ở giữa cạnh dưới màn đồ thị (như video): Học thì chữ là mục tiêu buổi học mới (kèm kiểu mục tiêu, môn,
 * bối cảnh, tài liệu); Luyện thì chữ là trọng tâm cho các mệnh đề đang chọn, hoặc đề bài của bạn, hoặc để trống để luyện chỗ yếu.
 */
export function PromptBar({ picked, onClearPicked, initialSubject, rightInset = 0 }: {
  picked: string[]; onClearPicked: () => void; initialSubject: string | null;
  /** Bề rộng bị khung bên phải che (khung chi tiết mệnh đề): thanh căn giữa trong phần còn lại để không đè lên khung đó. */
  rightInset?: number;
}) {
  const { sessions, subjects } = useLibrary();
  const ns = useNewSession();
  const [mode, setMode] = useState<Mode>("learn");
  // Lưu theo tab: lỡ sang trang khác rồi quay lại vẫn còn điều đang định học.
  const [text, setText, clearText] = useStoredState("lh.draft.prompt", "");
  const [goalType, setGoalType] = useState<GoalType>("deep");
  const [subjectId, setSubjectId] = useState<string | null>(initialSubject);
  // ?m= chỉ chọn sẵn môn; rời địa chỉ có ?m= (bấm một mệnh đề trên đồ thị) không xóa môn bạn đã có.
  useEffect(() => { if (initialSubject) setSubjectId(initialSubject); }, [initialSubject]);
  const [context, setContext] = useState("");
  const [showContext, setShowContext] = useState(false);
  const [model, setModel] = useState<SessionModel | null>(null);
  const [busy, setBusy] = useState(false);
  const [creatingSubject, setCreatingSubject] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // Đang chọn mệnh đề trên đồ thị thì chuyển sang Luyện: chữ trong ô thành trọng tâm của buổi luyện.
  // Chỉ chạy khi chuyển từ chưa chọn sang có chọn (hay ngược lại), không chạy mỗi lần thêm một mệnh đề.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (picked.length) setMode("practice"); }, [picked.length > 0]);

  const [hasProfile, setHasProfile] = useState(true);
  const [skipped, setSkipped] = useState(() => localStorage.getItem("lh.skipProfile") === "1");
  useEffect(() => { api.profile().then((p) => setHasProfile(p.profile !== null)).catch(() => {}); }, []);
  const interviewing = sessions.some((x) => x.kind === "profile" && x.phase !== "done");

  // File chỉ đi theo buổi học: thả (hay file chờ từ trang khác) lúc đang ở Luyện thì chuyển sang Học, để file được gửi và hiện rõ.
  const attach = (files: File[]) => { setMode("learn"); return ns.addFiles(files); };
  useDropTarget({ label: mode === "learn" ? "Thả để đính vào buổi học mới" : "Thả để đính vào buổi học mới (chuyển sang Học)", owner: `new-session:${ns.draft}:${subjectId ?? ""}`, onFiles: attach, limit: ns.room });
  usePending(attach);

  const subject = subjects.find((s) => s.id === subjectId) ?? null;
  const placeholder = mode === "learn" ? "Bạn muốn học gì?"
    : picked.length ? `Trọng tâm cho ${picked.length} mệnh đề đã chọn (không bắt buộc)` : "Dán đề bài của bạn, hoặc để trống để luyện chỗ yếu";

  const submit = async () => {
    if (busy) return;
    const a = promptAction(mode, text, picked);
    if (a.kind === "empty") return ns.setError("Hãy nhập điều bạn muốn học.");
    if (a.kind === "too_long") return ns.setError(`Trọng tâm dài tối đa ${a.max} ký tự (đang ${text.trim().length}).`);
    if (a.kind === "too_many") return ns.setError(`Mỗi lần luyện tối đa ${a.max} mệnh đề (đang chọn ${picked.length}): bỏ bớt lựa chọn.`);
    setBusy(true);
    try {
      let s: Session | null;
      if (a.kind === "learn") s = await ns.create({ goal: a.goal, context, goalType, subjectId, model });
      else if (a.kind === "practice_picked") s = await api.practice({ claimIds: a.claimIds, ...(a.focus ? { focus: a.focus } : {}), model });
      else if (a.kind === "practice_own") s = await api.practice({ ownProblem: a.ownProblem, model });
      else s = await api.practice({ model });
      if (s) {
        // Xóa thanh nhập ngay, để quay lại màn chính (kể cả khi màn này không bị dựng lại) không còn chữ cũ hay trạng thái bận.
        clearText();
        setContext("");
        ns.reset();
        if (a.kind === "practice_picked") onClearPicked();
        setBusy(false);
        libraryChanged();
        go(`/s/${s.id}`);
        return;
      }
    } catch (e) {
      ns.setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-6 z-20 flex justify-center px-6" style={rightInset ? { paddingRight: rightInset } : undefined}>
      <div className="pointer-events-auto flex w-[640px] max-w-full flex-col gap-2">
        {!hasProfile && !interviewing && !skipped && (
          <ProfileBanner onSkip={() => { localStorage.setItem("lh.skipProfile", "1"); setSkipped(true); }} />
        )}
        {(picked.length > 0 || (mode === "learn" && (ns.files.length > 0 || ns.media.length > 0))) && (
          <ul className="flex flex-wrap gap-1.5" aria-live="polite">
            {picked.length > 0 && (
              <li className="flex items-center gap-1.5 rounded-md border border-nebula/40 bg-surface/90 py-0.5 pr-1 pl-2 font-mono text-[11px] text-nebula backdrop-blur-md">
                {picked.length} mệnh đề
                <button type="button" aria-label="Bỏ chọn mệnh đề" onClick={onClearPicked} className="cursor-pointer rounded p-0.5 hover:text-bright"><X className="size-3" /></button>
              </li>
            )}
            {mode === "learn" && ns.media.map((m) => (
              <li key={m.key} className={cn("flex max-w-[300px] items-center gap-1.5 rounded-md border bg-surface/90 py-0.5 pr-1 pl-2 text-[11.5px] backdrop-blur-md", m.error ? "border-bad/40" : "border-line-strong")}>
                {m.error ? <AlertCircle className="size-3 shrink-0 text-bad" /> : m.jobId ? <Check className="size-3 shrink-0 text-good" /> : <Loader2 className="size-3 shrink-0 animate-spin text-star" />}
                <Film className="size-3 shrink-0 text-muted" />
                <span className="min-w-0 truncate" title={m.error ?? m.label}>{m.file.name}</span>
                <button type="button" aria-label={`Bỏ ${m.file.name}`} onClick={() => ns.removeMedia(m.key)} className="cursor-pointer rounded p-0.5 text-muted hover:text-text"><X className="size-3" /></button>
              </li>
            ))}
            {mode === "learn" && ns.files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex max-w-[260px] items-center gap-1.5 rounded-md border border-line-strong bg-surface/90 py-0.5 pr-1 pl-2 text-[11.5px] backdrop-blur-md">
                <FileText className="size-3 shrink-0 text-muted" />
                <span className="min-w-0 truncate">{f.name}</span>
                <button type="button" aria-label={`Bỏ ${f.name}`} onClick={() => ns.removeFile(i)} className="cursor-pointer rounded p-0.5 text-muted hover:text-text"><X className="size-3" /></button>
              </li>
            ))}
          </ul>
        )}

        {/* Ô nhập tắt viền focus riêng: khung bao sáng lên thay (người dùng bàn phím thấy đang ở đâu). */}
        <div className="relative rounded-lg border border-line-strong bg-surface/90 shadow-[0_24px_60px_-24px_#000] backdrop-blur-md transition-colors focus-within:border-star/70 focus-within:ring-1 focus-within:ring-star/40">
          <div className="flex items-end gap-2 p-2 pl-3">
            <textarea
              id="goal"
              aria-label={placeholder}
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={Math.min(6, Math.max(1, text.split("\n").length))}
              maxLength={mode === "learn" ? 2000 : picked.length ? MAX_PRACTICE_FOCUS : MAX_OWN_PROBLEM}
              placeholder={placeholder}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
              }}
              className="max-h-40 min-h-7 flex-1 resize-none bg-transparent py-1 text-[14px] text-bright placeholder:text-faint focus:outline-none focus-visible:outline-none"
            />
            <button type="button" aria-label="Gửi" disabled={busy || ns.mediaPending} onClick={() => void submit()}
              className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-line-strong text-muted transition-colors hover:border-white/30 hover:text-bright disabled:cursor-default disabled:opacity-40">
              {busy || ns.mediaPending ? <Loader2 className="size-3.5 animate-spin" /> : <CornerDownLeft className="size-3.5" />}
            </button>
          </div>
          {showContext && mode === "learn" && (
            <input aria-label="Bối cảnh" value={context} onChange={(e) => setContext(e.target.value)} maxLength={4000} placeholder="Bối cảnh: bạn đã biết gì, học để làm gì (không bắt buộc)"
              className="mx-3 mb-2 h-7 w-[calc(100%-1.5rem)] rounded-md border border-line bg-void/60 px-2 text-[12.5px] text-text placeholder:text-faint focus:border-white/25 focus:outline-none focus-visible:outline-none" />
          )}
          {busy && <BorderBeam size={80} duration={4} />}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div role="radiogroup" aria-label="Chế độ" className="flex h-6 rounded-md border border-line bg-surface/90 p-0.5 backdrop-blur-md">
            {([["learn", "Học"], ["practice", "Luyện"]] as const).map(([m, label]) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
                className={cn("relative cursor-pointer rounded px-2.5 text-[12px] transition-colors", mode === m ? "text-bright" : "text-faint hover:text-muted")}>
                {mode === m && <motion.span layoutId="mode-pill" className="absolute inset-0 rounded bg-raised" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
          {mode === "learn" && (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><button type="button" className={PILL} title={GOAL_TYPE[goalType].hint}>{GOAL_TYPE[goalType].label}<ChevronDown /></button></DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64 border-line-strong bg-surface">
                  <DropdownMenuLabel className="label-caption">Kiểu mục tiêu</DropdownMenuLabel>
                  {(Object.keys(GOAL_TYPE) as GoalType[]).map((t) => (
                    <DropdownMenuItem key={t} onSelect={() => setGoalType(t)} className="flex flex-col items-start gap-0">
                      <span className={cn("text-[13px]", t === goalType ? "text-bright" : "text-text")}>{GOAL_TYPE[t].label}</span>
                      <span className="text-[11.5px] text-muted">{GOAL_TYPE[t].hint}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className={PILL} title="Môn học của buổi mới">
                    {subject ? <SubjectDot color={subject.color} /> : <Library />}<span className="max-w-[140px] truncate">{subject ? subject.name : "Môn"}</span><ChevronDown />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="max-h-72 w-56 overflow-y-auto border-line-strong bg-surface">
                  <DropdownMenuLabel className="label-caption">Môn học</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => setSubjectId(null)}>Chưa xếp môn</DropdownMenuItem>
                  {subjects.map((s) => (
                    <DropdownMenuItem key={s.id} onSelect={() => setSubjectId(s.id)} className={cn(s.id === subjectId && "text-bright")}>
                      <SubjectDot color={s.color} /><span className="truncate">{s.name}</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setCreatingSubject(true)}><Plus />Môn mới…</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <button type="button" className={cn(PILL, showContext && "text-text")} onClick={() => setShowContext(!showContext)}><Plus />Bối cảnh</button>
              <button type="button" className={PILL} onClick={() => fileInput.current?.click()} title="Đính kèm tài liệu (hoặc thả file vào màn hình)"><Paperclip />Tài liệu</button>
              <input ref={fileInput} type="file" multiple hidden onChange={(e) => { ns.addFiles(e.target.files); e.target.value = ""; }} />
            </>
          )}
          <MicButton onText={(t) => setText((old) => (old.trim() ? `${old.trimEnd()} ${t}` : t))} className="h-6" />
          <span className="flex-1" />
          <ModelPills role={mode === "learn" ? "teacher" : "coach"} value={model} onChange={setModel} />
        </div>
        {mode === "learn" && goalType === "check" && ns.files.length === 0 && (
          <p className="font-mono text-[10.5px] text-faint">Tải tài liệu bạn đang học dở lên, app sẽ hỏi để biết bạn đang ở đâu.</p>
        )}
        <ErrorNote message={ns.error} />
      </div>
      <SubjectDialog open={creatingSubject} fields={[...new Set(subjects.map((x) => x.field).filter(Boolean))]} onClose={() => setCreatingSubject(false)}
        onSaved={(n) => { setCreatingSubject(false); setSubjectId(n.id); libraryChanged(); }} />
    </div>
  );
}
