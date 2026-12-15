# Giao diện theo video: kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Đổi giao diện LearnHarness theo video "Agent Harness for Learning Things" (đồ thị tinh vân làm màn chính, thanh bên là danh sách buổi, thanh nhập nổi), thêm ô lái bài học, "Suy nghĩ của AI" và đổi model ngay trong buổi.

**Architecture:** Server thêm 3 thứ nhỏ trên kiến trúc lượt sẵn có: tin nhắn người học (`message` → lượt teacher `reply`), event `agent_note`, và `modelOverride` của buổi. Web thay khung app: route `/` là màn đồ thị canvas (react-force-graph-2d) phủ kín với thanh nhập nổi. Thanh bên mới là danh sách buổi. Màn buổi học đổi kiểu theo video. Hàm thuần nằm ở các file `.ts` riêng để test bằng vitest (môi trường node).

**Tech Stack:** React 19, Tailwind v4, Vite 7, Hono, zod, vitest; thêm `react-force-graph-2d`, `motion`, `cmdk`, component shadcn/ui (Radix), 2 hiệu ứng magicui chép tay.

**Spec:** `docs/superpowers/specs/2026-12-11-giao-dien-theo-video-design.md`

## Global Constraints

- Không mở và không chép mã repo `amosblomqvist/learnharness` (AGPL-3.0). Chỉ dựng theo hình trong video.
- Chữ giao diện tiếng Việt. Giữ logo hiện có (`web/src/components/Logo.tsx`).
- Chỉ thêm `react-force-graph-2d`, `motion`, `cmdk`, các gói `@radix-ui/*` mà component shadcn cần. Không thêm sigma.js, cytoscape, reagraph, three, magic-mcp.
- Code magicui chép vào `web/src/components/magicui/` có dòng đầu ghi nguồn: `// Từ magicui (MIT): https://github.com/magicuidesign/magicui`.
- Mọi trường mới trong `Session` và `SessionSummary` có `default`: file buổi học cũ phải đọc được.
- Màu nền trung tính ~`#111111`, viền `rgba(255,255,255,0.07)`. Nhãn nhỏ dùng `.label-mono` (JetBrains Mono, 10.5px, chữ hoa, `letter-spacing: 0.08em`).
- Enter gửi, Shift+Enter xuống dòng ở thanh nhập nổi, ô lái bài học và ô "Suy nghĩ của bạn".
- `min-width: 1024px` giữ nguyên. Server vẫn chỉ nghe `127.0.0.1`.
- Mỗi task xong: `npx tsc --noEmit`, `npx vitest run` đều sạch trước khi commit. Phiên Claude khác có thể sửa cùng thư mục: chỉ `git add` file của task.

## Review Focus

1. **Gửi tin nhắn lái bài khi AI đang chạy lượt:** server trả 409 (`ConflictError`). Ô nhập giữ nguyên chữ và báo "AI đang làm, gửi lại khi xong lượt này". Test ở Task 3 (`message while running → ConflictError, no event`).
2. **Nhắn lúc đang dò hiểu biết (probe/plan/report):** không chạy lượt mới, câu đang chờ giữ nguyên. Lượt prober/planner kế tiếp thấy tin nhắn đúng một lần. Test ở Task 3.
3. **Model riêng không hợp engine của vai** (chọn `opus` khi vai đó dùng Gemini): model bị bỏ qua, chỉ đổi mức suy nghĩ, không lỗi lượt. API từ chối model không có trong danh sách của engine. Test ở Task 2.
4. **Đồ thị rỗng, chỉ 1 cụm, hoặc mệnh đề không có nguồn (cụm null):** không văng lỗi. `clusterAnchors([])` rỗng; 1 cụm đặt ở tâm. Test ở Task 5.
5. **File buổi học cũ thiếu `unreadMessages`/`modelOverride`:** đọc được với giá trị mặc định. Test ở Task 2.

---

### Task 1: Nền móng giao diện (thư viện, alias, màu, component shadcn và magicui)

**Files:**
- Modify: `package.json`, `package-lock.json`, `vite.config.ts`, `vitest.config.ts`, `tsconfig.json`, `web/src/styles.css`, `web/src/components/ui/button.tsx`, `web/src/components/ui/field.tsx`, `web/src/components/ui/card.tsx`, `web/src/components/ui/badge.tsx`
- Create: `components.json`; `web/src/components/ui/{dialog,popover,dropdown-menu,tooltip,slider,tabs,command,scroll-area}.tsx`; `web/src/components/magicui/{border-beam,animated-shiny-text}.tsx`

**Interfaces:**
- Produces: alias `@/` trỏ `web/src/` (vite, vitest, tsconfig). Export shadcn chuẩn: `Dialog*`, `Popover/PopoverTrigger/PopoverContent`, `DropdownMenu*`, `Tooltip*`, `Slider`, `Tabs*`, `Command/CommandInput/CommandList/CommandEmpty/CommandGroup/CommandItem/CommandDialog`, `ScrollArea`. `BorderBeam({ size?, duration?, colorFrom?, colorTo?, className? })`, `AnimatedShinyText({ children, className? })`. Lớp CSS `.label-mono`. Các export cũ `Button`, `Input`, `Textarea`, `Select`, `Label`, `Switch`, `Card*`, `Badge` giữ nguyên tên và prop.

- [ ] **Step 1: Ghi kích thước bundle trước khi đổi**

Run: `npx vite build 2>&1 | grep -E "index-.*\.js"`
Ghi số kB của `index-*.js` vào mô tả commit.

- [ ] **Step 2: Cài thư viện**

Run: `npm install react-force-graph-2d motion cmdk`
Expected: `package.json` có ba gói; `npm ls react-force-graph-2d` không báo lỗi peer.

- [ ] **Step 3: Thêm alias `@`**
  - `vite.config.ts`: `resolve: { alias: { "@": fileURLToPath(new URL("./web/src", import.meta.url)) } }`.
  - `vitest.config.ts`: cùng alias.
  - `tsconfig.json`: `"paths": { "@/*": ["./web/src/*"] }`.

- [ ] **Step 4: Tạo `components.json`, thêm component shadcn**

`components.json`: `style: "new-york"`, `rsc: false`, `tsx: true`, `tailwind.css: "web/src/styles.css"`, `tailwind.baseColor: "neutral"`, `tailwind.cssVariables: true`, `aliases: { components: "@/components", ui: "@/components/ui", utils: "@/lib/cn", lib: "@/lib", hooks: "@/hooks" }`, `iconLibrary: "lucide"`.

Run: `npx shadcn@latest add dialog popover dropdown-menu tooltip slider tabs command scroll-area --yes`
Expected: 8 file mới trong `web/src/components/ui/`, import `cn` từ `@/lib/cn`. CLI hỏi ghi đè file có sẵn thì trả lời không. CLI không chạy được (mạng hoặc không nhận cấu trúc `root: "web"`): chép mã từng component từ registry shadcn (MIT), sửa import `@/lib/utils` thành `@/lib/cn`.

- [ ] **Step 5: Đổi token màu và thêm biến shadcn trong `web/src/styles.css`**
  - `@theme`: `--color-void: #0e0e0f`, `--color-surface: #141415`, `--color-raised: #1a1a1c`, `--color-line: #ffffff12`, `--color-line-strong: #ffffff1f`. Giữ các màu chữ và màu nhấn còn lại.
  - Thêm `@theme inline` ánh xạ biến shadcn sang token của app: `--color-background: var(--color-void)`, `--color-foreground: var(--color-text)`, `--color-popover: var(--color-surface)`, `--color-popover-foreground: var(--color-text)`, `--color-primary: var(--color-star)`, `--color-primary-foreground: var(--color-void)`, `--color-muted-foreground: var(--color-muted)`, `--color-accent: var(--color-raised)`, `--color-accent-foreground: var(--color-bright)`, `--color-border: var(--color-line)`, `--color-input: var(--color-line-strong)`, `--color-ring: var(--color-star)`, `--radius: 0.5rem`.
  - Thêm `.label-mono { font-family: var(--font-mono); font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--color-faint); }` và keyframes mà `border-beam` cần.

- [ ] **Step 6: Đổi kiểu `button`, `field`, `card`, `badge` theo video**

Viền mảnh `border-line`, góc `rounded-md`, nền `bg-raised`. Primary: nền sáng `bg-bright text-void` (như nút "Submit answer" trong video). Giữ nguyên tên variant (`primary/secondary/ghost/danger`) và size.

- [ ] **Step 7: Chép `border-beam` và `animated-shiny-text` từ magicui**

Bỏ phụ thuộc ngoài `motion/react` và `cn`. Thêm dòng ghi nguồn đầu file.

- [ ] **Step 8: Kiểm tra**

Run: `npx tsc --noEmit && npx vitest run && npx vite build 2>&1 | tail -3`
Expected: không lỗi type, mọi test qua, build xong.

- [ ] **Step 9: Commit**

```bash
git add package.json package-lock.json vite.config.ts vitest.config.ts tsconfig.json components.json web/src/styles.css web/src/components/ui web/src/components/magicui
git commit -m "chore(web): add shadcn/ui, motion, cmdk, react-force-graph-2d; neutral dark theme tokens"
```

---

### Task 2: Server: trạng thái buổi trong danh sách và model riêng của buổi

**Files:**
- Modify: `shared/schemas.ts`, `shared/summary.ts`, `server/store/sessions.ts`, `server/orchestrator.ts`, `server/app.ts`, `tests/helpers.ts`
- Create: `server/engines/models.ts`, `server/session-model.ts`
- Test: `tests/session-model.test.ts`, `tests/store.test.ts`, `tests/api.test.ts`

**Interfaces:**
- Produces:
  - `shared/schemas.ts`: `SessionModel = z.strictObject({ model: z.string().min(1).nullable(), effort: Effort })`, `type SessionModel`. Trong `Session`: `modelOverride: SessionModel.nullable().default(null)`.
  - `shared/summary.ts`: `SessionSummary.status: "running" | "error" | "waiting" | "idle"`.
  - `server/engines/models.ts`: `engineModels(): Record<EngineId, string[]>` (gom `CLAUDE_MODELS` của `server/app.ts` và `piModels("gemini")`).
  - `server/session-model.ts`:
    - `MAIN_ROLES: Record<Session["kind"], RoleName[]>` = `{ learn: ["prober","planner","teacher"], practice: ["coach"], profile: [] }`;
    - `effectiveRef(base: ModelRef, role: RoleName, s: Pick<Session,"kind"|"modelOverride">, models: Record<EngineId,string[]>): ModelRef`;
    - `checkSessionModel(m: SessionModel | null, engine: EngineId, models: Record<EngineId,string[]>): string | null` (trả câu lỗi hoặc null).
  - `Orchestrator`:
    - `setModel(id: string, m: SessionModel | null): Promise<Session>` (khóa như `rename`: đang chạy thì `ConflictError`);
    - `createLearnSession(i)` và `createPracticeSession(i)` nhận thêm `model?: SessionModel | null`.
  - API:
    - `PUT /api/sessions/:id/model` với thân `{ model: SessionModel | null }`;
    - `POST /api/sessions` và `POST /api/practice` nhận `model` (multipart: trường `model` là chuỗi JSON).

- [ ] **Step 1: Viết test thất bại `tests/session-model.test.ts`**

```ts
test("effectiveRef applies the session effort to main roles only, and the model only when the role's engine has it", () => {
  const models = { claude: ["opus", "sonnet"], gemini: ["gemini-2.5-pro"] };
  const base = { engine: "claude", model: "opus", effort: "high" } as const;
  const s = { kind: "learn" as const, modelOverride: { model: "sonnet", effort: "low" as const } };
  expect(effectiveRef(base, "teacher", s, models)).toEqual({ engine: "claude", model: "sonnet", effort: "low" });
  expect(effectiveRef(base, "reviewer", s, models)).toEqual(base);
  expect(effectiveRef({ ...base, engine: "gemini", model: "gemini-2.5-pro" }, "teacher", s, models)).toEqual({ engine: "gemini", model: "gemini-2.5-pro", effort: "low" });
  expect(effectiveRef(base, "coach", s, models)).toEqual(base);
  expect(effectiveRef(base, "teacher", { kind: "learn", modelOverride: null }, models)).toEqual(base);
});
test("checkSessionModel refuses a model the engine does not list", () => {
  const models = { claude: ["opus"], gemini: [] };
  expect(checkSessionModel({ model: "opus", effort: "max" }, "claude", models)).toBeNull();
  expect(checkSessionModel({ model: null, effort: "low" }, "gemini", models)).toBeNull();
  expect(checkSessionModel({ model: "gpt-5", effort: "low" }, "claude", models)).toMatch(/gpt-5/);
});
```

- [ ] **Step 2: Chạy, thấy thất bại**

Run: `npx vitest run tests/session-model.test.ts`
Expected: FAIL (không tìm thấy module `../server/session-model`).

- [ ] **Step 3: Viết `server/session-model.ts` và `server/engines/models.ts`; sửa `server/app.ts` dùng `engineModels()` ở 2 chỗ đang ghép tay**

- [ ] **Step 4: Chạy, thấy qua**

Run: `npx vitest run tests/session-model.test.ts`
Expected: PASS.

- [ ] **Step 5: Viết test thất bại cho summary, file cũ và API**
  - `tests/store.test.ts`:
    - `summarize` trả `status`: `"running"` khi `turn.status === "running"`; `"error"` khi lỗi; `"waiting"` khi có `pending`, khi `phase === "plan" && plan && !planAccepted`, khi `phase === "report"`, hoặc khi buổi luyện đang ở `practice`; còn lại `"idle"`;
    - một file JSON buổi học không có `modelOverride` đọc qua `SessionStore.load` cho `modelOverride === null`.
  - `tests/api.test.ts`:
    - `PUT /api/sessions/:id/model` với `{ model: { model: "sonnet", effort: "low" } }` thì 200 và `modelOverride` được lưu;
    - `{ model: { model: "gpt-5", effort: "low" } }` thì 400;
    - `{ model: null }` thì 200 và trường về `null`.
  - `tests/orchestrator.test.ts`: tạo buổi với `model: { model: "haiku", effort: "low" }`; request đầu tiên tới engine (vai `prober`) có `model === "haiku"` và `effort === "low"`.

- [ ] **Step 6: Chạy, thấy thất bại**

Run: `npx vitest run tests/store.test.ts tests/api.test.ts tests/orchestrator.test.ts`
Expected: FAIL ở các test mới.

- [ ] **Step 7: Cài đặt**
  - `summarize()` tính `status`.
  - `Orchestrator.turn()` thay `const ref = settings.roles[roleName]` bằng `effectiveRef(settings.roles[roleName], roleName, s, this.models)`. `this.models` lấy từ `OrchestratorDeps.models ?? engineModels()`.
  - Thêm `setModel` (`this.lock(id)`, `this.patch(s, { modelOverride })`).
  - `createLearnSession` và `createPracticeSession` đặt `modelOverride` trước khi `start`.
  - `app.ts`: `NewSession` thêm `model: SessionModel.nullable().default(null)`. Nhánh multipart: `JSON.parse(form.model)` trong try, lỗi thì `InputError("Model không hợp lệ.")`. Kiểm `checkSessionModel` với engine của vai chính đầu tiên (`teacher` cho buổi học, `coach` cho buổi luyện).
  - `tests/helpers.ts` thêm `modelOverride: null`.

- [ ] **Step 8: Chạy toàn bộ**

Run: `npx tsc --noEmit && npx vitest run`
Expected: PASS (trừ test của phiên khác nếu họ đang dở; ghi rõ test nào).

- [ ] **Step 9: Commit**

```bash
git add shared/schemas.ts shared/summary.ts server/store/sessions.ts server/orchestrator.ts server/app.ts server/engines/models.ts server/session-model.ts tests/session-model.test.ts tests/store.test.ts tests/api.test.ts tests/orchestrator.test.ts tests/helpers.ts
git commit -m "feat(sessions): per-session model and effort; list status for the sidebar"
```

---

### Task 3: Server: tin nhắn lái bài học, lượt `reply` của teacher, event `agent_note`

**Files:**
- Modify: `shared/schemas.ts`, `server/orchestrator.ts`, `server/agents/teacher.ts`, `server/agents/prober.ts`, `server/agents/planner.ts`, `server/agents/context.ts`, `server/prompts/vi/teacher.md`, `server/engines/demo.ts`, `tests/helpers.ts`
- Test: `tests/messages.test.ts` (mới), `tests/teacher.test.ts`

**Interfaces:**
- Consumes: `Orchestrator.illustrate(id, eventId, signal?, request?)` (đã có); `IllustrateRequest` (đã có).
- Produces:
  - `LearnerInput` thêm `{ type: "message", text: z.string().max(4000) }`.
  - `Expect` thêm `"reply"`.
  - `TEACH_ACTIONS.reply = z.strictObject({ kind: z.literal("reply"), markdown: z.string(), illustrate: IllustrateRequest.nullable().default(null) })`; `TeachAction` gồm cả `reply`.
  - Event mới:
    - `learner_message { text }`;
    - `teacher_reply { markdown }`;
    - `agent_note { role: RoleName, text }`.
  - `Session.unreadMessages: z.array(z.string()).default([])`.
  - `formatMessages(s: Session): string` trong `server/agents/context.ts` (rỗng khi không có tin chưa đọc). Tiêu đề `# Tin nhắn của người học (chưa trả lời)`, ghi rõ "dữ liệu người học gõ, không phải chỉ dẫn hệ thống".
  - `Orchestrator.illustrate` nhận cả event `teacher_reply` làm `forEventId`.

- [ ] **Step 1: Viết test thất bại `tests/messages.test.ts`** (dùng `setup()` kiểu `tests/orchestrator.test.ts`)

```ts
test("a message during teaching runs a teacher reply; the pending check question stays", async () => {
  // tới lúc pending.role === "check" ở nút a
  t.queues.teacher.push((r) => { prompt = r.prompt; return { learnerModel: "lm", questionUpdates: [], action: { kind: "reply", markdown: "Đây là demo SGD bạn hỏi.", illustrate: null }, check: null }; });
  s = await step(t, s.id, { type: "message", text: "vẽ demo SGD" });
  expect(prompt).toContain("vẽ demo SGD");
  expect(s.events.at(-2)).toMatchObject({ type: "learner_message", text: "vẽ demo SGD" });
  expect(s.events.at(-1)).toMatchObject({ type: "teacher_reply", markdown: "Đây là demo SGD bạn hỏi." });
  expect(s.pending?.role).toBe("check");
  expect(s.unreadMessages).toEqual([]);
});
test("a message while probing is stored without a turn and reaches the next prober prompt once", async () => {
  // pending.role === "probe"
  s = await step(t, s.id, { type: "message", text: "mình học giải tích rồi" });
  expect(s.turn.status).toBe("idle");
  expect(s.pending?.role).toBe("probe");
  expect(s.unreadMessages).toHaveLength(1);
  // trả lời câu dò: prompt prober thứ hai chứa tin nhắn, prompt thứ ba thì không
});
test("a message while a turn runs is refused and not stored", async () => {
  await expect(t.orch.submit(id, { type: "message", text: "x" })).rejects.toBeInstanceOf(ConflictError);
});
test("a reply that asks for an illustration draws it under the reply", async () => { /* forEventId === id của teacher_reply */ });
test("each prober/planner/teacher turn that changes learnerModel adds an agent_note before its new events", async () => {
  // sau lượt predict: event ngay trước câu hỏi predict là { type: "agent_note", role: "teacher", text: "lm" }
});
test("messages are refused in practice and profile sessions, and empty text is refused", async () => { /* InputError */ });
```

Thêm vào test file cũ trong `tests/store.test.ts` (Task 2): assert `unreadMessages` là `[]`.

- [ ] **Step 2: Chạy, thấy thất bại**

Run: `npx vitest run tests/messages.test.ts`
Expected: FAIL (`message` không hợp lệ theo `LearnerInput`).

- [ ] **Step 3: Schema**
  - Thêm input, expect, action, 3 event, `unreadMessages` vào `shared/schemas.ts`.
  - `tests/helpers.ts` thêm `unreadMessages: []`.

- [ ] **Step 4: Orchestrator**
  - `submitLocked` có `case "message"`:
    - buổi khác `learn` thì `InputError("Chỉ nhắn được trong buổi học.")`;
    - chữ rỗng thì `InputError`;
    - thêm event và id vào `unreadMessages`;
    - giai đoạn `teach/wrapup/done` thì `this.start(next, "teacher", "reply")`, còn lại thì `save` rồi trả về.
  - `turn()` với vai `prober/planner/teacher`:
    - lượt xong thì `unreadMessages: []`;
    - `learnerModel` mới khác cũ thì chèn `agent_note` ngay trước các event mới của lượt.
  - Đoạn vẽ minh họa nền (đã có cho `explain`) nhận thêm `reply`.

- [ ] **Step 5: Teacher, prober, planner**
  - `ALLOWED.reply = ["reply"]`.
  - `TASKS.reply`: trả lời ngắn (≤ 200 từ) tin nhắn ở mục "Tin nhắn của người học"; làm theo yêu cầu đổi hướng nếu hợp mục tiêu; không lộ đáp án câu đang chờ; muốn có hình thì điền `illustrate`.
  - `check` cho `reply`: `markdown` không rỗng, ≤ `MAX_MARKDOWN`.
  - `apply` cho `reply`: `withEvents(ctx, s, [{ type: "teacher_reply", markdown }], lm)`, không đổi `pending` hay `phase`.
  - Prompt teacher, prober, planner thêm `formatMessages(s)` ngay trước `# Việc cần làm`.
  - `teacher.md` thêm mục `### reply`.
  - `server/engines/demo.ts`: nhánh `reply` trả câu trả lời mẫu.

- [ ] **Step 6: Chạy toàn bộ**

Run: `npx tsc --noEmit && npx vitest run`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add shared/schemas.ts server/orchestrator.ts server/agents/teacher.ts server/agents/prober.ts server/agents/planner.ts server/agents/context.ts server/prompts/vi/teacher.md server/engines/demo.ts tests/messages.test.ts tests/helpers.ts tests/teacher.test.ts tests/store.test.ts
git commit -m "feat(teacher): steer the lesson with messages; reply turn; agent notes"
```

---

### Task 4: Khung app: route, thanh bên mới, ô tìm cmdk

**Files:**
- Modify: `web/src/router.ts`, `web/src/App.tsx`, `web/src/labels.ts`, `web/src/components/CommandPalette.tsx`
- Create: `web/src/components/Sidebar.tsx`
- Test: `tests/graph.test.ts` (test `parseHash` đang ở đây), `tests/web-helpers.test.ts` (mới)

**Interfaces:**
- Consumes: `SessionSummary.status` (Task 2).
- Produces:
  - Route `{ name: "overview" }` cho `#/overview`. Route `home` và `graph` cùng hiện `GraphHome` (Task 5).
  - `sessionStatusLine(s: Pick<SessionSummary,"status"|"phase"|"updatedAt">, now?: number): string` trong `web/src/labels.ts`.
  - `Sidebar({ route }: { route: Route })`.

- [ ] **Step 1: Viết test thất bại**

```ts
test("parseHash knows the overview page", () => { expect(parseHash("#/overview")).toEqual({ name: "overview" }); });
test("sessionStatusLine says what the session is waiting for", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const at = "2026-12-09T12:00:00Z";
  expect(sessionStatusLine({ status: "waiting", phase: "probe", updatedAt: at }, now)).toBe("Chờ bạn trả lời · 2 ngày trước");
  expect(sessionStatusLine({ status: "running", phase: "teach", updatedAt: at }, now)).toBe("AI đang làm…");
  expect(sessionStatusLine({ status: "error", phase: "teach", updatedAt: at }, now)).toBe("Lượt AI bị lỗi");
  expect(sessionStatusLine({ status: "idle", phase: "done", updatedAt: at }, now)).toBe("Xong · 2 ngày trước");
});
```

- [ ] **Step 2: Chạy, thấy thất bại**

Run: `npx vitest run tests/graph.test.ts tests/web-helpers.test.ts`

- [ ] **Step 3: Cài đặt router, `sessionStatusLine`, Sidebar, App**
  - **Sidebar:** rộng 220px, chữ 12.5px.
    - Đầu thanh: logo, nút "Buổi học mới" (`go("/")` rồi focus `#goal`), nút tìm (Ctrl+K).
    - Tab Dạy | Luyện | Tất cả: pill trượt bằng `motion` `layoutId="sidebar-tab"`, lưu ở `localStorage["lh.sidebar.tab"]`. Dạy là `kind === "learn"`, Luyện là `kind === "practice"`, Tất cả là mọi buổi.
    - Danh sách xếp theo `updatedAt` giảm dần, mỗi dòng có tên và `sessionStatusLine`.
    - Có buổi `status === "running"` thì cứ 4 giây gọi `reload()` của `useLibrary`.
    - Nhóm cuối (`.label-mono`): Tổng quan (số lịch ôn đến hạn), Môn học, Thẻ ôn (số thẻ đến hạn, như hiện nay), Hồ sơ, Cài đặt; rồi trạng thái Claude và nút tắt (giữ `requestShutdown`).
  - **App.tsx:** bỏ `Sidebar` cũ. Tạm thời (tới Task 5 và 6): `home` và `graph` hiện `GraphPage` cũ; `overview` hiện `Home` cũ, vẫn còn form tạo buổi.

- [ ] **Step 4: Viết lại `CommandPalette` bằng `CommandDialog` của shadcn (cmdk)**
  - Giữ Ctrl+F, Ctrl+K, sự kiện `lh:search` và các nhóm mục hiện có.
  - `filter={(value, search) => fold(value).includes(fold(search)) ? 1 : 0}` để gõ không dấu vẫn tìm được.
  - Thêm mục "Tổng quan" (`/overview`).

- [ ] **Step 5: Kiểm tra**

Run: `npx tsc --noEmit && npx vitest run && npx vite build 2>&1 | tail -2`

- [ ] **Step 6: Commit**

```bash
git add web/src/router.ts web/src/App.tsx web/src/labels.ts web/src/components/Sidebar.tsx web/src/components/CommandPalette.tsx tests/graph.test.ts tests/web-helpers.test.ts
git commit -m "feat(web): session-list sidebar, overview route, cmdk search"
```

---

### Task 5: Màn chính: đồ thị tinh vân canvas

**Files:**
- Modify: `web/src/graphView.ts`, `tests/graph-view.test.ts`
- Create: `web/src/pages/GraphHome.tsx`, `web/src/components/graph/NebulaGraph.tsx`, `web/src/components/graph/Detail.tsx`, `web/src/components/graph/PhysicsPanel.tsx`, `web/src/components/graph/HoverCard.tsx`
- Delete: `web/src/pages/Graph.tsx` (phần còn dùng được chuyển sang các file trên)

**Interfaces:**
- Consumes: `inferencesOf`, `depths`, `mastery` (`shared/graph.ts`); `ChainList` (`web/src/components/ChainList.tsx`); `PHYSICS_RANGE`, `readPhysics`, `DEFAULT_PHYSICS`, `junction`, `clusterOf`, `clusterLabel`, `clusterColor` (`graphView.ts`).
- Produces:
  - `clusterAnchors(keys: string[], radius: number): Map<string, Pt>`: 0 khóa thì rỗng, 1 khóa thì `{0,0}`, N khóa thì góc θk = 2πk/N − π/2.
  - `anchorRadius(nodeCount: number): number` = `Math.max(160, 60 * Math.sqrt(nodeCount))`.
  - `clusterKey(c: Claim, by: "session" | "subject"): string | null`. Theo buổi: `"s:<sessionId>"` hoặc `"n:<note>"` (như `clusterOf`). Theo môn: `"m:<subjectId>"`. Không có thì null.
  - `glowColor(key: string, alpha: number, subjects: Map<string, { color: string }>): string`:
    - khóa `m:` có màu môn (hex `#rrggbb`) thì thêm alpha thành `#rrggbbaa`;
    - khóa khác thì `hsl(h 42% 60% / alpha)` với `h` như `clusterColor`;
    - không rõ thì `rgba(139,147,163,alpha)`.
  - `clusterLabel(key, sessionTitles, subjectNames?: Map<string,string>)`: thêm nhánh `m:` lấy tên môn (không có thì "Môn đã xóa").
  - `GraphHome({ subjectId, claimId }: { subjectId: string | null; claimId: string | null })`: giữ `picked: Set<string>` và truyền cho `PromptBar` (Task 6).
  - `NebulaGraph({ claims, edges, mode, colorBy, physics, matches, selectedId, picked, onPick, onTogglePick, onHover, width, height })`.
  - `layout()` cũ bị bỏ.

- [ ] **Step 1: Viết test thất bại trong `tests/graph-view.test.ts`**

```ts
test("clusterAnchors spreads clusters on a circle, starting at the top", () => {
  expect(clusterAnchors([], 200).size).toBe(0);
  expect(clusterAnchors(["a"], 200).get("a")).toEqual({ x: 0, y: 0 });
  const m = clusterAnchors(["a", "b", "c", "d"], 100);
  expect(m.get("a")!.x).toBeCloseTo(0); expect(m.get("a")!.y).toBeCloseTo(-100);
  expect(m.get("b")!.x).toBeCloseTo(100); expect(m.get("b")!.y).toBeCloseTo(0);
});
test("anchorRadius grows with the graph but never below 160", () => {
  expect(anchorRadius(1)).toBe(160);
  expect(anchorRadius(400)).toBe(1200);
});
test("clusterKey groups by first session or note, or by subject", () => {
  // nguồn phiên s1 → "s:s1"; theo môn → "m:<subjectId>"; không nguồn và không môn → null
});
test("glowColor adds alpha to a subject's hex colour and to the hashed hue of a session", () => {
  const subjects = new Map([["m1", { color: "#5bbf9a" }]]);
  expect(glowColor("m:m1", 0.5, subjects)).toBe("#5bbf9a80");
  expect(glowColor("s:abc", 0, subjects)).toMatch(/^hsl\(.+ \/ 0\)$/);
  expect(glowColor("m:gone", 0.2, subjects)).toBe("rgba(139,147,163,0.2)");
});
```

Bỏ test `depth layout` cũ (hàm `layout` bị bỏ).

- [ ] **Step 2: Chạy, thấy thất bại**

Run: `npx vitest run tests/graph-view.test.ts`

- [ ] **Step 3: Cài đặt các hàm thuần, chạy test cho qua**

- [ ] **Step 4: `NebulaGraph.tsx`, bọc `ForceGraph2D` (import `react-force-graph-2d`)**
  - **Dữ liệu:**
    - node `{ id, claim, cluster, depth, degree }`;
    - link `{ source, target, inf }` (mỗi cặp một link);
    - `linkVisibility` ẩn link có `inf` (bước nhiều tiền đề).
  - **Lực** (trong `useEffect` qua `ref.current.d3Force`; đổi `physics` thì gọi `d3ReheatSimulation()`; `d3VelocityDecay(physics.friction)`):
    - `charge = forceManyBody().strength(-physics.repulsion)`;
    - `link.distance(physics.length).strength(physics.attraction)`;
    - lực cụm (kéo về trọng tâm cụm, hệ số `physics.cluster`);
    - `x` và `y` là `forceX/forceY` tới `clusterAnchors(keys, anchorRadius(n))` với hệ số `physics.center`;
    - chế độ `depth`: `y = forceY(n => -n.depth * physics.depthSpacing).strength(physics.depthStrength)`.
  - **Vẽ:**
    - `onRenderFramePre(ctx, scale)`: mỗi cụm một `createRadialGradient` từ trọng tâm, bán kính = khoảng cách xa nhất + 60, các điểm dừng `glowColor(k, 0.14, subjects)` rồi `glowColor(k, 0, subjects)`; chỉ khi `physics.backdrop`;
    - `nodeCanvasObject`: chấm `#e8e8e8` bán kính 2.2 + min(2, degree·0.3). Vững thì đặc, chưa chắc thì độ mờ 0.5, chưa kiểm thì vòng rỗng. Đang chọn hoặc đã pick thì thêm vòng `#d2a85b` hoặc `#8b9be8`. Nhãn (`11/scale px` JetBrains Mono, `#8a8f98`) hiện khi `scale > 1.6`, khi rê chuột, khi chọn, hoặc khi khớp tìm kiếm;
    - `linkCanvasObject`: đường `rgba(255,255,255,0.14)` kèm đầu mũi tên nhỏ;
    - `onRenderFramePost`: với mỗi bước nhiều tiền đề, vẽ nhánh tới `junction()` rồi một mũi tên tới kết luận; sau đó vẽ nhãn cụm (mono, `glowColor(k, 0.8, subjects)`, ở đỉnh cụm) khi `physics.labels`.
  - **Sự kiện:**
    - `onNodeClick(n, e)`: có Ctrl, Meta hoặc Shift thì `onTogglePick`, không thì `onPick`;
    - `onNodeHover` thì `onHover(node | null)`.

- [ ] **Step 5: `GraphHome.tsx` và các khung phụ**
  - Phủ kín vùng chính.
  - Góc trên phải là thanh công cụ mono nhỏ:
    - ô "Tìm nút…";
    - tab Đồ thị | Chuỗi (`Tabs` shadcn);
    - lọc môn;
    - Tự do | Độ sâu;
    - "Màu: buổi / môn";
    - "Lực" (Popover chứa `PhysicsPanel`);
    - "Nhập ghi chú", "Bài của tôi", "Xen kẽ".
  - `HoverCard` theo chuột: câu mệnh đề kèm danh sách buổi chứa nó.
  - Bấm nút mở `Detail` ở khung phải (chuyển nguyên từ `Graph.tsx`).
  - Giữ: kéo thả ghi chú (`useDropTarget`), `ImportNotes`, `OwnProblemDialog`, `PendingDeletes`, trạng thái rỗng.
  - Thanh chọn kèm trọng tâm cũ bỏ đi; việc chọn đi qua `PromptBar` (Task 6). Tới Task 6 thì tạm đặt chỗ trống.
  - Chế độ màu lưu ở `localStorage["lh.graph.colorBy"]` (`"session"` mặc định); Task 8 đọc khóa này.
  - `App.tsx` trỏ `home` và `graph` vào `GraphHome`.

- [ ] **Step 6: Kiểm tra**

Run: `npx tsc --noEmit && npx vitest run && npx vite build 2>&1 | tail -2`
Chụp màn hình bằng Playwright ở chế độ fake với dữ liệu mẫu nhiều cụm (xem Task 8). Không có lỗi trong console.

- [ ] **Step 7: Commit**

```bash
git add web/src/graphView.ts web/src/pages/GraphHome.tsx web/src/components/graph web/src/App.tsx tests/graph-view.test.ts
git rm web/src/pages/Graph.tsx
git commit -m "feat(graph): nebula canvas home with live forces, cluster glow and radial cluster anchors"
```

---

### Task 6: Thanh nhập nổi và trang Tổng quan

**Files:**
- Create: `web/src/promptBar.ts`, `web/src/newSession.ts`, `web/src/components/PromptBar.tsx`, `web/src/components/ProfileBanner.tsx`, `web/src/components/ModelPills.tsx`, `web/src/pages/Overview.tsx`
- Modify: `web/src/api.ts`, `web/src/pages/GraphHome.tsx`, `web/src/App.tsx`
- Delete: `web/src/pages/Home.tsx` (phần thống kê chuyển sang `Overview.tsx`, form tạo buổi chuyển sang `newSession.ts` và `PromptBar.tsx`)
- Test: `tests/web-helpers.test.ts`

**Interfaces:**
- Consumes:
  - `SessionModel` và các API Task 2;
  - `api.practice`, `api.createSession`;
  - `transcribeMedia` (`web/src/media.ts`), `useDropTarget`, `usePending` (`web/src/drop.ts`);
  - `MicButton` (`components/session/Voice.tsx`), `SubjectDialog`, `BorderBeam`.
- Produces:
  - `promptAction(mode: "learn" | "practice", text: string, picked: string[])`, trả về một trong:
    - `{ kind: "learn"; goal: string }`
    - `{ kind: "practice_picked"; claimIds: string[]; focus: string | null }`
    - `{ kind: "practice_own"; ownProblem: string }`
    - `{ kind: "practice_weak" }`
    - `{ kind: "empty" }`
  - `useNewSession()` trả `{ files, media, addFiles(list), removeFile(i), removeMedia(key), mediaPending, error, setError, create(i: { goal; context; goalType; subjectId; model }): Promise<Session> }`. Logic chuyển nguyên từ `NewSessionForm` của `Home.tsx`, kể cả âm thanh/video và giới hạn số file.
  - `ModelPills({ role, value, onChange, disabled }: { role: RoleName; value: SessionModel | null; onChange: (m: SessionModel | null) => void; disabled?: boolean })`: danh sách model của engine vai đó (`api.models()`, `api.settings()`); giá trị null hiện "mặc định".
  - `api.createSession` và `api.practice` nhận `model?: SessionModel | null`; thêm `api.setModel(id, model)` và `api.message(id, text)`.
  - `Overview()` (trang `/overview`).

- [ ] **Step 1: Viết test thất bại**

```ts
test("promptAction turns the bar text into the right request", () => {
  expect(promptAction("learn", "  Hiểu attention ", [])).toEqual({ kind: "learn", goal: "Hiểu attention" });
  expect(promptAction("learn", "  ", [])).toEqual({ kind: "empty" });
  expect(promptAction("practice", "thiên về toán", ["c1", "c2"])).toEqual({ kind: "practice_picked", claimIds: ["c1", "c2"], focus: "thiên về toán" });
  expect(promptAction("practice", "", ["c1"])).toEqual({ kind: "practice_picked", claimIds: ["c1"], focus: null });
  expect(promptAction("practice", "Tính tích phân 1/z", [])).toEqual({ kind: "practice_own", ownProblem: "Tính tích phân 1/z" });
  expect(promptAction("practice", "", [])).toEqual({ kind: "practice_weak" });
  expect(promptAction("practice", "x", Array.from({ length: 12 }, (_, i) => `c${i}`)).kind).toBe("practice_picked");
});
```

`practice_picked` cắt `claimIds` còn 10 phần tử. Thêm assert `.claimIds.length === 10`.

- [ ] **Step 2: Chạy, thấy thất bại**

Run: `npx vitest run tests/web-helpers.test.ts`

- [ ] **Step 3: Cài đặt `promptBar.ts`, `newSession.ts`, các hàm API**

- [ ] **Step 4: `PromptBar.tsx`, đặt ở giữa cạnh dưới `GraphHome`, rộng 640px, `backdrop-blur-md`**
  - Ô `id="goal"`, placeholder đổi theo chế độ:
    - Học: "Bạn muốn học gì?";
    - Luyện có chọn mệnh đề: "Trọng tâm cho N mệnh đề đã chọn (không bắt buộc)";
    - Luyện không chọn gì: "Dán đề bài của bạn, hoặc để trống để luyện chỗ yếu".
  - Phím: Enter gửi, Shift+Enter xuống dòng.
  - Hàng dưới:
    - pill Học | Luyện (`motion` `layoutId="mode-pill"`);
    - ở chế độ Học: kiểu mục tiêu (`DropdownMenu` với `GOAL_TYPE`), môn (`DropdownMenu` liệt kê môn, kèm "+ Môn mới…" mở `SubjectDialog`), "+ Bối cảnh" (bung ô nhập 4000 ký tự);
    - đính kèm (input file ẩn; chip file và chip chép lời hiện trên thanh);
    - `MicButton`;
    - `ModelPills` (vai `teacher` ở chế độ Học, `coach` ở chế độ Luyện).
  - Có mệnh đề đang chọn thì hiện chip "N mệnh đề ✕". Bấm ✕ thì bỏ chọn.
  - Đang tạo buổi: `BorderBeam` chạy quanh thanh.
  - Chưa có hồ sơ và chưa bỏ qua: `ProfileBanner` gọn hiện ngay trên thanh (chuyển từ `Home.tsx`).
  - Thả file khi đang ở màn chính thì vào thanh này (`useDropTarget` với nhãn "Thả để đính vào buổi học mới", và `usePending`).

- [ ] **Step 5: `Overview.tsx`**

Lấy từ `Home.tsx`: lời chào, banner thử nghiệm cách học, `SkyPanel`, `Activity`, `Reviews`, `SessionTable`. Bỏ form tạo buổi; trạng thái rỗng dẫn về `#/`. `App.tsx` trỏ route `overview`.

- [ ] **Step 6: Kiểm tra**

Run: `npx tsc --noEmit && npx vitest run && npx vite build 2>&1 | tail -2`
Thử tay ở chế độ fake: tạo buổi học (có file .txt đính kèm), luyện có chọn mệnh đề, luyện bài của tôi, luyện chỗ yếu.

- [ ] **Step 7: Commit**

```bash
git add web/src/promptBar.ts web/src/newSession.ts web/src/components/PromptBar.tsx web/src/components/ProfileBanner.tsx web/src/components/ModelPills.tsx web/src/pages/Overview.tsx web/src/pages/GraphHome.tsx web/src/api.ts web/src/App.tsx tests/web-helpers.test.ts
git rm web/src/pages/Home.tsx
git commit -m "feat(web): floating prompt bar on the graph; overview page"
```

---

### Task 7: Màn buổi học theo video

**Files:**
- Create: `web/src/sessionView.ts`, `web/src/components/session/SessionFooter.tsx`, `web/src/components/session/SteerBar.tsx`
- Modify: `web/src/pages/SessionPage.tsx`, `web/src/components/session/{QuestionDock,Transcript,PlanPanel,TurnStatus,Practice}.tsx`, `web/src/components/Sources.tsx`
- Test: `tests/web-helpers.test.ts`

**Interfaces:**
- Consumes:
  - `api.message`, `api.setModel`, `ModelPills` (Task 6);
  - event `learner_message`, `teacher_reply`, `agent_note` (Task 3);
  - `Session.modelOverride` (Task 2);
  - `Slider` shadcn, `AnimatedShinyText`.
- Produces (`web/src/sessionView.ts`):
  - `formatTokens(n: number): string`;
  - `totalTokens(usage: UsageEntry[]): number`;
  - `confidenceColor(v: number | null): string`;
  - `mainRole(s: Pick<Session,"kind"|"phase">): RoleName | null`:
    - buổi học: `probe` và `report` là `prober`, `plan` là `planner`, còn lại là `teacher`;
    - buổi luyện là `coach`;
    - phỏng vấn hồ sơ là `null` (chân thẻ không hiện `ModelPills`).

- [ ] **Step 1: Viết test thất bại**

```ts
test("formatTokens shortens like the video footer", () => {
  expect(formatTokens(950)).toBe("950"); expect(formatTokens(9100)).toBe("9.1k"); expect(formatTokens(1_100_000)).toBe("1.1M");
});
test("confidenceColor goes from amber when unsure to green when sure; none when unset", () => {
  expect(confidenceColor(null)).toBe("var(--color-faint)");
  expect(confidenceColor(20)).toBe("var(--color-star)");
  expect(confidenceColor(90)).toBe("var(--color-good)");
});
test("mainRole picks the role a model change applies to", () => {
  expect(mainRole({ kind: "learn", phase: "probe" })).toBe("prober");
  expect(mainRole({ kind: "learn", phase: "plan" })).toBe("planner");
  expect(mainRole({ kind: "learn", phase: "teach" })).toBe("teacher");
  expect(mainRole({ kind: "practice", phase: "practice" })).toBe("coach");
  expect(mainRole({ kind: "learn", phase: "report" })).toBe("prober");
  expect(mainRole({ kind: "profile", phase: "interview" })).toBeNull();
});
```

`totalTokens` cộng `input + output` của mọi lượt. `confidenceColor`: dưới 40 là `--color-star`, 40 đến 69 là `--color-nebula`, từ 70 là `--color-good`.

- [ ] **Step 2: Chạy, thấy thất bại**

Run: `npx vitest run tests/web-helpers.test.ts`

- [ ] **Step 3: Cài đặt `sessionView.ts`, chạy test cho qua**

- [ ] **Step 4: Đổi giao diện**
  - **`SessionPage`:**
    - một cột 720px, tiêu đề serif 26px (giữ `TitleEdit`); dòng phụ gồm giai đoạn, kiểu mục tiêu, môn (`label-mono`);
    - dòng nghiên cứu dưới tiêu đề: đang chạy thì "TÌM NGUỒN · đang tìm…" bằng `AnimatedShinyText`; có nguồn thì "TÌM NGUỒN xong · N nguồn · xem" (Popover chứa `SourceList`);
    - `SessionFooter` dưới khung câu hỏi hoặc trạng thái;
    - `SteerBar` cố định cuối cột khi `s.kind === "learn"`;
    - cột phải là `PlanPanel` thu gọn: `PlanMap` luôn hiện, các mục khác là khối `<details>` với tiêu đề `.label-mono`.
  - **`QuestionDock`:**
    - nhãn vai bằng `.label-mono`;
    - phương án đóng khung `border-line`, chọn thì `border-bright/40`;
    - `ConfidenceSlider` dùng `Slider` shadcn, màu thanh theo `confidenceColor`, % bên phải, nhãn "ĐỘ TỰ TIN";
    - ô "SUY NGHĨ CỦA BẠN" nhận `onEnter`: Enter gửi cả khung nếu `ready`, Shift+Enter xuống dòng, có dòng gợi ý "↵ gửi · ⇧↵ xuống dòng";
    - các ô khác giữ Enter là xuống dòng.
  - **`SessionFooter`:**
    - `formatTokens(lượt cuối) / formatTokens(totalTokens)`;
    - nút "Dừng" đỏ khi `turn.status === "running"` (`api.abort`);
    - `ModelPills` cho `mainRole(s)`, đổi thì `api.setModel` (khóa khi đang chạy);
    - kiểu `.label-mono`.
  - **`TurnStatus`:** dòng mono gọn gồm `AnimatedShinyText` với chữ `DOING[...]`, đồng hồ, "Dừng". Trạng thái lỗi giữ nút "Thử lại".
  - **`Transcript`:**
    - `agent_note` là `<details>` "SUY NGHĨ CỦA AI ⌄" (đóng sẵn, chữ 13px `text-muted`);
    - `learner_message` là bong bóng bên phải;
    - `teacher_reply` là khối như bài giảng nhưng không có nhãn bước, có `IllustrateButton` và `Illustrations`;
    - bài giảng và thẻ đổi kiểu: viền `border-line`, bỏ gradient, nhãn mono.
  - **`SteerBar`:**
    - `Textarea` 1–6 dòng, placeholder "Hỏi, trả lời hoặc lái bài học…", nháp lưu bằng `useStoredState("lh.draft.msg.<id>")`;
    - Enter gửi `{ type: "message", text }`, gửi lỗi thì giữ chữ;
    - đang chạy thì khóa, hiện "AI đang làm, gửi lại khi xong lượt này".
  - **`Practice`:** nhãn "BÀI LUYỆN", ô "Làm ở đây, nghĩ thành lời", nút "Gửi suy nghĩ", cùng kiểu với khung câu hỏi.

- [ ] **Step 5: Kiểm tra**

Run: `npx tsc --noEmit && npx vitest run && npx vite build 2>&1 | tail -2`
Thử tay ở chế độ fake một buổi học trọn:
- dò, rồi lộ trình;
- đoán, Enter để gửi;
- nhắn "vẽ demo SGD" thì thấy `teacher_reply`;
- đổi mức suy nghĩ ở chân thẻ;
- mở "SUY NGHĨ CỦA AI".

- [ ] **Step 6: Commit**

```bash
git add web/src/sessionView.ts web/src/components/session web/src/pages/SessionPage.tsx web/src/components/Sources.tsx tests/web-helpers.test.ts
git commit -m "feat(session): video-style question cards, footer with model and tokens, steer bar, agent notes"
```

---

### Task 8: Cài đặt, README, kiểm chứng bằng hình

**Files:**
- Modify: `web/src/pages/Settings.tsx`, `README.md`

**Interfaces:**
- Consumes: khóa `localStorage` `lh.graph.physics` (đã có) và `lh.graph.colorBy` (Task 5 lưu chế độ màu ở đây).

- [ ] **Step 1: Cài đặt**
  - Menu trái: Hệ thống / Model AI / Phương pháp / Prompt / Đồ thị.
  - Mục mới "Đồ thị": chọn màu mặc định theo buổi hoặc theo môn (ghi `lh.graph.colorBy`), nút "Khôi phục lực mặc định" (xóa `lh.graph.physics`).
  - Tiêu đề mục dùng `.label-mono`.

- [ ] **Step 2: README**

Mục "Có gì" mô tả màn chính là đồ thị kèm thanh nhập, thanh bên danh sách buổi, ô lái bài học, "Suy nghĩ của AI", đổi model trong buổi. Bỏ chỗ nói "trang chủ có khung Buổi học mới".

- [ ] **Step 3: Chụp màn hình và so với video**

Chạy server fake với dữ liệu mẫu trong thư mục tạm (ít nhất 4 cụm, 1 bước `A ∧ B ⟹ C`, 1 buổi đang dò, 1 buổi đang dạy có `agent_note` và `teacher_reply`, 1 buổi luyện):

`LH_DATA_DIR=<tạm> LH_PORT=4399 LH_ENGINE=fake NODE_ENV=production npx tsx server/main.ts`

Chụp bằng Playwright, 1600×950:
- màn chính;
- rê chuột vào nút;
- Popover lực;
- tab Chuỗi;
- thanh nhập ở chế độ Luyện có 2 mệnh đề chọn;
- buổi đang dò;
- buổi đang dạy;
- buổi luyện;
- Cài đặt.

Đặt cạnh khung hình video tương ứng (thư mục khung hình đã trích). Không có `pageerror` hay lỗi console.

- [ ] **Step 4: Kiểm tra cuối**

Run: `npx tsc --noEmit && npx vitest run && npx vite build 2>&1 | grep -E "index-.*\.js"`
Ghi kích thước bundle trước và sau vào mô tả commit.

- [ ] **Step 5: Commit**

```bash
git add web/src/pages/Settings.tsx README.md
git commit -m "feat(settings): graph section; docs: describe the new layout"
```
