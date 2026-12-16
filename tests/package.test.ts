import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string>; scripts: Record<string, string> };

/** Mọi file .ts của thư mục, kể cả thư mục con. */
const tsFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? tsFiles(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []);

test("every package the server imports at run time, and tsx that npm start runs it with, is a dependency, so an install with --omit=dev still starts", () => {
  const used = new Set<string>();
  for (const f of [...tsFiles("server"), ...tsFiles("shared")]) {
    for (const m of readFileSync(f, "utf8").matchAll(/^import (?!type )[^;]*?from "([^".][^"]*)"/gm)) {
      if (m[1].startsWith("node:")) continue;
      used.add(m[1].startsWith("@") ? m[1].split("/").slice(0, 2).join("/") : m[1].split("/")[0]);
    }
  }
  expect([...used].filter((p) => !(p in pkg.dependencies))).toEqual([]);
  expect(pkg.scripts.start).toContain("tsx");
  expect(pkg.dependencies).toHaveProperty("tsx");
});
