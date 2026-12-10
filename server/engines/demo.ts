// Luồng demo cố định cho LH_ENGINE=fake: phát triển giao diện mà không tốn hạn mức.
import { PROFILE_DIMENSIONS, type Question } from "../../shared/schemas";
import type { EngineRequest } from "./types";

const counters = new Map<string, number>();
const tick = (key: string) => {
  const n = counters.get(key) ?? 0;
  counters.set(key, n + 1);
  return n;
};

const choice = (prompt: string, options: string[], correctIndex: number, explanation: string, method: Question["method"] = null): Question => ({
  id: "demo", kind: "choice", prompt, options, correctIndex, explanation, method,
});
const open = (prompt: string, method: Question["method"] = null): Question => ({
  id: "demo", kind: "open", prompt, options: null, correctIndex: null, explanation: null, method,
});

const NODES: Record<string, string> = { n1: "Độ dốc của đường thẳng", n2: "Độ dốc tại một điểm", n3: "Đạo hàm của x²" };

export function demoResponder(req: EngineRequest): unknown {
  const { sessionId, goalType, currentNodeId, nextNodeId } = req.meta;
  const node = currentNodeId ?? "n1";
  switch (req.role) {
    case "extractor":
      return {
        claims: [
          { key: "k1", text: "Độ dốc của đường thẳng là tỉ số giữa độ thay đổi của y và độ thay đổi của x.", kind: "concept", nodeId: "n1" },
          { key: "k2", text: "Độ dốc tại một điểm của đường cong là giới hạn của độ dốc cát tuyến khi hai điểm sát lại.", kind: "concept", nodeId: "n2" },
          { key: "k3", text: "Đạo hàm của $x^2$ là $2x$.", kind: "fact", nodeId: "n3" },
          { key: "k4", text: "Để tính đạo hàm từ định nghĩa, lập tỉ số $(f(x+h)-f(x))/h$ rồi cho $h$ tiến về 0.", kind: "procedure", nodeId: "n3" },
        ],
        same: [],
        edges: [{ from: "k1", to: "k2" }, { from: "k2", to: "k4" }, { from: "k4", to: "k3" }],
      };
    case "reader":
      return { text: "(Demo) Nội dung chép từ ảnh: đạo hàm của $x^2$ là $2x$.\n\n[Hình: đồ thị parabol và tiếp tuyến tại x = 1]" };
    case "profiler": {
      const i = req.expect === "done" ? PROFILE_DIMENSIONS.length : tick(`${sessionId}:profiler`);
      if (i < PROFILE_DIMENSIONS.length) {
        const dimension = PROFILE_DIMENSIONS[i];
        return {
          notes: `Đã hỏi ${i} mảng.`,
          action: {
            kind: "ask", dimension,
            questions: [{ id: "demo", kind: "choice", prompt: `(Demo) Câu về mảng "${dimension}": bạn thấy mình gần với ý nào hơn?`, options: ["Ý A", "Ý B", "Ý C"], correctIndex: null, explanation: null, method: null }],
          },
        };
      }
      return {
        notes: "Tổng hợp hồ sơ demo.",
        action: {
          kind: "done",
          profile: {
            summary: "(Demo) Bạn thích ví dụ cụ thể trước, học theo nhịp ngắn và muốn được hỏi lại để tự kiểm tra.",
            traits: [
              { dimension: "approach", label: "Ví dụ trước", value: "Thích bắt đầu từ ví dụ", evidence: "Chọn ý A ở câu cách tiếp cận", confidence: "medium" },
              { dimension: "pace", label: "Nhịp ngắn", value: "Học 25 phút mỗi lần", evidence: "Trả lời câu nhịp độ", confidence: "low" },
              { dimension: "ai_habits", label: "Hay xin đáp án", value: "Thường hỏi AI đáp án trước", evidence: "Câu thói quen dùng AI", confidence: "medium" },
            ],
            teachingAdjustments: ["Mở đầu mỗi bước bằng một ví dụ", "Giữ mỗi bài giảng dưới 150 từ", "Luôn bắt đoán trước khi giảng"],
          },
        },
      };
    }
    case "prober": {
      const first = req.expect !== "done" && tick(`${sessionId}:prober`) === 0;
      if (first) {
        return {
          learnerModel: "Chưa biết: tất cả. Đang dò.",
          action: {
            kind: "ask",
            questions: [
              choice("Độ dốc của đường thẳng $y = 2x + 1$ là bao nhiêu?", ["1", "2", "3"], 1, "Hệ số của $x$ là độ dốc: 2.", "retrieval"),
              choice("Đạo hàm của $x^2$ là gì?", ["$x$", "$2x$", "$x^2/2$", "Không biết cách tính"], 1, "Theo quy tắc lũy thừa: $2x$.", "socratic"),
            ],
          },
        };
      }
      return {
        learnerModel: "Biết chắc: độ dốc đường thẳng. Lung lay: đạo hàm.",
        action: {
          kind: "done",
          summary: "Biết chắc độ dốc đường thẳng; đạo hàm còn lung lay.",
          assessment: goalType === "check" ? {
            level: "basic",
            summary: "(Demo) Bạn nắm độ dốc của đường thẳng nhưng chưa vững ý đạo hàm là độ dốc tại một điểm.",
            topics: [
              { name: "Độ dốc đường thẳng", status: "solid", evidence: "Câu 1 đúng" },
              { name: "Đạo hàm của x²", status: "shaky", evidence: "Câu 2 chưa chắc" },
            ],
            continueFrom: "Độ dốc tại một điểm",
            suggestions: ["Học lại ý giới hạn của cát tuyến", "Làm 3 bài đạo hàm đơn giản"],
          } : null,
        },
      };
    }
    case "planner":
      return {
        learnerModel: "Biết chắc: độ dốc đường thẳng.",
        message: "(Demo) Lộ trình 3 bước, đi từ cái bạn đã biết.",
        bigPicture: "Đạo hàm là một hộp đen: đưa vào một hàm và một điểm, nhận ra độ dốc tại điểm đó.",
        metalearning: {
          why: "Để đọc được tài liệu học máy.",
          concepts: ["Độ dốc", "Giới hạn"],
          facts: ["Đạo hàm của $x^2$ là $2x$"],
          procedures: ["Tính đạo hàm bằng quy tắc lũy thừa"],
          how: "Đoán trước, giảng ngắn, kiểm tra ngay.",
        },
        nodes: [
          { id: "n1", title: NODES.n1, summary: "Ôn độ dốc = tăng y / tăng x.", dependsOn: [] },
          { id: "n2", title: NODES.n2, summary: "Cát tuyến tiến dần thành tiếp tuyến.", dependsOn: ["n1"] },
          { id: "n3", title: NODES.n3, summary: "Áp dụng cho $x^2$.", dependsOn: ["n2"] },
        ],
      };
    case "teacher": {
      const predict = (id: string) => choice(`(Demo) Đoán trước về "${NODES[id] ?? id}": độ dốc của $y = x^2$ tại $x = 1$ gần với số nào?`, ["1", "2", "4"], 1, "Đạo hàm $2x$ tại 1 bằng 2.", "intuition");
      switch (req.expect) {
        case "predict":
          return { learnerModel: "Đang vào nút đầu.", action: { kind: "predict", nodeId: node, question: predict(node) } };
        case "explain":
          return {
            learnerModel: "Đã đoán, cần giảng.",
            action: {
              kind: "explain", nodeId: node, isRepair: false, method: "intuition", stepSummary: `Đã học: ${NODES[node] ?? node}.`,
              markdown: `**${NODES[node] ?? node}.** Lấy hai điểm rất gần nhau trên đồ thị $y = x^2$. Độ dốc giữa chúng là $\\frac{(x+h)^2 - x^2}{h} = 2x + h$. Khi $h$ nhỏ dần, nó tiến tới $2x$.`,
              check: choice("Độ dốc của $y = x^2$ tại $x = 3$ là bao nhiêu?", ["3", "6", "9"], 1, "$2 \\cdot 3 = 6$.", "retrieval"),
              questionUpdates: [],
            },
          };
        case "explain_or_advance":
          return {
            learnerModel: `Đã hiểu ${node}.`,
            action: {
              kind: "advance", completedNodeId: node, feedback: "Đúng rồi, bạn đã dùng được ý vừa học.",
              nextNodeId, nextPredict: nextNodeId ? predict(nextNodeId) : null, questionUpdates: [],
            },
          };
        case "explain_back":
          return {
            learnerModel: "Xong mọi nút.",
            action: { kind: "explain_back", question: open("Giải thích lại toàn bộ đạo hàm bằng lời của bạn, như cho một người chưa học. Rồi viết 3 điều rút ra và 3 bước tiếp theo.", "feynman") },
          };
        default:
          return {
            learnerModel: "Hoàn thành.",
            action: {
              kind: "finish", feedback: "(Demo) Bạn giải thích được ý chính.",
              gaps: ["Chưa nói vì sao lấy giới hạn khi h tiến về 0"], nextSteps: ["Thử đạo hàm của $x^3$"],
            },
          };
      }
    }
  }
}
