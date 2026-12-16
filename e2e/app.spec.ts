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
