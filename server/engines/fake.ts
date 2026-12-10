import { EngineError, safeDraft, type Engine, type EngineRequest, type EngineResult } from "./types";

/** Engine giả cho test và chế độ LH_ENGINE=fake. */
export class FakeEngine implements Engine {
  readonly id = "fake" as const;
  readonly calls: EngineRequest[] = [];
  /** draftSteps/draftDelayMs: chế độ demo gửi bản nháp chậm rãi để thấy chữ hiện dần; test giữ mặc định (4 đoạn, không trễ). */
  constructor(
    private readonly responder: (req: EngineRequest) => unknown | Promise<unknown>,
    private readonly opts: { draftSteps?: number; draftDelayMs?: number } = {},
  ) {}

  async run(req: EngineRequest): Promise<EngineResult> {
    this.calls.push(req);
    if (req.signal.aborted) throw new EngineError("Đã dừng.", true);
    const output = await this.responder(req);
    if (req.onDraft) {
      // Giả lập stream: gửi JSON thành các đoạn tiền tố, như ClaudeEngine gửi partial_json cộng dồn.
      const json = JSON.stringify(output) ?? "";
      const steps = this.opts.draftSteps ?? 4;
      for (let k = 1; k <= steps; k++) {
        if (this.opts.draftDelayMs) await new Promise((r) => setTimeout(r, this.opts.draftDelayMs));
        if (req.signal.aborted) throw new EngineError("Đã dừng.", true);
        safeDraft(req.onDraft, json.slice(0, Math.ceil((json.length * k) / steps)));
      }
    }
    return { output, usage: { input: 10, output: 5, cacheRead: 1, cacheWrite: 2 }, durationMs: 1, model: req.model };
  }
}

/** Trả lần lượt từng output; hết danh sách thì throw. */
export function scripted(outputs: unknown[]): FakeEngine {
  let i = 0;
  return new FakeEngine(() => {
    if (i >= outputs.length) throw new Error(`scripted: hết output (đã gọi ${i + 1} lần)`);
    return outputs[i++];
  });
}
