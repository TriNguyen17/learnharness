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

for (const width of [1300, 1000]) {
  test(`the deleted-notes box stays clickable while a claim's detail panel is open (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const at = "2026-12-10T00:00:00.000Z";
    const claim = { id: "c9", text: "Độ dốc tại một điểm là giới hạn", kind: "concept", subjectId: null, sources: [], evidence: { correct: 0, total: 0 }, createdAt: at, updatedAt: at };
    await page.route("**/api/graph", (r) => r.fulfill({ json: { version: 1, claims: [claim], edges: [] } }));
    const pending = { enabled: true, lastSync: null, waitingSessions: 0, pendingDeletes: [{ id: "c1", text: "Đạo hàm là giới hạn của tỉ số" }], errors: [] };
    const asked: unknown[] = [];
    await page.route("**/api/obsidian/sync", (r) => r.fulfill({ json: pending }));
    await page.route("**/api/obsidian/deletions", async (r) => {
      asked.push(r.request().postDataJSON());
      await r.fulfill({ json: { ...pending, actionErrors: [], done: 1 } });
    });
    await page.goto("/#/graph?c=c9");
    await expect(page.getByRole("complementary")).toBeVisible();
    await page.getByRole("button", { name: "Khôi phục tất cả" }).click({ timeout: 3000 });
    await page.getByRole("button", { name: "Xóa tất cả" }).click({ timeout: 3000 });
    await expect.poll(() => asked).toEqual([{ ids: ["c1"], action: "restore" }, { ids: ["c1"], action: "delete" }]);
  });
}

test("a card's late AI feedback or late save never lands in the card opened after it", async ({ page }) => {
  await page.route("**/api/cards/feedback", async (r) => {
    await new Promise((x) => setTimeout(x, 1500));
    await r.fulfill({ json: { ok: false, issues: ["Mặt trước của thẻ A mơ hồ"], front: "A đã sửa", back: "A sau đã sửa" } });
  });
  await page.goto("/#/cards");
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Viết thẻ" }).first().click();
  await dialog.getByLabel("Mặt trước").fill("Thẻ A");
  await dialog.getByLabel("Mặt sau").fill("Sau A");
  await dialog.getByRole("button", { name: "Nhờ AI góp ý" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Viết thẻ" }).first().click();
  await dialog.getByLabel("Mặt trước").fill("Thẻ B");
  await page.waitForTimeout(2000);
  await expect(dialog.getByText("Mặt trước của thẻ A mơ hồ")).toHaveCount(0);
  await expect(dialog.getByLabel("Mặt trước")).toHaveValue("Thẻ B");

  // Lưu thẻ B về muộn sau khi đã mở thẻ C: hộp của C vẫn mở, chữ đang viết không mất.
  await page.route("**/api/cards", async (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    await new Promise((x) => setTimeout(x, 1500));
    await r.fallback();
  });
  await dialog.getByLabel("Mặt sau").fill("Sau B");
  await dialog.getByRole("button", { name: "Lưu thẻ" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Viết thẻ" }).first().click();
  await dialog.getByLabel("Mặt trước").fill("Thẻ C");
  await page.waitForTimeout(2000);
  await expect(dialog.getByLabel("Mặt trước")).toHaveValue("Thẻ C");
  // Thẻ B vẫn được lưu và hiện trong danh sách.
  await page.keyboard.press("Escape");
  await expect(page.getByText("Thẻ B")).toBeVisible();
});

test("selecting text by dragging from a field out onto the backdrop keeps the card editor open", async ({ page }) => {
  await page.goto("/#/cards");
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Viết thẻ" }).first().click();
  const front = dialog.getByLabel("Mặt trước");
  await front.fill("Vì sao độ dốc tại một điểm phải lấy giới hạn?");
  const box = (await front.boundingBox())!;
  await page.mouse.move(box.x + box.width - 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(5, 5, { steps: 5 });
  await page.mouse.up();
  await expect(front).toHaveValue("Vì sao độ dốc tại một điểm phải lấy giới hạn?");
  await expect(dialog).toBeVisible();
  // Bấm hẳn vào nền (nhấn và nhả đều ở đó) thì vẫn đóng như trước.
  await page.mouse.click(5, 5);
  await expect(dialog).toBeHidden();
});

test("text typed in the new-session bar, the plan feedback box and a card recall survives leaving the page and coming back", async ({ page, request }) => {
  const away = async (hash: string) => {
    await page.evaluate(() => { location.hash = "#/overview"; });
    await page.waitForTimeout(300);
    await page.evaluate((h) => { location.hash = h; }, hash);
  };
  await page.goto("/");
  await page.getByRole("textbox", { name: "Bạn muốn học gì?" }).fill("Học đạo hàm từ đầu");
  await away("#/");
  await expect(page.getByRole("textbox", { name: "Bạn muốn học gì?" })).toHaveValue("Học đạo hàm từ đầu");

  await page.goto("/#/s/e2e-plan");
  const feedback = page.getByPlaceholder("Muốn sửa gì thì viết ở đây", { exact: false });
  await feedback.fill("Thêm ví dụ về vận tốc");
  await away("#/s/e2e-plan");
  await expect(feedback).toHaveValue("Thêm ví dụ về vận tốc");

  await request.post("/api/cards", { data: { front: "Đạo hàm là gì?", back: "Giới hạn của tỉ số", kind: "basic", claimId: null, sessionId: null, subjectId: null } });
  await page.goto("/#/review");
  const recall = page.getByPlaceholder("Thử nhớ lại", { exact: false });
  await recall.fill("Là độ dốc tại một điểm");
  await away("#/review");
  await expect(recall).toHaveValue("Là độ dốc tại một điểm");
});

test("leaving Settings with unsaved changes asks first; cancelling keeps the page and the change", async ({ page }) => {
  await page.goto("/#/settings");
  const work = page.getByRole("spinbutton", { name: "Số phút học" });
  await work.fill("45");
  await page.evaluate(() => { location.hash = "#/cards"; });
  await expect(page.getByText("Cài đặt có thay đổi chưa lưu", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Hủy" }).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(work).toHaveValue("45");
  await page.evaluate(() => { location.hash = "#/cards"; });
  await page.getByRole("button", { name: "Rời trang" }).click();
  await expect(page).toHaveURL(/#\/cards$/);
});

test("text read from a dropped photo of handwritten work lands in the practice draft even if the page was left while it was being read", async ({ page }) => {
  await page.route("**/api/transcribe", async (r) => {
    await new Promise((x) => setTimeout(x, 1500));
    await r.fulfill({ json: { text: "3x² là đạo hàm" } });
  });
  await page.goto("/#/s/e2e-practice");
  const box = page.getByPlaceholder("Làm ở đây", { exact: false });
  await box.fill("Thử quy tắc lũy thừa");
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "bai-lam.png", { type: "image/png" }));
    window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.getByText("đang chép bài làm", { exact: false })).toBeVisible();
  await page.evaluate(() => { location.hash = "#/overview"; });
  await page.waitForTimeout(2500);
  await page.evaluate(() => { location.hash = "#/s/e2e-practice"; });
  await expect(box).toHaveValue("Thử quy tắc lũy thừa\n\n3x² là đạo hàm");
});

test("without an Obsidian vault, notes are imported by choosing .md/.txt files in the import dialog", async ({ page }) => {
  let sent = "";
  await page.route("**/api/notes/import", async (r) => {
    sent = r.request().postDataBuffer()?.toString("latin1") ?? "";
    await r.fulfill({ json: { added: 2, touched: 3, notes: 1 } });
  });
  await page.goto("/#/graph");
  await page.getByRole("button", { name: "Tùy chọn đồ thị" }).click();
  await page.getByRole("button", { name: "Nhập ghi chú" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Chưa đặt vault Obsidian", { exact: false })).toBeVisible();
  await expect(dialog.getByText("thả file", { exact: false })).toHaveCount(0);
  await dialog.getByLabel("Chọn file ghi chú").setInputFiles({ name: "dao-ham.md", mimeType: "text/markdown", buffer: Buffer.from("# Đạo hàm\nĐộ dốc tại một điểm.") });
  await expect(dialog.getByText("dao-ham.md")).toBeVisible();
  await dialog.getByRole("button", { name: "Nhập vào đồ thị" }).click();
  await expect(dialog.getByText("Đã đọc 1 ghi chú", { exact: false })).toBeVisible();
  expect(sent).toContain('filename="dao-ham.md"');
});

test("with framing forbidden for the app, lesson illustrations (SVG and interactive) still render in their sandboxed frames", async ({ page }) => {
  const res = await page.goto("/#/s/e2e-parked");
  expect(res?.headers()["content-security-policy"]).toBe("frame-ancestors 'none'");
  await expect(page.frameLocator('iframe[title="Hình độ dốc"]').getByText("Hinh SVG hien")).toBeVisible();
  await expect(page.frameLocator('iframe[title="Kéo điểm"]').getByText("Script tuong tac da chay")).toBeVisible();
});

test("in a window narrower than 1100px the Settings save bar spans the full width, since the sidebar no longer takes room", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await page.goto("/#/settings");
  await page.getByRole("spinbutton", { name: "Số phút học" }).fill("45");
  const save = page.getByRole("button", { name: "Lưu cài đặt" });
  await expect(save).toBeVisible();
  const bar = save.locator("xpath=ancestor::div[contains(@class,'fixed')][1]");
  await expect.poll(async () => (await bar.boundingBox())?.x).toBe(0);
});

test("with unsaved profile edits, 'Phỏng vấn lại' asks before starting an interview; 'Hủy' starts nothing and leaves saving possible", async ({ page }) => {
  let interviews = 0;
  const profile = { version: 1, updatedAt: "2026-12-10T00:00:00.000Z", interviewSessionId: null, summary: "Học bằng ví dụ.", traits: [], teachingAdjustments: ["Dùng ví dụ cụ thể"], experiments: [], adaptedAt: null };
  await page.route("**/api/profile", (r) => (r.request().method() === "GET"
    ? r.fulfill({ json: { profile, calibration: { answered: 0, avgConfidence: null, accuracy: null, gap: null } } })
    : r.fulfill({ json: { ...profile, teachingAdjustments: ["Dùng ví dụ cụ thể", "Hỏi lại sau mỗi bước"], updatedAt: "2026-12-16T00:00:00.000Z" } })));
  await page.route("**/api/profile/interview", (r) => { interviews++; return r.fulfill({ status: 500, json: { error: "không nên gọi" } }); });
  await page.goto("/#/profile");
  const adjust = page.getByRole("textbox").nth(1);
  await adjust.fill("Dùng ví dụ cụ thể\nHỏi lại sau mỗi bước");
  await page.getByRole("button", { name: "Phỏng vấn lại" }).click();
  await expect(page.getByText("Hồ sơ có thay đổi chưa lưu", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Hủy" }).click();
  expect(interviews).toBe(0);
  await expect(page).toHaveURL(/#\/profile$/);
  const save = page.getByRole("button", { name: "Lưu chỉnh sửa" });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText("Đã lưu", { exact: true })).toBeVisible();
});

test("leaving Settings twice in a row with unsaved changes asks once, not with two stacked dialogs", async ({ page }) => {
  await page.goto("/#/settings");
  await page.getByRole("spinbutton", { name: "Số phút học" }).fill("45");
  await page.evaluate(async () => {
    location.hash = "#/cards";
    await new Promise((r) => setTimeout(r, 50));
    location.hash = "#/overview";
  });
  await expect(page.getByText("Cài đặt có thay đổi chưa lưu", { exact: false })).toHaveCount(1);
  await page.waitForTimeout(300);
  await expect(page.getByText("Cài đặt có thay đổi chưa lưu", { exact: false })).toHaveCount(1);
  await page.getByRole("button", { name: "Hủy" }).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByText("Cài đặt có thay đổi chưa lưu", { exact: false })).toHaveCount(0);
});

test("Profile does not report unsaved changes when an adjustment the AI wrote has trailing spaces or blank lines", async ({ page }) => {
  const profile = { version: 1, updatedAt: "2026-12-10T00:00:00.000Z", interviewSessionId: null, summary: "Học bằng ví dụ.", traits: [], teachingAdjustments: ["Dùng ví dụ cụ thể ", "Hỏi lại\n\nsau mỗi bước"], experiments: [], adaptedAt: null };
  await page.route("**/api/profile", (r) => r.fulfill({ json: { profile, calibration: { answered: 0, avgConfidence: null, accuracy: null, gap: null } } }));
  await page.goto("/#/profile");
  await expect(page.getByRole("button", { name: "Phỏng vấn lại" })).toBeVisible();
  await page.evaluate(() => { location.hash = "#/cards"; });
  await expect(page).toHaveURL(/#\/cards$/);
  await expect(page.getByText("Hồ sơ có thay đổi chưa lưu", { exact: false })).toHaveCount(0);
});

test("'Phỏng vấn lại' with unsaved edits: Back while it asks opens no second dialog, and leaving after agreeing (server still busy) asks nothing more", async ({ page }) => {
  const profile = { version: 1, updatedAt: "2026-12-10T00:00:00.000Z", interviewSessionId: null, summary: "Học bằng ví dụ.", traits: [], teachingAdjustments: ["Dùng ví dụ cụ thể"], experiments: [], adaptedAt: null };
  await page.route("**/api/profile", (r) => r.fulfill({ json: { profile, calibration: { answered: 0, avgConfidence: null, accuracy: null, gap: null } } }));
  await page.route("**/api/profile/interview", async (r) => {
    await new Promise((res) => setTimeout(res, 1500));
    return r.fulfill({ status: 500, json: { error: "máy chủ bận" } });
  });
  const dialog = page.getByText("Hồ sơ có thay đổi chưa lưu", { exact: false });
  await page.goto("/#/cards");
  await page.goto("/#/profile");
  await page.getByRole("textbox").nth(1).fill("Dùng ví dụ cụ thể\nHỏi lại sau mỗi bước");
  await page.getByRole("button", { name: "Phỏng vấn lại" }).click();
  await expect(dialog).toHaveCount(1);
  await page.evaluate(() => history.back());
  await page.waitForTimeout(300);
  await expect(dialog).toHaveCount(1);
  await expect(page).toHaveURL(/#\/profile$/);
  await page.getByRole("button", { name: "Rời trang" }).click();
  await expect(dialog).toHaveCount(0);
  // Đã đồng ý bỏ thay đổi, máy chủ còn đang tạo buổi: sang trang khác không hỏi lại.
  await page.evaluate(() => { location.hash = "#/overview"; });
  await expect(page).toHaveURL(/#\/overview$/);
  await page.waitForTimeout(300);
  await expect(dialog).toHaveCount(0);
});

test("after 'Phỏng vấn lại' fails, unsaved profile edits are guarded again", async ({ page }) => {
  const profile = { version: 1, updatedAt: "2026-12-10T00:00:00.000Z", interviewSessionId: null, summary: "Học bằng ví dụ.", traits: [], teachingAdjustments: ["Dùng ví dụ cụ thể"], experiments: [], adaptedAt: null };
  await page.route("**/api/profile", (r) => r.fulfill({ json: { profile, calibration: { answered: 0, avgConfidence: null, accuracy: null, gap: null } } }));
  await page.route("**/api/profile/interview", (r) => r.fulfill({ status: 500, json: { error: "máy chủ bận" } }));
  await page.goto("/#/profile");
  await page.getByRole("textbox").nth(1).fill("Dùng ví dụ cụ thể\nHỏi lại sau mỗi bước");
  await page.getByRole("button", { name: "Phỏng vấn lại" }).click();
  await page.getByRole("button", { name: "Rời trang" }).click();
  await expect(page.getByText("máy chủ bận")).toBeVisible();
  await page.evaluate(() => { location.hash = "#/cards"; });
  await expect(page.getByText("Hồ sơ có thay đổi chưa lưu", { exact: false })).toHaveCount(1);
  await expect(page).toHaveURL(/#\/profile$/);
});
