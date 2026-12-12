import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

test("serve.sh writes demo-mode logs to the demo data folder, real-mode logs to the real one", async () => {
  const run = async (engine: string | null) => {
    const home = await mkdtemp(join(tmpdir(), "lh-serve-"));
    const env: Record<string, string> = { ...(process.env as Record<string, string>), HOME: home };
    delete env.LH_DATA_DIR;
    if (engine) env.LH_ENGINE = engine;
    else delete env.LH_ENGINE;
    // "node" giả (/bin/true): script chỉ chọn thư mục, ghi log rồi thoát ngay.
    execFileSync("bash", ["scripts/serve.sh", "4321", "/bin/true"], { env });
    return (name: string) => existsSync(join(home, ".local", "share", name, "server.log"));
  };
  const demo = await run("fake");
  expect(demo("learnharness-demo")).toBe(true);
  expect(demo("learnharness")).toBe(false);
  const real = await run(null);
  expect(real("learnharness")).toBe(true);
  expect(real("learnharness-demo")).toBe(false);
});
