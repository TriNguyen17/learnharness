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

test("the page takes its mode from the first answer it got, even if its first status read failed", async () => {
  const sent: (string | null)[] = [];
  let mode = "demo";
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    sent.push(new Headers(init.headers).get("x-lh-demo"));
    if (url.endsWith("/status")) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json", "x-lh-mode": mode } });
  });
  const { api, serverModeChanged } = await import("../web/src/api");
  // Trang Cài đặt tải dữ liệu từ server DEMO; lần đọc trạng thái lỗi.
  await api.settings();
  await api.status().catch(() => {});
  sent.length = 0;
  await api.shutdown();
  expect(sent.at(-1)).toBe("1");
  // Server được thay bằng server thật: phản hồi kế tiếp mang chế độ khác, trang ngừng ghi.
  mode = "real";
  await api.settings();
  expect(serverModeChanged()).toBe(true);
  await expect(api.shutdown()).rejects.toMatchObject({ status: 412 });
});

test("after the server refuses a write with 412 (mode changed), the page sends no more writes", async () => {
  let calls = 0;
  vi.stubGlobal("fetch", async () => { calls++; return new Response(JSON.stringify({ error: "đổi chế độ" }), { status: 412, headers: { "content-type": "application/json" } }); });
  const { api, serverModeChanged } = await import("../web/src/api");
  await expect(api.shutdown()).rejects.toMatchObject({ status: 412 });
  expect(serverModeChanged()).toBe(true);
  await expect(api.shutdown()).rejects.toMatchObject({ status: 412 });
  expect(calls).toBe(1);
});
