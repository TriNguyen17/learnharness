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

/** Câu trả lời có viết số n (đọc "6,0", "6.0" là 6; "-6", "18" không phải 6 hay 8). */
export const saysNumber = (text: string, n: number) =>
  [...text.matchAll(/(?<![\d.,\-−])\d+(?:[.,]\d+)?/g)].some((m) => Number(m[0].replace(",", ".")) === n);
const NODES: Record<string, string> = { n1: "Độ dốc của đường thẳng", n2: "Độ dốc tại một điểm", n3: "Đạo hàm của x²" };

export function demoResponder(req: EngineRequest): unknown {
  const { sessionId, goalType, currentNodeId, nextNodeId } = req.meta;
  const node = currentNodeId ?? "n1";
  switch (req.role) {
    case "coach": {
      const ids = [...req.prompt.matchAll(/^- \[([A-Za-z0-9_-]+)\]/gm)].map((m) => m[1]);
      if (req.expect === "exercise") {
        return { action: { kind: "exercise", exerciseKind: tick(`${sessionId}:ex`) % 2 ? "find_bug" : "apply", markdown: "(Demo) Tính độ dốc của $y = x^2$ tại $x = 4$ và giải thích vì sao.", claimIds: ids.slice(0, 2) } };
      }
      if (req.expect === "practice_finish") return { action: { kind: "finish", summary: "(Demo) Bạn vận dụng được đạo hàm của $x^2$.", project: "Viết một hàm Python tính đạo hàm gần đúng bằng $(f(x+h)-f(x))/h$ và so với đáp án đúng." } };
      // Yêu cầu của lượt này nằm ở câu lệnh "Người học xin …."; tiêu đề "(xin gợi ý)" của lần xin trước vẫn còn trong bài.
      if (req.prompt.includes("Người học xin xem lời giải.")) return { action: { kind: "respond", verdict: "gave_up", hint: "", feedback: "Bước then chốt là dùng $2x$.", solution: "$y' = 2x$, tại $x=4$ được $8$.", mistake: "Chưa nghĩ tới việc lấy đạo hàm $2x$ để tính độ dốc tại một điểm." } };
      if (req.prompt.includes("Người học xin gợi ý.")) return { action: { kind: "respond", verdict: "progress", hint: "Đạo hàm của $x^2$ là gì?", feedback: "Bạn đang đi đúng hướng.", solution: null, mistake: null } };
      // Chỉ xét lần nộp mới nhất: phần khác của prompt (lịch sử "8 ngày trước"…) cũng có thể chứa số 8.
      const right = saysNumber(req.prompt.split("## Người học").at(-1)!.split("\n#")[0], 8);
      // Như coach thật: bài xong mà trong bài đã xin gợi ý hay lệch hướng thì ghi một câu nói chỗ kẹt.
      const stumbled = /\(xin gợi ý\)|\(lệch hướng\)/.test(req.prompt.split("# Bài hiện tại").at(-1)!);
      return { action: { kind: "respond", verdict: right ? "solved" : "off_track", hint: "", feedback: right ? "Đúng, độ dốc là 8." : "Chưa đúng, thử dùng đạo hàm.", solution: null, mistake: right && stumbled ? "Lúc đầu chưa nghĩ tới việc lấy đạo hàm $2x$ rồi thay $x = 4$." : null } };
    }
    case "adapter": {
      // Thử nghiệm đang chạy đã đủ buổi thì kết luận: đủ 3 mẫu thì giữ, không đo được thì bỏ. Chưa đủ buổi thì để chạy tiếp.
      const m = /Đã xong (\d+)\/(\d+) buổi/.exec(req.prompt);
      const n = Number(/Trong thử nghiệm: .*\(n=(\d+)\)/.exec(req.prompt)?.[1] ?? 0);
      const done = !!m && Number(m[1]) >= Number(m[2]);
      // Quan sát theo đúng số liệu trong prompt, như adapter thật: ít câu có độ tự tin thì nói chưa đủ dữ liệu.
      const cal = /Tự tin trung bình ([\d.]+)% so với tỉ lệ đúng ([\d.]+)% \(lệch (-?[\d.]+), trên (\d+) câu\)/.exec(req.prompt);
      const [conf, acc, gap, answered] = cal ? cal.slice(1).map(Number) : [0, 0, 0, 0];
      const observation = answered < 10 ? `(Demo) Mới có ${answered} câu ghi độ tự tin: chưa đủ để nói cảm giác hiểu đi trước hay sau hiểu thật.`
        : gap > 10 ? `(Demo) Tự tin trung bình ${conf}% nhưng đúng ${acc}%: cảm giác hiểu đang đi trước hiểu thật.`
        : gap < -10 ? `(Demo) Tự tin trung bình ${conf}% mà đúng tới ${acc}%: bạn hiểu nhiều hơn bạn nghĩ.`
        : `(Demo) Tự tin trung bình ${conf}%, đúng ${acc}%: cảm giác hiểu khá sát thực tế.`;
      return {
        observations: [observation],
        changes: [{ kind: "add", adjustment: "Trước câu kiểm tra, yêu cầu người học tự giải thích bước vừa học trong 1–2 câu" }],
        experiment: { hypothesis: "Tự giải thích trước khi trả lời giúp độ tự tin sát thực tế hơn", try: "Viết 1–2 câu giải thích trước mỗi câu kiểm tra", measure: "Độ lệch tự tin", metric: "calibration_gap", sessions: 3 },
        previousVerdict: !done ? null : n >= 3 ? { status: "kept", reason: `(Demo) Đủ ${m![2]} buổi, ${n} mẫu: giữ cách này.` } : { status: "dropped", reason: "(Demo) Đủ buổi mà chỉ số vẫn chưa đo được: bỏ." },
      };
    }
    case "illustrator":
      // Người học chọn "Demo tương tác": trả HTML có thanh kéo, như illustrator thật.
      if (req.prompt.includes("(`interactive`)")) {
        return { kind: "interactive", title: "(Demo) Kéo h để cát tuyến tiến về tiếp tuyến", caption: "Kéo thanh trượt: $h$ càng nhỏ, hệ số góc cát tuyến càng gần $2x$.",
          content: '<label style="font:13px system-ui;color:#bfc4cd">h = <span id="v">1</span> <input id="h" type="range" min="0.01" max="2" step="0.01" value="1"></label><p id="k" style="font:13px system-ui;color:#d2a85b">Hệ số góc tại x = 1: 3</p><script>const h=document.getElementById("h");h.oninput=()=>{const x=+h.value;document.getElementById("v").textContent=x;document.getElementById("k").textContent="Hệ số góc tại x = 1: "+(2+x).toFixed(2);};</script>' };
      }
      return { kind: "svg", title: "(Demo) Cát tuyến tiến về tiếp tuyến", caption: "Khi $h$ nhỏ dần, đường vàng (cát tuyến) xoay về đường xanh (tiếp tuyến).",
        content: '<svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg"><path d="M20 180 Q 160 -40 300 180" fill="none" stroke="#bfc4cd" stroke-width="2"/><line x1="60" y1="160" x2="260" y2="20" stroke="#d2a85b" stroke-width="2"/><line x1="40" y1="140" x2="280" y2="40" stroke="#8b9be8" stroke-width="2" stroke-dasharray="5 4"/><text x="200" y="190" fill="#7a8291" font-size="12">x</text></svg>' };
    case "curriculum":
      return {
        message: "(Demo) Đi từ giới hạn tới đạo hàm rồi ứng dụng.",
        items: [
          { id: "r1", title: "Giới hạn", goal: "Hiểu giới hạn của hàm số và tính được giới hạn đơn giản", why: "Nền của đạo hàm", dependsOn: [] },
          { id: "r2", title: "Đạo hàm", goal: "Hiểu đạo hàm là độ dốc tức thời và tính đạo hàm đa thức", why: "Lõi của môn", dependsOn: ["r1"] },
          { id: "r3", title: "Quy tắc chuỗi", goal: "Tính đạo hàm hàm hợp bằng quy tắc chuỗi", why: "Dùng khắp nơi trong học máy", dependsOn: ["r2"] },
          { id: "r4", title: "Ứng dụng đạo hàm", goal: "Dùng đạo hàm tìm cực trị và vẽ đồ thị", why: "Biến hiểu thành kỹ năng", dependsOn: ["r2"] },
        ],
      };
    case "reviewer":
      return { ok: true, issues: [], corrected: null };
    case "researcher":
      return { sources: [
        { title: "(Demo) Calculus, Gilbert Strang (MIT OpenCourseWare)", url: "https://ocw.mit.edu/courses/res-18-001-calculus-fall-2023/", type: "book", why: "Chương 2 giải thích đạo hàm từ độ dốc, rất trực quan.", level: "beginner", priority: 1 },
        { title: "(Demo) Essence of Calculus, 3Blue1Brown", url: "https://www.3blue1brown.com/topics/calculus", type: "video", why: "Video trực quan về đạo hàm và giới hạn (tiếng Anh).", level: "beginner", priority: 1 },
        { title: "(Demo) Khan Academy: Derivatives", url: "https://www.khanacademy.org/math/calculus-1", type: "course", why: "Bài tập luyện có chấm tự động.", level: "beginner", priority: 2 },
      ] };
    case "carder":
      return { ok: false, issues: ["(Demo) Mặt trước nên hỏi \"vì sao\" thay vì hỏi định nghĩa."], front: "Vì sao độ dốc tại một điểm phải lấy giới hạn?", back: "Vì một điểm không cho được tỉ số thay đổi; phải xét hai điểm sát dần." };
    case "extractor":
      if (req.expect === "notes") {
        const labels = [...req.prompt.matchAll(/^## \[(n\d+)\] (.+)$/gm)];
        return { claims: labels.map((m, i) => ({ key: `k${i + 1}`, text: `(Demo) Ý chính của ghi chú ${m[2]}`, kind: "concept", nodeId: m[1] })), same: [], inferences: [] };
      }
      {
        // Chỉ trả mệnh đề của các bước trong mục "Các bước đã học" (phần đang ghi), như extractor thật phải làm.
        // Mục do extractor dựng nằm sau mục tiêu của người học (có thể chứa dòng "# …" trùng tên): lấy mục cuối cùng khớp.
        const section = (title: string) => req.prompt.split(/^# /m).findLast((x) => x.startsWith(title)) ?? "";
        const steps = new Set([...section("Các bước đã học").matchAll(/^- (n\d+): /gm)].map((m) => m[1]));
        // Mệnh đề đã ghi từ lần trước (mục "Mệnh đề đã có trong đồ thị"): nối bước suy luận tới đúng id của chúng.
        const written = new Map([...section("Mệnh đề đã có").matchAll(/^- \[([^\]]+)\] (.+?)(?: \([^()]*\))?(?: — .*)?$/gm)].map((m) => [m[2].trim(), m[1]]));
        const claims = [
          { key: "k1", text: "Độ dốc của đường thẳng là tỉ số giữa độ thay đổi của y và độ thay đổi của x.", kind: "concept", nodeId: "n1" },
          { key: "k2", text: "Độ dốc tại một điểm của đường cong là giới hạn của độ dốc cát tuyến khi hai điểm sát lại.", kind: "concept", nodeId: "n2" },
          { key: "k3", text: "Đạo hàm của $x^2$ là $2x$.", kind: "fact", nodeId: "n3" },
          { key: "k4", text: "Để tính đạo hàm từ định nghĩa, lập tỉ số $(f(x+h)-f(x))/h$ rồi cho $h$ tiến về 0.", kind: "procedure", nodeId: "n3" },
        ].filter((c) => steps.has(c.nodeId));
        const keys = new Set(claims.map((c) => c.key));
        const all = [
          { key: "k1", text: "Độ dốc của đường thẳng là tỉ số giữa độ thay đổi của y và độ thay đổi của x." },
          { key: "k2", text: "Độ dốc tại một điểm của đường cong là giới hạn của độ dốc cát tuyến khi hai điểm sát lại." },
          { key: "k3", text: "Đạo hàm của $x^2$ là $2x$." },
          { key: "k4", text: "Để tính đạo hàm từ định nghĩa, lập tỉ số $(f(x+h)-f(x))/h$ rồi cho $h$ tiến về 0." },
        ];
        // Đầu mút của bước: mệnh đề mới lần này (key), hay mệnh đề cùng câu đã ghi từ trước (id); không có thì bỏ bước.
        const end = (k: string) => (keys.has(k) ? k : written.get(all.find((x) => x.key === k)?.text ?? "") ?? null);
        const inferences = [
          { premises: ["k1"], conclusion: "k2" },
          { premises: ["k2"], conclusion: "k4" },
          { premises: ["k4", "k1"], conclusion: "k3" },
        ].filter((x) => [x.conclusion, ...x.premises].some((k) => keys.has(k)) && [x.conclusion, ...x.premises].every((k) => end(k) !== null))
          .map((x) => ({ premises: x.premises.map((k) => end(k)!), conclusion: end(x.conclusion)! }));
        return { claims, same: [], inferences };
      }
    case "reader":
      // Đọc khung hình video (server/media/frames.ts): một mục cho mỗi ảnh gửi kèm.
      if ("frames" in ((req.schema as { properties?: object }).properties ?? {})) {
        return { frames: (req.attachments ?? []).map((_, i) => ({ index: i + 1, text: `(Demo) Chữ trên slide ${i + 1}: đạo hàm của $x^2$ là $2x$.` })) };
      }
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
        case "reply":
          return {
            learnerModel: "Người học đang hỏi thêm để nối ý vừa học.", questionUpdates: [],
            action: { kind: "reply", markdown: "(Demo) Mình có thể thêm ví dụ hoặc đổi cách giải thích. Với đạo hàm, hãy hình dung độ dốc của một con đường ngay tại chỗ bạn đứng: thử dịch một đoạn thật nhỏ rồi xem độ cao thay đổi ra sao.", illustrate: null },
            check: null,
          };
        case "predict":
          return { learnerModel: "Đang vào nút đầu.", questionUpdates: [], action: { kind: "predict", nodeId: node, question: predict(node) }, check: null };
        case "explain":
          return {
            learnerModel: "Đã đoán, cần giảng.",
            questionUpdates: [],
            action: {
              kind: "explain", nodeId: node, isRepair: false, method: "intuition", stepSummary: `Đã học: ${NODES[node] ?? node}.`,
              markdown: `**${NODES[node] ?? node}.** Lấy hai điểm rất gần nhau trên đồ thị $y = x^2$. Độ dốc giữa chúng là $\\frac{(x+h)^2 - x^2}{h} = 2x + h$. Khi $h$ nhỏ dần, nó tiến tới $2x$.`,
            },
            check: node === "n2"
              ? open("Sau $t$ giây, một xe đi được $t^2$ mét. Lúc giây thứ 3 kết thúc, xe chạy nhanh bao nhiêu? Bạn dùng ý nào, vì sao? Hãy trình bày cách tính.", "elaboration")
              : choice("Độ dốc của $y = x^2$ tại $x = 3$ là bao nhiêu?", ["3", "6", "9"], 1, "$2 \\cdot 3 = 6$.", "retrieval"),
          };
        case "explain_or_advance": {
          // Câu vận dụng của n2 (xe đi $t^2$ mét): vận tốc lúc $t = 3$ là $2t = 6$ m/s. Chấm theo câu trả lời mới nhất.
          const said = req.prompt.includes("Người học trả lời: ") ? req.prompt.split("Người học trả lời: ").at(-1)!.split(/\n(?:Độ tự tin|Thời gian|Suy nghĩ|Câu hỏi của người học)|\n\n(?:#|Câu hỏi:)/)[0] : "";
          const has = (n: string) => saysNumber(said, Number(n));
          const assessment = node !== "n2" ? null : has("6") ? { verdict: "correct", misconception: null } : {
            verdict: "incorrect",
            misconception: has("9") ? "Lấy quãng đường $t^2 = 9$ mét làm vận tốc, thay vì tốc độ thay đổi tức thời $2t$." : "Chưa nhận ra vận tốc tức thời là đạo hàm của quãng đường theo thời gian.",
          };
          return {
            learnerModel: `Đã hiểu ${node}.`,
            checkAssessment: assessment,
            questionUpdates: [],
            action: {
              kind: "advance", completedNodeId: node,
              // Như gia sư thật được phép: sang bước dù chưa đúng, chỗ hổng vẫn được giữ lại để ôn.
              feedback: assessment?.verdict === "incorrect" ? "Chưa đúng: vận tốc lúc $t = 3$ là đạo hàm $2t = 6$ m/s. Ta đi tiếp, chỗ này sẽ được nhắc lại khi ôn." : "Đúng rồi, bạn đã dùng được ý vừa học.",
              nextNodeId, nextPredict: nextNodeId ? predict(nextNodeId) : null,
            },
            check: null,
          };
        }
        case "explain_back":
          return {
            learnerModel: "Xong mọi nút.",
            questionUpdates: [],
            action: { kind: "explain_back", question: open("Giải thích lại toàn bộ đạo hàm bằng lời của bạn, như cho một người chưa học. Rồi viết 3 điều rút ra và 3 bước tiếp theo.", "feynman") },
            check: null,
          };
        default:
          return {
            learnerModel: "Hoàn thành.",
            questionUpdates: [],
            action: {
              kind: "finish", feedback: "(Demo) Bạn giải thích được ý chính.",
              gaps: ["Chưa nói vì sao lấy giới hạn khi h tiến về 0"], nextSteps: ["Thử đạo hàm của $x^3$"],
            },
            check: null,
          };
      }
    }
  }
}
