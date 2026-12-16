// Dựng thư mục dữ liệu riêng cho test e2e (chạy trước server demo): xóa sạch rồi ghi một buổi học có câu hỏi để sau và một
// prompt người học đã sửa từ bản gốc cũ.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SessionStore } from "../server/store/sessions";
import { makeSession } from "../tests/helpers";

const dir = process.argv[2];
if (!dir) throw new Error("Thiếu thư mục dữ liệu.");
await rm(dir, { recursive: true, force: true });
await mkdir(join(dir, "prompts"), { recursive: true });
// Bản sửa không có mã bản gốc: như bản sửa từ trước khi app ghi mã, tức đã cũ.
await writeFile(join(dir, "prompts", "teacher.md"), "Prompt gia sư cũ của tôi.\n");
const at = new Date().toISOString();
await new SessionStore(dir).save(makeSession({
  id: "e2e-parked", title: "Đạo hàm (e2e)", phase: "teach", planAccepted: true, currentNodeId: "n1",
  plan: {
    message: "m", bigPicture: "b", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" },
    nodes: [{ id: "n1", title: "Độ dốc của đường thẳng", summary: "s", dependsOn: [] }, { id: "n2", title: "Độ dốc tại một điểm", summary: "s", dependsOn: ["n1"] }],
  },
  events: [{
    id: "e-ex1", at, type: "explanation", nodeId: "n1", isRepair: false, stepSummary: "Độ dốc là tỉ số độ tăng.", method: null, review: null,
    markdown: "Độ dốc của đường thẳng là tỉ số giữa độ tăng theo trục tung và độ tăng theo trục hoành.",
    quotes: [{ text: "Độ dốc bằng độ tăng của y chia cho độ tăng của x.", material: "giao-trinh.pdf" }],
  }, {
    id: "e-ill1", at, type: "illustration", forEventId: "e-ex1", kind: "svg", title: "Hình độ dốc", caption: "",
    content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><text x="5" y="30" fill="white">Hinh SVG hien</text></svg>',
  }, {
    id: "e-ill2", at, type: "illustration", forEventId: "e-ex1", kind: "interactive", title: "Kéo điểm", caption: "",
    content: "<!doctype html><body><p id=\"t\">chua chay</p><script>document.getElementById('t').textContent = 'Script tuong tac da chay';</script></body>",
  }],
  openQuestions: [
    { id: "q1", text: "Đạo hàm của sin x là gì?", status: "parked", askedAt: at, returnNodeId: "n2" },
    { id: "q2", text: "Vì sao h tiến về 0?", status: "parked", askedAt: at, returnNodeId: null },
  ],
  createdAt: at, updatedAt: at,
}));
// Buổi học đang chờ duyệt lộ trình: ô "Muốn sửa gì" của bước duyệt.
await new SessionStore(dir).save(makeSession({
  id: "e2e-plan", title: "Tích phân (e2e)", phase: "plan", planAccepted: false,
  plan: {
    message: "m", bigPicture: "b", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" },
    nodes: [{ id: "n1", title: "Diện tích dưới đường cong", summary: "s", dependsOn: [] }],
  },
  createdAt: at, updatedAt: at,
}));
// Buổi luyện đang làm dở một bài: ô suy nghĩ nhận ảnh bài làm.
await new SessionStore(dir).save(makeSession({
  id: "e2e-practice", title: "Luyện đạo hàm (e2e)", kind: "practice", phase: "practice", planAccepted: true,
  practice: { claimIds: [], level: 2, solved: 0, attempts: 0, hintsUsed: 0, exHints: 0, exOffTrack: 0, interleave: false, focus: null, ownProblem: null, ownShown: false },
  events: [{ id: "e-px1", at, type: "exercise", exerciseKind: "apply", level: 2, markdown: "Tính đạo hàm của x³.", claimIds: [] }],
  createdAt: at, updatedAt: at,
}));
