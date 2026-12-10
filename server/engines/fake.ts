import { EngineError, type Engine, type EngineRequest, type EngineResult } from "./types";

/** Engine giả cho test và chế độ LH_ENGINE=fake. */
export class FakeEngine implements Engine {
  readonly id = "fake" as const;
  readonly calls: EngineRequest[] = [];
  constructor(private readonly responder: (req: EngineRequest) => unknown | Promise<unknown>) {}

  async run(req: EngineRequest): Promise<EngineResult> {
    this.calls.push(req);
    if (req.signal.aborted) throw new EngineError("Đã dừng.", true);
    const output = await this.responder(req);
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
