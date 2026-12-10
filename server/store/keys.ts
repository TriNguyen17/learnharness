// API key của các hãng AI (engine qua pi-ai). Lưu trong máy ở <dir>/keys.json, quyền 600; API không bao giờ trả lại key.
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { PI_ENGINES, type PiEngineId } from "../engines/pi";
import { readJson, writeJsonAtomic } from "./files";

export const KeyProvider = z.enum(Object.keys(PI_ENGINES) as [PiEngineId, ...PiEngineId[]]);
const KeysFile = z.record(z.string(), z.string());

/** Khóa ghi nối đuôi, để hai lần lưu key không đè nhau. */
export class KeyStore {
  private readonly path: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(dir: string) {
    this.path = join(dir, "keys.json");
  }

  private async all(): Promise<Record<string, string>> {
    return (await readJson(this.path, KeysFile)) ?? {};
  }

  async get(engine: PiEngineId): Promise<string | null> {
    return (await this.all())[engine] ?? null;
  }

  /** Mỗi engine: đã có key chưa và 4 ký tự cuối, để Cài đặt hiện mà không lộ key. */
  async summary(): Promise<Record<PiEngineId, { set: boolean; last4: string | null }>> {
    const keys = await this.all();
    return Object.fromEntries(KeyProvider.options.map((e) => [e, { set: !!keys[e], last4: keys[e] ? keys[e].slice(-4) : null }])) as Record<PiEngineId, { set: boolean; last4: string | null }>;
  }

  /** key null hoặc rỗng là xóa. */
  set(engine: PiEngineId, key: string | null): Promise<void> {
    const run = this.queue.then(async () => {
      const keys = await this.all();
      const k = key?.trim();
      if (k) keys[engine] = k;
      else delete keys[engine];
      await writeJsonAtomic(this.path, keys, 0o600);
      // File cũ có thể được tạo trước khi có quyền 600.
      await chmod(this.path, 0o600);
    });
    this.queue = run.catch(() => {});
    return run;
  }
}
