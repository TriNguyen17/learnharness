import { Bot, CheckCircle2, Database, FileCode2, Library, Loader2, Network, Power, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useLeaveGuard } from "../router";
import { useEffect, useRef, useState } from "react";
import type { Effort, EngineId, MethodId, RoleName, Settings as SettingsT } from "../../../shared/schemas";
import type { MethodCard } from "../../../server/methods/catalog";
import type { Status } from "../../../server/status";
import { api, type KeySummary } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { ObsidianSyncRow } from "../components/ObsidianSync";
import { requestShutdown } from "../components/Shutdown";
import { PageHeader } from "../components/PageHeader";
import { PromptEditor } from "../components/PromptEditor";
import { Button } from "../components/ui/button";
import { Card, CardHeader, CardTitle } from "../components/ui/card";
import { Input, Select, Switch } from "../components/ui/field";
import { ROLE } from "../labels";
import { cn } from "../lib/cn";
import { COLOR_BY_KEY, PHYSICS_KEY, type ColorBy } from "../graphView";
import { modelLabel } from "@/modelNames";

// Kẹp số phút khi rời ô hoặc lúc lưu (kẹp ngay khi gõ thì không gõ được "15": gõ "1" đã bị đổi thành 5).
const clampWork = (n: number) => Math.max(5, Math.min(120, Math.round(n) || 25));
const clampBreak = (n: number) => Math.max(1, Math.min(60, Math.round(n) || 5));

const ENGINE_LABEL: Record<EngineId, string> = { claude: "Claude (gói)", gemini: "Gemini (API key)" };
const EFFORTS: { id: Effort; label: string }[] = [
  { id: "low", label: "low" }, { id: "medium", label: "medium" }, { id: "high", label: "high" },
  { id: "xhigh", label: "xhigh" }, { id: "max", label: "max (chậm, tốn hạn mức)" },
];
const ROLES: RoleName[] = ["profiler", "prober", "planner", "teacher", "reviewer", "curriculum", "coach", "researcher", "illustrator", "adapter", "reader", "extractor", "carder"];

function StatusCard({ status }: { status: Status | null }) {
  if (!status) return <p className="text-sm text-muted">Đang kiểm tra Claude Code…</p>;
  const c = status.claude;
  return c.ok ? (
    <p className="flex items-center gap-2 text-[13.5px]"><CheckCircle2 className="size-4 text-good" />Sẵn sàng<span className="tabular text-xs text-muted">{c.version}</span></p>
  ) : (
    <div className="flex items-start gap-2 text-[13.5px] text-bad">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
      <div>
        <p>{c.error}</p>
        <code className="mt-1.5 inline-block rounded bg-raised px-2 py-1 text-text">claude</code> <span className="text-muted">rồi gõ</span> <code className="rounded bg-raised px-2 py-1 text-text">/login</code>
      </div>
    </div>
  );
}

/** Ô nhập API key: không bao giờ hiện lại key đã lưu, chỉ 4 ký tự cuối. */
function KeyField() {
  const [sum, setSum] = useState<KeySummary | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.keys().then(setSum).catch((e) => setError((e as Error).message)); }, []);
  const save = async (key: string | null) => {
    setBusy(true);
    setError(null);
    try {
      setSum(await api.saveKey("gemini", key));
      setText("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const cur = sum?.gemini;
  return (
    <div className="flex flex-col gap-2 text-[13px]">
      <div className="flex items-center gap-2">
        <Input type="password" autoComplete="off" aria-label="API key Gemini" className="tabular text-[12.5px]" value={text} onChange={(e) => setText(e.target.value)} placeholder={cur?.set ? `Đã lưu key ••••${cur.last4}. Dán key mới để thay.` : "Dán API key Gemini"} />
        <Button size="sm" className="shrink-0" disabled={busy || !text.trim()} onClick={() => save(text)}>Lưu key</Button>
        {cur?.set && <Button size="sm" variant="ghost" className="shrink-0" disabled={busy} onClick={() => save(null)}>Xóa</Button>}
      </div>
      <ErrorNote message={error} />
    </div>
  );
}

function Row({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-3 px-5 py-4 min-[1280px]:grid-cols-[minmax(0,280px)_minmax(0,1fr)] min-[1280px]:gap-8">
      <div>
        <p className="text-[13.5px] font-medium text-bright">{title}</p>
        {hint && <p className="mt-0.5 text-xs leading-relaxed text-muted">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Mục "Đồ thị": chế độ tô màu mặc định và lực của đồ thị lưu trong trình duyệt, không cần bấm Lưu cài đặt. */
function GraphSettings() {
  const [colorBy, setColorBy] = useState<ColorBy>(() => (localStorage.getItem(COLOR_BY_KEY) === "subject" ? "subject" : "session"));
  const [reset, setReset] = useState(false);
  const pick = (c: ColorBy) => { setColorBy(c); try { localStorage.setItem(COLOR_BY_KEY, c); } catch { /* không lưu được thì thôi */ } };
  return (
    <div className="divide-y divide-line">
      <Row title="Tô màu cụm" hint="Mỗi cụm trên đồ thị là một buổi học (hoặc ghi chú nhập), hay một môn học. Đổi được ngay ở thanh công cụ của đồ thị.">
        <div role="radiogroup" aria-label="Tô màu cụm" className="flex gap-0.5 rounded-md border border-line p-0.5">
          {([["session", "Theo buổi học"], ["subject", "Theo môn"]] as const).map(([c, label]) => (
            <button key={c} type="button" role="radio" aria-checked={colorBy === c} onClick={() => pick(c)}
              className={cn("h-7 cursor-pointer rounded px-2.5 font-mono text-[11px]", colorBy === c ? "bg-raised text-bright" : "text-muted hover:text-text")}>{label}</button>
          ))}
        </div>
      </Row>
      <Row title="Lực của đồ thị" hint="Các thanh trượt trong mục “Lực và hiển thị” của menu ••• trên đồ thị được nhớ trong trình duyệt. Khôi phục để về mặc định.">
        <Button size="sm" onClick={() => { try { localStorage.removeItem(PHYSICS_KEY); } catch { /* bỏ qua */ } setReset(true); }}>{reset ? "Đã khôi phục" : "Khôi phục lực mặc định"}</Button>
      </Row>
    </div>
  );
}

const SECTIONS = {
  learning: { label: "Cách học", icon: <Library /> },
  ai: { label: "Trí tuệ nhân tạo", icon: <Bot /> },
  data: { label: "Dữ liệu", icon: <Database /> },
  appearance: { label: "Giao diện", icon: <Network /> },
  advanced: { label: "Nâng cao", icon: <FileCode2 /> },
};

function Section({ id, meta, children }: { id: keyof typeof SECTIONS; meta?: ReactNode; children: ReactNode }) {
  const { label, icon } = SECTIONS[id];
  return (
    <Card id={id} tabIndex={-1} aria-label={label} role="region" className="scroll-mt-8">
      <CardHeader icon={icon} meta={meta}><CardTitle>{label}</CardTitle></CardHeader>
      <div className="divide-y divide-line">{children}</div>
    </Card>
  );
}

export function Settings() {
  const [s, setS] = useState<SettingsT | null>(null);
  // Bản cài đặt đang hiện, để lúc lưu xong biết người học đã đổi thêm gì trong lúc chờ chưa.
  const latest = useRef<SettingsT | null>(null);
  const [methods, setMethods] = useState<MethodCard[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  useLeaveGuard(dirty, "Cài đặt có thay đổi chưa lưu. Rời trang thì mất các thay đổi đó.");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<Record<EngineId, string[]>>({ claude: [], gemini: [] });
  // Đồng bộ Obsidian chạy theo vault đã lưu, không theo chữ đang gõ trong ô.
  const [savedVault, setSavedVault] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.settings(), api.methods()]).then(([a, b]) => { setS(a); setSavedVault(a.vaultPath); setMethods(b); }).catch((e) => setError((e as Error).message));
    api.models().then(setModels).catch(() => {});
    api.status().then(setStatus).catch(() => {});
  }, []);

  if (!s) return <div><PageHeader title="Cài đặt" /><div className="mx-auto max-w-[1240px] px-10 py-8"><ErrorNote message={error} /></div></div>;

  latest.current = s;
  const update = (next: SettingsT) => { setS(next); setSaved(false); setDirty(true); };
  const toggle = (id: MethodId) =>
    update({ ...s, enabledMethods: s.enabledMethods.includes(id) ? s.enabledMethods.filter((m) => m !== id) : [...s.enabledMethods, id] });

  const save = async () => {
    setSaving(true);
    setError(null);
    const before = s;
    try {
      const next = await api.saveSettings({ ...s, vaultPath: s.vaultPath?.trim() || null, focus: { ...s.focus, workMinutes: clampWork(s.focus.workMinutes), breakMinutes: clampBreak(s.focus.breakMinutes) } });
      setSavedVault(next.vaultPath);
      // Người học đổi thêm trong lúc đang lưu: giữ các thay đổi đó (vẫn chưa lưu), không thay bằng bản server trả về.
      if (latest.current !== before) return;
      setS(next);
      setSaved(true);
      setDirty(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="pb-24">
      <PageHeader title="Cài đặt" sub="Model cho từng vai của AI, các phương pháp học được dùng, và nơi lưu ghi chú Obsidian." />
      <div className="mx-auto grid max-w-[1240px] grid-cols-1 gap-10 px-10 py-8 min-[1280px]:grid-cols-[180px_minmax(0,1fr)]">
        <nav aria-label="Mục cài đặt" className="sticky top-8 flex h-fit flex-col gap-0.5 max-[1280px]:hidden">
          {Object.entries(SECTIONS).map(([id, x]) => (
            <a key={id} href="#/settings" onClick={(e) => {
              e.preventDefault();
              const section = document.getElementById(id);
              section?.focus({ preventScroll: true });
              section?.scrollIntoView({ behavior: "smooth", block: "start" });
             }}
              className="flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] text-muted transition-colors hover:bg-raised/60 hover:text-text [&_svg]:size-4">
              {x.icon}{x.label}
            </a>
          ))}
        </nav>
        <div className="flex flex-col gap-6">
          <ErrorNote message={error} />
          <Section id="learning">
            <Row title="Phiên tập trung" hint="Mời bạn đặt ý định đầu buổi, chạy đồng hồ Pomodoro và nhắc nghỉ để não nối ý (chế độ lan tỏa).">
              <div className="flex items-center gap-3 text-[13px]">
                <Switch checked={s.focus.enabled} onChange={() => update({ ...s, focus: { ...s.focus, enabled: !s.focus.enabled } })} label="Bật phiên tập trung" />
                <span className="text-muted">Học</span>
                <Input type="number" min={5} max={120} aria-label="Số phút học" className="h-8 w-16" value={s.focus.workMinutes || ""} onChange={(e) => update({ ...s, focus: { ...s.focus, workMinutes: Number(e.target.value) || 0 } })} onBlur={() => update({ ...s, focus: { ...s.focus, workMinutes: clampWork(s.focus.workMinutes) } })} />
                <span className="text-muted">phút, nghỉ</span>
                <Input type="number" min={1} max={60} aria-label="Số phút nghỉ" className="h-8 w-16" value={s.focus.breakMinutes || ""} onChange={(e) => update({ ...s, focus: { ...s.focus, breakMinutes: Number(e.target.value) || 0 } })} onBlur={() => update({ ...s, focus: { ...s.focus, breakMinutes: clampBreak(s.focus.breakMinutes) } })} />
                <span className="text-muted">phút</span>
              </div>
            </Row>
            <div className="flex justify-between px-5 py-3 text-[13.5px]">
              <h3 className="font-medium text-bright">Phương pháp học</h3>
              <span className="text-xs text-muted"><span className="tabular text-text">{s.enabledMethods.length}/{methods.length}</span> đang bật</span>
            </div>
            <ul className="divide-y divide-line">
              {methods.map((m) => {
                const on = s.enabledMethods.includes(m.id);
                return (
                  <li key={m.id} className="flex items-start gap-4 px-5 py-3.5">
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-[13.5px] font-medium", on ? "text-bright" : "text-muted")}>{m.name} <span className="ml-1 text-xs font-normal text-faint">{m.author}</span></p>
                      <p className="mt-0.5 max-w-[90ch] text-xs leading-relaxed text-muted">{m.idea}</p>
                    </div>
                    <Switch checked={on} onChange={() => toggle(m.id)} label={m.name} className="mt-0.5" />
                  </li>
                );
              })}
            </ul>
          </Section>

          <Section id="ai">
            <Row title="Claude Code" hint="Bộ máy AI chạy trên máy bạn, dùng tài khoản Claude đã đăng nhập."><StatusCard status={status} /></Row>
            <Row title="API key Gemini" hint={<>Để dùng Gemini cho vai nào đó khi gói Claude hết hạn mức. Lấy key miễn phí ở Google AI Studio. Key chỉ lưu trên máy này (quyền chỉ bạn đọc). Vai tìm nguồn trên web vẫn cần Claude.</>}>
              <KeyField />
            </Row>
            <Row title="Soát bài giảng" hint="Model soát (vai Soát bài giảng, chọn ở dưới) đọc lại trước khi bạn thấy: từng bước học (bài giảng, tóm tắt, câu kiểm tra và đáp án), câu dò đầu buổi, câu đoán và lời giải đầy đủ của buổi luyện; sửa lỗi sai kiến thức. Tốn thêm một lượt AI cho mỗi bước học, mỗi lượt câu dò hay câu đoán và mỗi lời giải. Chọn model soát khác model viết thì soát mới độc lập.">
              <Switch checked={s.reviewLectures} onChange={() => update({ ...s, reviewLectures: !s.reviewLectures })} label="Soát bài giảng" />
            </Row>
            <Row title="Tự tìm nguồn khi bắt đầu học" hint="Vừa tạo buổi học, AI tìm nguồn đáng tin trên web ở nền (trong lúc bạn trả lời câu dò), kiểm từng link, rồi lộ trình và bài giảng dựa trên các nguồn đó. Chủ đề học được gửi thành câu tìm kiếm; tốn thêm một lượt AI mỗi buổi. Chỉ chạy khi vai Tìm nguồn dùng Claude.">
              <Switch checked={s.autoResearch} onChange={() => update({ ...s, autoResearch: !s.autoResearch })} label="Tự tìm nguồn khi bắt đầu học" />
            </Row>
            <Row title="Gia sư tự đề xuất minh họa" hint="Khi một hình giúp hiểu hơn chữ, gia sư đề xuất sơ đồ hoặc demo tương tác và AI vẽ ở nền; bạn vẫn học tiếp trong lúc chờ. Tốn thêm một lượt AI mỗi minh họa.">
              <Switch checked={s.autoIllustrate} onChange={() => update({ ...s, autoIllustrate: !s.autoIllustrate })} label="Gia sư tự đề xuất minh họa" />
            </Row>
            <div className="px-5 py-3">
              <h3 className="text-[13.5px] font-medium text-bright">Model AI cho từng vai</h3>
              <p className="mt-0.5 text-xs text-muted">Mức suy nghĩ cao hơn thì chậm hơn và tốn hạn mức hơn.</p>
            </div>
            {ROLES.map((r) => (
              <Row key={r} title={ROLE[r].label} hint={ROLE[r].hint}>
                <div className="grid grid-cols-3 gap-3">
                  <Select aria-label={`Engine cho ${ROLE[r].label}`} value={s.roles[r].engine} onChange={(e) => {
                    const engine = e.target.value as EngineId;
                    // Đổi engine thì chọn model đầu danh sách của engine đó (null = mặc định của engine).
                    update({ ...s, roles: { ...s.roles, [r]: { ...s.roles[r], engine, model: models[engine][0] ?? null } } });
                  }}>
                    {(Object.keys(ENGINE_LABEL) as EngineId[]).map((x) => <option key={x} value={x} disabled={r === "researcher" && x !== "claude"}>{ENGINE_LABEL[x]}</option>)}
                  </Select>
                  <Select aria-label={`Model cho ${ROLE[r].label}`} value={s.roles[r].model ?? ""} onChange={(e) => update({ ...s, roles: { ...s.roles, [r]: { ...s.roles[r], model: e.target.value || null } } })}>
                    {(models[s.roles[r].engine].includes(s.roles[r].model ?? "") ? models[s.roles[r].engine] : [s.roles[r].model ?? "", ...models[s.roles[r].engine]]).map((m) => <option key={m} value={m}>{m ? modelLabel(m) : "mặc định"}</option>)}
                  </Select>
                  <Select aria-label={`Mức suy nghĩ cho ${ROLE[r].label}`} value={s.roles[r].effort ?? ""} onChange={(e) => update({ ...s, roles: { ...s.roles, [r]: { ...s.roles[r], effort: (e.target.value || null) as Effort | null } } })}>
                    {s.roles[r].effort === null && <option value="">mặc định</option>}
                    {EFFORTS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                  </Select>
                </div>
              </Row>
            ))}
          </Section>

          <Section id="data">
            <Row title="Vault Obsidian" hint="Để trống nếu không dùng Obsidian. Note được ghi vào thư mục LearnHarness trong vault.">
              <Input id="vault" aria-label="Đường dẫn vault Obsidian" className="tabular text-[12.5px]" value={s.vaultPath ?? ""} onChange={(e) => update({ ...s, vaultPath: e.target.value })} placeholder="/mnt/c/Users/<tên>/Documents/<Vault>" />
            </Row>
            <Row title="Đồng bộ với Obsidian" hint={<>App đọc lại những gì bạn sửa trong note mệnh đề ở <code>LearnHarness/Kiến thức</code>: câu mệnh đề, link trong mục Tiền đề và Dẫn tới, và phần "Ghi chú của tôi" (AI đọc phần này khi đo hiểu biết, lập lộ trình và luyện tập). Xóa note thì app hỏi lại trước khi xóa mệnh đề.</>}>
              <ObsidianSyncRow vault={savedVault} />
            </Row>
          </Section>

          <Section id="appearance" meta="Đồ thị · Lưu trong trình duyệt">
            <GraphSettings />
          </Section>

          <Section id="advanced">
            <div className="pt-4">
              <h3 className="px-5 text-[13.5px] font-medium text-bright">Prompt hệ thống</h3>
              <p className="mt-0.5 px-5 text-xs text-muted">Lưu riêng từng prompt, không cần bấm Lưu cài đặt.</p>
              <PromptEditor />
            </div>
            <Row title="Tắt ứng dụng" hint="Trong app desktop, đóng cửa sổ là tắt hẳn. Nút này dùng khi mở LearnHarness trong trình duyệt: nó tắt server chạy trong WSL. Nút nguồn ở góc dưới thanh bên cũng làm việc này.">
              <Button variant="danger" onClick={requestShutdown}><Power />Tắt hẳn LearnHarness</Button>
            </Row>
          </Section>
        </div>
      </div>
      <div className={cn("fixed right-0 bottom-0 left-[220px] z-10 max-[1100px]:left-0 border-t border-line bg-[#090a0dee] backdrop-blur transition-transform duration-200", dirty || saved ? "translate-y-0" : "translate-y-full")}>
        <div className="mx-auto flex max-w-[1240px] items-center justify-end gap-4 px-10 py-3">
          {saved ? <span className="flex items-center gap-1.5 text-[13px] text-good"><CheckCircle2 className="size-4" />Đã lưu</span> : <span className="text-[13px] text-muted">Có thay đổi chưa lưu</span>}
          <Button variant="primary" onClick={save} disabled={saving || !dirty}>{saving && <Loader2 className="animate-spin" />}Lưu cài đặt</Button>
        </div>
      </div>
    </div>
  );
}
