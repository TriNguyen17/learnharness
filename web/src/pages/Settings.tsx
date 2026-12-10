import { CheckCircle2, Loader2, Power, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { Effort, MethodId, RoleName, Settings as SettingsT } from "../../../shared/schemas";
import type { MethodCard } from "../../../server/methods/catalog";
import type { Status } from "../../../server/status";
import { api } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { PageHeader } from "../components/PageHeader";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Input, Label, Select } from "../components/ui/field";
import { ROLE } from "../labels";
import { cn } from "../lib/cn";

const MODELS = ["opus", "sonnet", "haiku", "fable"];
const EFFORTS: { id: Effort; label: string }[] = [
  { id: "low", label: "low" }, { id: "medium", label: "medium" }, { id: "high", label: "high" },
  { id: "xhigh", label: "xhigh" }, { id: "max", label: "max (chậm, tốn hạn mức)" },
];
const ROLES: RoleName[] = ["profiler", "prober", "planner", "teacher"];

function StatusCard({ status }: { status: Status | null }) {
  if (!status) return <p className="text-sm text-muted">Đang kiểm tra Claude Code…</p>;
  const c = status.claude;
  return c.ok ? (
    <p className="flex items-center gap-2 text-sm"><CheckCircle2 className="size-4 text-good" />Claude Code {c.version} sẵn sàng.</p>
  ) : (
    <div className="flex items-start gap-2 text-sm text-bad">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
      <div>
        <p>{c.error}</p>
        <code className="mt-1.5 inline-block rounded bg-raised px-2 py-1 text-text">claude</code> <span className="text-muted">rồi gõ</span> <code className="rounded bg-raised px-2 py-1 text-text">/login</code>
      </div>
    </div>
  );
}

export function Settings() {
  const [s, setS] = useState<SettingsT | null>(null);
  const [methods, setMethods] = useState<MethodCard[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    Promise.all([api.settings(), api.methods()]).then(([a, b]) => { setS(a); setMethods(b); }).catch((e) => setError((e as Error).message));
    api.status().then(setStatus).catch(() => {});
  }, []);

  if (!s) return <div><PageHeader title="Cài đặt" /><div className="px-12 py-8"><ErrorNote message={error} /></div></div>;

  const update = (next: SettingsT) => { setS(next); setSaved(false); };
  const toggle = (id: MethodId) =>
    update({ ...s, enabledMethods: s.enabledMethods.includes(id) ? s.enabledMethods.filter((m) => m !== id) : [...s.enabledMethods, id] });

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      setS(await api.saveSettings({ ...s, vaultPath: s.vaultPath?.trim() || null }));
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Cài đặt"
        sub="Chọn model cho từng vai của AI, các phương pháp học được dùng, và nơi lưu ghi chú Obsidian."
        actions={
          <div className="flex items-center gap-3">
            {saved && <span className="flex items-center gap-1.5 text-sm text-good"><CheckCircle2 className="size-4" />Đã lưu</span>}
            <Button variant="primary" onClick={save} disabled={saving}>{saving && <Loader2 className="animate-spin" />}Lưu cài đặt</Button>
          </div>
        }
      />
      <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-12 py-8">
        <ErrorNote message={error} />
        <div className="grid grid-cols-2 gap-6">
          <Card>
            <CardHeader><CardTitle>Claude Code</CardTitle></CardHeader>
            <CardContent><StatusCard status={status} /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Vault Obsidian</CardTitle></CardHeader>
            <CardContent>
              <Label htmlFor="vault" className="sr-only">Đường dẫn vault</Label>
              <Input id="vault" value={s.vaultPath ?? ""} onChange={(e) => update({ ...s, vaultPath: e.target.value })} placeholder="/mnt/c/Users/<tên>/Documents/<Vault>" />
              <p className="mt-2 text-xs text-muted">Để trống nếu không dùng Obsidian. Note được ghi vào thư mục LearnHarness trong vault.</p>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader><CardTitle>Ứng dụng</CardTitle></CardHeader>
          <CardContent className="flex items-center gap-4">
            <p className="flex-1 text-sm text-muted">
              {stopped ? "Đã tắt LearnHarness. Bạn có thể đóng cửa sổ này; bấm shortcut LearnHarness để mở lại." : "Đóng cửa sổ thì LearnHarness vẫn chạy nền để mở lại nhanh. Tắt hẳn khi không học nữa."}
            </p>
            <Button variant="danger" disabled={stopped} onClick={async () => {
              if (!confirm("Tắt LearnHarness? Lượt AI đang chạy (nếu có) sẽ bị dừng.")) return;
              try { await api.shutdown(); setStopped(true); } catch (e) { setError((e as Error).message); }
            }}><Power />Tắt LearnHarness</Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Model cho từng vai</CardTitle></CardHeader>
          <CardContent>
            <div className="grid grid-cols-[1fr_180px_240px] gap-x-4 gap-y-3 text-sm">
              <span className="text-xs text-muted">Vai</span><span className="text-xs text-muted">Model</span><span className="text-xs text-muted">Mức suy nghĩ</span>
              {ROLES.map((r) => (
                <div key={r} className="contents">
                  <div>
                    <p className="font-medium">{ROLE[r].label}</p>
                    <p className="text-xs text-muted">{ROLE[r].hint}</p>
                  </div>
                  <Select aria-label={`Model cho ${ROLE[r].label}`} value={s.roles[r].model ?? ""} onChange={(e) => update({ ...s, roles: { ...s.roles, [r]: { ...s.roles[r], model: e.target.value || null } } })}>
                    {MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </Select>
                  <Select aria-label={`Mức suy nghĩ cho ${ROLE[r].label}`} value={s.roles[r].effort ?? ""} onChange={(e) => update({ ...s, roles: { ...s.roles, [r]: { ...s.roles[r], effort: (e.target.value || null) as Effort | null } } })}>
                    {EFFORTS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                  </Select>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-baseline justify-between">
            <CardTitle>Phương pháp học</CardTitle>
            <span className="text-xs text-muted">Đang bật {s.enabledMethods.length}/{methods.length}</span>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-2">
              {methods.map((m) => {
                const on = s.enabledMethods.includes(m.id);
                return (
                  <label key={m.id} className={cn("flex cursor-pointer gap-3 rounded-xl border p-3.5 transition-colors", on ? "border-star/50 bg-star-dim/40" : "border-line hover:border-muted")}>
                    <input type="checkbox" checked={on} onChange={() => toggle(m.id)} className="mt-1 size-4 accent-[#f5c451]" />
                    <span>
                      <span className="block text-sm font-semibold">{m.name} <span className="font-normal text-muted">· {m.author}</span></span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted">{m.idea}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
