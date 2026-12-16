import { expect, test } from "@playwright/test";

test("the app opens in demo mode", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Buổi học mới" })).toBeVisible();
});

test("a parked question names the step the teacher will answer it at, under the input and in the side panel", async ({ page }) => {
  await page.goto("/#/s/e2e-parked");
  await expect(page.getByText("Để sau (2): Đạo hàm của sin x là gì? (→ Độ dốc tại một điểm) · Vì sao h tiến về 0?")).toBeVisible();
  await expect(page.getByText('Đạo hàm của sin x là gì? (để sau, trả lời ở bước "Độ dốc tại một điểm")')).toBeAttached();
});

test("an edited prompt whose original changed is marked and shows the new original", async ({ page }) => {
  await page.goto("/#/settings");
  const teacher = page.getByRole("button", { name: /^teacher/ });
  await expect(teacher).toContainText("gốc đã đổi");
  await teacher.click();
  const note = page.getByRole("status").filter({ hasText: "Bản gốc của prompt này đã đổi" });
  await expect(note).toBeVisible();
  await note.getByText("Xem bản gốc mới").click();
  await expect(note.locator("pre")).toContainText("# Vai trò của bạn");
});

test("a lecture shows the quotes the app checked against the learner's material, with the material's name", async ({ page }) => {
  await page.goto("/#/s/e2e-parked");
  // Vào buổi học thì app mời bắt đầu phiên tập trung; bỏ qua như người học.
  await page.getByRole("button", { name: "Bỏ qua" }).click();
  await page.getByText("Trích từ tài liệu (1)").click();
  await expect(page.getByText("Độ dốc bằng độ tăng của y chia cho độ tăng của x.")).toBeVisible();
  await expect(page.getByText("giao-trinh.pdf")).toBeVisible();
});

test("'Báo sai' on a lecture is sent with a note, shown as reported, and still shown after a reload", async ({ page }) => {
  await page.goto("/#/s/e2e-parked");
  await page.getByRole("button", { name: "Bỏ qua" }).click();
  const lecture = page.locator("article").filter({ hasText: "Độ dốc của đường thẳng là tỉ số" });
  await lecture.getByRole("button", { name: "Báo sai" }).click();
  await page.getByRole("textbox", { name: "Sai ở đâu?" }).fill("Nhầm trục tung và trục hoành");
  await lecture.getByRole("button", { name: "Gửi", exact: true }).click();
  await expect(lecture.getByText("Đã báo sai")).toBeVisible();
  await page.reload();
  await expect(page.locator("article").filter({ hasText: "Độ dốc của đường thẳng là tỉ số" }).getByText("Đã báo sai")).toBeVisible();
});

test("the voice window fits the small Chrome window the desktop app opens (460×360), message and buttons included", async ({ page, request }) => {
  await page.addInitScript(() => {
    (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = class {
      onresult: ((e: unknown) => void) | null = null;
      start() { setTimeout(() => this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "đạo hàm của x bình phương" }], { isFinal: false })] }), 100); }
      stop() {}
    };
  });
  await page.setViewportSize({ width: 460, height: 360 });
  const { id } = await (await request.post("/api/voice")).json();
  await page.goto(`/#/voice/${id}`);
  await expect(page.getByText("đạo hàm của x bình phương")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(460);
  await expect(page.getByRole("button", { name: "Gửi" })).toBeInViewport({ ratio: 1 });
});

for (const width of [1300, 760]) {
  test(`the box of claims whose Obsidian note was deleted takes clicks above the graph (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const pending = { enabled: true, lastSync: null, waitingSessions: 0, pendingDeletes: [{ id: "c1", text: "Đạo hàm là giới hạn của tỉ số" }], errors: [] };
    const asked: unknown[] = [];
    await page.route("**/api/obsidian/sync", (r) => r.fulfill({ json: pending }));
    await page.route("**/api/obsidian/deletions", async (r) => {
      asked.push(r.request().postDataJSON());
      await r.fulfill({ json: { ...pending, actionErrors: [], done: 1 } });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Chọn từng mệnh đề" }).click({ timeout: 3000 });
    await page.getByRole("button", { name: "Khôi phục note: Đạo hàm là giới hạn của tỉ số" }).click({ timeout: 3000 });
    await page.getByRole("button", { name: "Xóa tất cả" }).click({ timeout: 3000 });
    await expect.poll(() => asked).toEqual([{ ids: ["c1"], action: "restore" }, { ids: ["c1"], action: "delete" }]);
    // Thanh công cụ của đồ thị vẫn bấm được.
    await page.getByRole("button", { name: "Tùy chọn đồ thị" }).click({ timeout: 3000 });
    await expect(page.getByRole("button", { name: "Nhập ghi chú" })).toBeVisible();
  });
}
