import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, getCurrentSystemPrompt, getCurrentTools, type Context, type TranscriptContext } from "@earendil-works/pi-ai";
import { expect, test } from "vitest";
import { PiAiEngine } from "../server/engines/pi";
import { createEngineResolver } from "../server/engines/registry";
import { EngineError, type EngineRequest } from "../server/engines/types";
import { KeyStore } from "../server/store/keys";
import { draftText } from "../shared/draft";

const req = (over: Partial<EngineRequest> = {}): EngineRequest => ({
  role: "teacher", expect: "explain", system: "Bạn là gia sư.", prompt: "Giảng đi", schema: { type: "object", properties: { markdown: { type: "string" } } },
  model: "faux-1", effort: "high", signal: new AbortController().signal,
  meta: { sessionId: "s1", goalType: "deep", currentNodeId: "n1", nextNodeId: null }, ...over,
});

/** Provider giả trong một bộ model riêng (không đăng ký vào kho chung của pi-ai), và hàm stream qua bộ đó. */
function faux(tokensPerSecond?: number) {
  const f = fauxProvider({ models: [{ id: "faux-1", reasoning: true, input: ["text", "image"] }], ...(tokensPerSecond ? { tokensPerSecond } : {}) });
  const models = createModels();
  models.setProvider(f.provider);
  // Bộ model nhận Context thô; context engine gửi đã chuẩn hóa (system prompt và tool nằm trong message hệ thống).
  const stream: ConstructorParameters<typeof PiAiEngine>[0]["stream"] = (m, c, o) => models.streamSimple(m, c as unknown as Context, o);
  return { f, stream };
}
let reg: ReturnType<typeof faux>["f"] | null = null;

/** Engine Gemini nhưng model là của provider giả; ghi lại context model nhận được. */
function engine(responses: Parameters<NonNullable<typeof reg>["setResponses"]>[0], key: string | null = "k-123") {
  const { f, stream } = faux(100_000);
  reg = f;
  const seen: { context: TranscriptContext | null } = { context: null };
  reg.setResponses(responses.map((r) => (ctx: TranscriptContext) => { seen.context = ctx; return typeof r === "function" ? (r as never as (c: TranscriptContext) => never)(ctx) : r; }) as never);
  const e = new PiAiEngine({ engine: "gemini", apiKey: async () => key, resolveModel: (id) => f.getModel(id), stream });
  return { e, seen };
}

test("PiAiEngine returns the answer tool's arguments, maps usage, streams drafts readable by draftText, and tells the model to use the tool", async () => {
  const { e, seen } = engine([fauxAssistantMessage(fauxToolCall("tra_loi", { markdown: "## Đạo hàm là giới hạn của tỉ số gia số" }), { stopReason: "toolUse" })]);
  const drafts: string[] = [];
  const r = await e.run(req({ onDraft: (j) => drafts.push(j) }));
  expect(r.output).toEqual({ markdown: "## Đạo hàm là giới hạn của tỉ số gia số" });
  expect(r.model).toBe("faux-1");
  expect(r.usage).toMatchObject({ input: expect.any(Number), output: expect.any(Number) });
  expect(drafts.length).toBeGreaterThan(0);
  expect(draftText(drafts.at(-1)!)).toBe("## Đạo hàm là giới hạn của tỉ số gia số");
  expect(getCurrentSystemPrompt(seen.context!.messages)).toContain("tra_loi");
  expect(getCurrentTools(seen.context!.messages).map((t) => t.name)).toEqual(["tra_loi"]);
});

test("PiAiEngine reads JSON written as text when the model skips the tool, and leaves output undefined when there is none", async () => {
  let { e } = engine([fauxAssistantMessage(fauxText('Đây: {"markdown": "chữ"}'))]);
  expect((await e.run(req())).output).toEqual({ markdown: "chữ" });
  ({ e } = engine([fauxAssistantMessage(fauxText("không có JSON"))]));
  expect((await e.run(req())).output).toBeUndefined();
});

test("PiAiEngine sends images before the text and refuses what it cannot do, with Vietnamese messages", async () => {
  const { e, seen } = engine([fauxAssistantMessage(fauxToolCall("tra_loi", { markdown: "x" }), { stopReason: "toolUse" })]);
  await e.run(req({ attachments: [{ mediaType: "image/png", data: "AAAA" }] }));
  const content = seen.context!.messages.find((m) => m.role === "user")!.content as { type: string }[];
  expect(content.map((c) => c.type)).toEqual(["image", "text"]);

  const err = (p: Promise<unknown>) => p.then(() => null, (x) => x as EngineError);
  expect((await err(e.run(req({ tools: ["WebSearch"] }))))!.message).toContain("chỉ Claude");
  expect((await err(e.run(req({ attachments: [{ mediaType: "application/pdf", data: "AAAA" }] }))))!.message).toContain("PDF");
  expect((await err(e.run(req({ model: "khong-co" }))))!.message).toContain('không có model "khong-co"');
  const noKey = engine([], null).e;
  const e2 = await err(noKey.run(req()));
  expect(e2).toBeInstanceOf(EngineError);
  expect(e2!.message).toContain("Chưa có API key");
  expect(e2!.retryable).toBe(false);
});

test("PiAiEngine maps provider errors: quota is not retryable, other errors are", async () => {
  let { e } = engine([fauxAssistantMessage([], { stopReason: "error", errorMessage: "429 RESOURCE_EXHAUSTED quota" })]);
  let x = (await e.run(req()).catch((y) => y)) as EngineError;
  expect(x.message).toContain("hạn mức");
  expect(x.retryable).toBe(false);
  ({ e } = engine([fauxAssistantMessage([], { stopReason: "error", errorMessage: "socket hang up" })]));
  x = (await e.run(req()).catch((y) => y)) as EngineError;
  expect(x.retryable).toBe(true);
});

test("PiAiEngine: a silent model times out with a clear message, Stop says 'Đã dừng.', and a stream that throws becomes an EngineError", async () => {
  reg = faux().f;
  // Stream không gửi gì cho tới khi bị hủy, rồi kết thúc như pi-ai: không ném lỗi, kết quả có stopReason "aborted".
  const silent = ((_m: unknown, _c: unknown, opts: { signal: AbortSignal }) => ({
    async *[Symbol.asyncIterator]() { if (!opts.signal.aborted) await new Promise<void>((r) => opts.signal.addEventListener("abort", () => r())); },
    result: async () => fauxAssistantMessage([], { stopReason: "aborted" }),
  })) as never;
  const make = (stream: never, idleMs = 5000) =>
    new PiAiEngine({ engine: "gemini", apiKey: async () => "k", resolveModel: (id) => reg!.getModel(id), stream, idleMs, totalMs: 5000 });

  const timedOut = (await make(silent, 40).run(req()).catch((y) => y)) as EngineError;
  expect(timedOut).toBeInstanceOf(EngineError);
  expect(timedOut.message).toContain("không phản hồi");
  expect(timedOut.retryable).toBe(true);

  // Dừng phải tới được stream ngay. Không tới thì lượt chỉ kết thúc khi watchdog hết idleMs, vẫn với "Đã dừng.", nên phải đo giờ.
  const ac = new AbortController();
  const t0 = Date.now();
  const stopping = make(silent, 3000).run(req({ signal: ac.signal })).catch((y) => y);
  ac.abort();
  expect(((await stopping) as EngineError).message).toBe("Đã dừng.");
  expect(Date.now() - t0).toBeLessThan(1000);

  const boom = (() => { throw new Error("không tìm thấy provider"); }) as never;
  const thrown = (await make(boom).run(req()).catch((y) => y)) as EngineError;
  expect(thrown).toBeInstanceOf(EngineError);
  expect(thrown.message).toContain("không tìm thấy provider");
  expect(thrown.retryable).toBe(true);
});

test("registry picks Gemini for roles set to gemini, reading the key from the key store; KeyStore keeps keys private", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-keys-"));
  const keys = new KeyStore(dir);
  expect(await keys.summary()).toEqual({ gemini: { set: false, last4: null } });
  await keys.set("gemini", "  AIza-secret-9876  ");
  expect(await keys.get("gemini")).toBe("AIza-secret-9876");
  expect(await keys.summary()).toEqual({ gemini: { set: true, last4: "9876" } });
  expect((await stat(join(dir, "keys.json"))).mode & 0o777).toBe(0o600);
  const resolve = createEngineResolver({}, keys);
  expect(resolve({ engine: "gemini", model: "gemini-2.5-flash", effort: "medium" })).toBeInstanceOf(PiAiEngine);
  expect(resolve({ engine: "claude", model: "sonnet", effort: "medium" }).id).toBe("claude");
  await keys.set("gemini", null);
  expect(await keys.get("gemini")).toBeNull();
});

test("jsonFromText prefers a ```json block and finds balanced JSON even with LaTeX braces in surrounding text", async () => {
  const { jsonFromText } = await import("../server/engines/pi");
  expect(jsonFromText('Công thức $\\frac{a}{b}$ rồi:\n```json\n{"markdown": "x"}\n```')).toEqual({ markdown: "x" });
  expect(jsonFromText('Xét $\\frac{1}{h}$. Đáp án: {"markdown": "có {ngoặc} trong chuỗi"} hết.')).toEqual({ markdown: "có {ngoặc} trong chuỗi" });
  expect(jsonFromText("không có gì")).toBeUndefined();
});
