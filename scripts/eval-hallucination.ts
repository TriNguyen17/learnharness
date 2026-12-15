// Đo reviewer bắt ảo giác trên bộ mẫu evals/cases.ts, bằng model thật (tốn lượt dùng; không chạy trong CI).
//   npm run eval                                   reviewer trong Cài đặt
//   npm run eval -- --engine gemini --model gemini-3-pro --effort medium
//   npm run eval -- --only step-power-rule,solution-dice --concurrency 1
// Kết quả chi tiết ghi vào evals/results/<giờ>-<engine>-<model>.json.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { EngineId, type Settings } from "../shared/schemas";
import { createEngineResolver } from "../server/engines/registry";
import { dataDir } from "../server/store/files";
import { KeyStore } from "../server/store/keys";
import { loadSettings } from "../server/store/settings";
import { CASES } from "../evals/cases";
import { runEval, summarize, type CaseResult } from "../evals/hallucination";

const { values: a } = parseArgs({
  options: {
    engine: { type: "string" }, model: { type: "string" }, effort: { type: "string" },
    only: { type: "string" }, concurrency: { type: "string", default: "3" },
  },
});

const dir = dataDir();
const settings = await loadSettings(dir);
const base = settings.roles.reviewer;
const reviewer = {
  ...base,
  ...(a.engine ? { engine: EngineId.parse(a.engine) } : {}),
  ...(a.model ? { model: a.model } : {}),
  ...(a.effort ? { effort: a.effort as typeof base.effort } : {}),
};
const s: Settings = { ...settings, roles: { ...settings.roles, reviewer } };
const only = a.only?.split(",").map((x) => x.trim());
const cases = only ? CASES.filter((c) => only.includes(c.id)) : CASES;
if (!cases.length) throw new Error(`Không có mẫu nào khớp --only ${a.only}.`);

const label = `${reviewer.engine} · ${reviewer.model ?? "mặc định"} · ${reviewer.effort}`;
console.log(`Reviewer: ${label} · ${cases.length} mẫu\n`);
const mark: Record<CaseResult["status"], string> = { caught: "✓ bắt được", missed: "✗ BỎ SÓT", clean: "✓ đúng, không sửa", false_positive: "✗ BÁO NHẦM", failed: "! lỗi chạy" };
const results = await runEval(cases, {
  settings: s, engineFor: createEngineResolver(process.env, new KeyStore(dir)), signal: new AbortController().signal,
  now: () => new Date().toISOString(),
  // Người viết là một nguồn ngoài: chỉ để reviewer ghi lại cờ độc lập, không ảnh hưởng cách soát.
  author: { engine: "eval", model: null },
}, {
  concurrency: Number(a.concurrency) || 3,
  onResult: (r) => {
    const extra = r.status === "caught" ? `  trích đúng: ${r.located ?? "-"} · đã sửa: ${r.removed}` : r.error ? `  ${r.error.slice(0, 120)}` : "";
    console.log(`${mark[r.status].padEnd(18)} ${r.id.padEnd(34)} ${(r.ms / 1000).toFixed(1)}s${extra}`);
  },
});

const sum = summarize(results);
console.log(`
Bắt được lỗi:      ${sum.recall}% (${sum.counts.caught}/${sum.counts.withError})
  trích đúng chỗ:  ${sum.located}%
  sửa hết lỗi:     ${sum.fixed}%
Báo nhầm:          ${sum.falsePositive}% (${sum.counts.falsePositives}/${sum.counts.clean} mẫu đúng)
Lỗi chạy:          ${sum.failed}`);

const out = join(import.meta.dirname, "..", "evals", "results");
await mkdir(out, { recursive: true });
const file = join(out, `${new Date().toISOString().replace(/[:.]/g, "-")}-${reviewer.engine}-${(reviewer.model ?? "default").replace(/[^\w.-]/g, "_")}.json`);
await writeFile(file, JSON.stringify({ reviewer, summary: sum, results }, null, 2));
console.log(`\nChi tiết: ${file}`);
