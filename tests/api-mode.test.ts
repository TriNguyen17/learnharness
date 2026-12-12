import { afterEach, expect, test, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("the page keeps the mode it first saw; a later status in the other mode blocks writes until reload, whoever asked for it", async () => {
  const sent: { path: string; demo: string | null }[] = [];
  let demo = true;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    sent.push({ path: url, demo: new Headers(init.headers).get("x-lh-demo") });
    return url.endsWith("/status") ? json({ claude: { ok: true, version: "x", error: null }, demo }) : json({ ok: true });
  });
  const { api, serverModeChanged } = await import("../web/src/api");
  await api.status();
  sent.length = 0;
  await api.shutdown();
  expect(sent.at(-1)?.demo).toBe("1");
  // Server được thay bằng server thật; một chỗ khác (trang Cài đặt) đọc trạng thái trước thanh bên.
  demo = false;
  await api.status();
  expect(serverModeChanged()).toBe(true);
  sent.length = 0;
  await expect(api.shutdown()).rejects.toMatchObject({ status: 412 });
  expect(sent).toEqual([]);
});
