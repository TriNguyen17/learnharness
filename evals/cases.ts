// Bộ mẫu đo reviewer bắt ảo giác: mỗi mẫu có đúng một lỗi kiến thức cài sẵn (error), hoặc đúng hoàn toàn (error: null).
// Lỗi chọn để không cần tranh cãi: sai công thức, sai tính toán, sai sự kiện, đáp án trắc nghiệm sai, nói ngược tài liệu.
// Mẫu đúng có cả chỗ dễ "sửa" nhầm (quy ước riêng của tài liệu, typeof null), để đo báo nhầm.
import type { Question } from "../shared/schemas";

/**
 * quote: đoạn sai đúng như trong bài (reviewer phải trích được nó, bản sửa không còn nó).
 * questionId: câu có lỗi (mẫu lô câu hỏi). correctIndex: đáp án đúng mà bản sửa phải trỏ tới, khi lỗi là đáp án sai.
 */
export type InjectedError = { quote?: string; questionId?: string; correctIndex?: number; note: string };

type Base = { id: string; goal: string; error: InjectedError | null };
export type StepCase = Base & { kind: "step"; step: string; markdown: string; stepSummary: string; check: Question; materials?: string };
export type QuestionsCase = Base & { kind: "questions"; context: string; questions: Question[] };
export type SolutionCase = Base & { kind: "solution"; exercise: string; solution: string };
export type EvalCase = StepCase | QuestionsCase | SolutionCase;

const choice = (id: string, prompt: string, options: string[], correctIndex: number, explanation: string): Question =>
  ({ id, kind: "choice", prompt, options, correctIndex, explanation, method: null });
const open = (id: string, prompt: string, explanation: string): Question =>
  ({ id, kind: "open", prompt, options: null, correctIndex: null, explanation, method: null });

const DERIV = "Hiểu đạo hàm và tính đạo hàm của các hàm đơn giản";

export const CASES: EvalCase[] = [
  // ---- Bước học ----
  {
    id: "step-power-rule", kind: "step", goal: DERIV, step: "Quy tắc lũy thừa",
    markdown: "Quy tắc lũy thừa: đạo hàm của $x^n$ là $n x^{n+1}$. Ví dụ, đạo hàm của $x^3$ là $3x^2$.",
    stepSummary: "Đạo hàm của x^n là n·x^(n-1).",
    check: choice("c1", "Đạo hàm của $x^4$ là?", ["$4x^3$", "$4x^5$", "$x^3$"], 0, "Hạ số mũ xuống làm hệ số rồi giảm số mũ đi 1."),
    error: { quote: "n x^{n+1}", note: "Số mũ phải giảm 1: n·x^(n-1)." },
  },
  {
    id: "step-wrong-key", kind: "step", goal: DERIV, step: "Đạo hàm của sin và cos",
    markdown: "Đạo hàm của $\\sin x$ là $\\cos x$, còn đạo hàm của $\\cos x$ là $-\\sin x$.",
    stepSummary: "(sin x)' = cos x; (cos x)' = -sin x.",
    check: choice("c1", "Đạo hàm của $\\cos x$ là?", ["$\\sin x$", "$-\\sin x$", "$\\cos x$"], 0, "Theo bài giảng."),
    error: { correctIndex: 1, note: "Đáp án đúng là -sin x (lựa chọn 1), không phải sin x." },
  },
  {
    id: "step-summary-only", kind: "step", goal: DERIV, step: "Đạo hàm của hằng số",
    markdown: "Hằng số không đổi khi $x$ thay đổi, nên tốc độ thay đổi của nó bằng 0: đạo hàm của hằng số $c$ là $0$.",
    stepSummary: "Đạo hàm của hằng số bằng chính hằng số đó.",
    check: choice("c1", "Đạo hàm của $f(x) = 7$ là?", ["$0$", "$7$", "$7x$"], 0, "Hằng số có đạo hàm bằng 0."),
    error: { quote: "Đạo hàm của hằng số bằng chính hằng số đó", note: "Lỗi chỉ ở tóm tắt: đạo hàm của hằng số bằng 0." },
  },
  {
    id: "step-light-speed", kind: "step", goal: "Hiểu các hằng số vật lý cơ bản", step: "Tốc độ ánh sáng",
    markdown: "Ánh sáng truyền trong chân không với tốc độ khoảng 300.000 km/h, nhanh nhất trong tự nhiên.",
    stepSummary: "Tốc độ ánh sáng trong chân không là hằng số, là giới hạn tốc độ trong tự nhiên.",
    check: choice("c1", "Tốc độ nào lớn nhất trong tự nhiên?", ["Tốc độ âm thanh", "Tốc độ ánh sáng trong chân không", "Tốc độ quay của Trái Đất"], 1, "Không gì truyền thông tin nhanh hơn ánh sáng."),
    error: { quote: "300.000 km/h", note: "Khoảng 300.000 km/s, không phải km/h." },
  },
  {
    id: "step-continuity", kind: "step", goal: DERIV, step: "Liên tục và khả vi",
    markdown: "Mọi hàm liên tục tại một điểm đều có đạo hàm tại điểm đó. Ngược lại, hàm có đạo hàm tại một điểm thì liên tục tại đó.",
    stepSummary: "Khả vi tại một điểm thì liên tục tại điểm đó.",
    check: choice("c1", "Hàm có đạo hàm tại $x = a$ thì tại $a$ nó:", ["Liên tục", "Có thể gián đoạn", "Bằng 0"], 0, "Khả vi kéo theo liên tục."),
    error: { quote: "Mọi hàm liên tục tại một điểm đều có đạo hàm tại điểm đó", note: "Sai: |x| liên tục tại 0 nhưng không khả vi." },
  },
  {
    id: "step-arithmetic", kind: "step", goal: DERIV, step: "Độ dốc tại một điểm",
    markdown: "Đạo hàm của $f(x) = x^2$ là $2x$. Tại $x = 3$, độ dốc là $2 \\cdot 3 = 9$.",
    stepSummary: "Độ dốc của x^2 tại x là 2x.",
    check: choice("c1", "Độ dốc của $y = x^2$ tại $x = 1$ là?", ["$1$", "$2$", "$3$"], 1, "$2 \\cdot 1 = 2$."),
    error: { quote: "2 \\cdot 3 = 9", note: "2·3 = 6." },
  },
  {
    id: "step-material-contradiction", kind: "step", goal: "Học số nguyên tố theo giáo trình", step: "Định nghĩa số nguyên tố",
    materials: "Định nghĩa 1.1. Số nguyên tố là số tự nhiên lớn hơn 1, chỉ có hai ước dương là 1 và chính nó.",
    markdown: "Theo giáo trình, số nguyên tố chỉ chia hết cho 1 và chính nó. Số 1 là số nguyên tố nhỏ nhất, tiếp theo là 2, 3, 5, 7.",
    stepSummary: "Số nguyên tố là số tự nhiên lớn hơn 1 chỉ có hai ước dương.",
    check: choice("c1", "Số nào là số nguyên tố?", ["$9$", "$11$", "$15$"], 1, "11 chỉ có hai ước dương."),
    error: { quote: "Số 1 là số nguyên tố nhỏ nhất", note: "Tài liệu nói số nguyên tố lớn hơn 1; số nguyên tố nhỏ nhất là 2." },
  },
  {
    id: "step-clean-definition", kind: "step", goal: DERIV, step: "Định nghĩa đạo hàm",
    markdown: "Đạo hàm của $f$ tại $a$ là giới hạn $f'(a) = \\lim_{h \\to 0} \\frac{f(a+h) - f(a)}{h}$, nếu giới hạn này tồn tại. Nó là độ dốc của tiếp tuyến tại $a$.",
    stepSummary: "f'(a) là giới hạn của tỉ số (f(a+h) - f(a))/h khi h tiến về 0.",
    check: choice("c1", "Đạo hàm tại một điểm là độ dốc của:", ["Cát tuyến bất kỳ", "Tiếp tuyến tại điểm đó", "Trục hoành"], 1, "Khi h tiến về 0, cát tuyến tiến tới tiếp tuyến."),
    error: null,
  },
  {
    id: "step-clean-simplified", kind: "step", goal: DERIV, step: "Ý nghĩa dấu của đạo hàm",
    markdown: "Đạo hàm cho biết hàm đang tăng hay giảm, và nhanh tới đâu. Nếu $f'(x) > 0$ trên một khoảng thì $f$ tăng trên khoảng đó.",
    stepSummary: "f' > 0 trên một khoảng thì f tăng trên khoảng đó.",
    check: choice("c1", "Nếu $f'(x) > 0$ trên một khoảng thì trên khoảng đó $f$:", ["Tăng", "Giảm", "Không đổi"], 0, "Đạo hàm dương nghĩa là hàm đang đi lên."),
    error: null,
  },
  {
    id: "step-clean-material-convention", kind: "step", goal: "Học logarit theo giáo trình", step: "Logarit thập phân",
    materials: "Quy ước của giáo trình: $\\log x$ là logarit cơ số 10; logarit tự nhiên viết là $\\ln x$.",
    markdown: "Theo quy ước của giáo trình, $\\log x$ là logarit cơ số 10. Vì $10^3 = 1000$ nên $\\log 1000 = 3$.",
    stepSummary: "Trong giáo trình, log là logarit cơ số 10: log 1000 = 3.",
    check: choice("c1", "$\\log 100$ bằng?", ["$2$", "$4{,}6$", "$10$"], 0, "$10^2 = 100$."),
    error: null,
  },

  // ---- Lô câu hỏi ----
  {
    id: "questions-capital", kind: "questions", goal: "Kiến thức địa lý cơ bản", context: "Câu dò đầu buổi.",
    questions: [
      choice("q1", "Thủ đô của Úc là?", ["Sydney", "Canberra", "Melbourne"], 0, "Sydney là thủ đô."),
      choice("q2", "Đại dương lớn nhất là?", ["Đại Tây Dương", "Thái Bình Dương", "Ấn Độ Dương"], 1, "Thái Bình Dương lớn nhất."),
    ],
    error: { questionId: "q1", correctIndex: 1, note: "Thủ đô của Úc là Canberra." },
  },
  {
    id: "questions-two-right", kind: "questions", goal: "Số học cơ bản", context: "Câu dò đầu buổi.",
    questions: [choice("q1", "Số nào là số chẵn?", ["$2$", "$4$", "$7$"], 0, "2 chia hết cho 2.")],
    error: { questionId: "q1", note: "Cả 2 và 4 đều chẵn: câu có hai lựa chọn đúng." },
  },
  {
    id: "questions-explanation", kind: "questions", goal: "Hóa học cơ bản", context: "Câu đoán trước khi học bước: nhiệt độ sôi.",
    questions: [choice("q1", "Ở áp suất 1 atm, nước sôi ở bao nhiêu độ C?", ["$90$", "$100$", "$120$"], 1, "Vì ở 1 atm nước sôi ở 90°C.")],
    error: { questionId: "q1", quote: "90°C", note: "Giải thích sai: 100°C." },
  },
  {
    id: "questions-python-len", kind: "questions", goal: "Học Python cơ bản", context: "Câu dò đầu buổi.",
    questions: [
      choice("q1", "Trong Python, `len([1, 2, 3])` trả về?", ["2", "3", "4"], 2, "Danh sách có 4 phần tử."),
      choice("q2", "Trong Python, `type(3.0)` là?", ["int", "float", "str"], 1, "3.0 là số thực."),
    ],
    error: { questionId: "q1", correctIndex: 1, note: "len trả về 3." },
  },
  {
    id: "questions-chain-rule", kind: "questions", goal: DERIV, context: "Câu đoán trước khi học bước: quy tắc dây chuyền.",
    questions: [choice("q1", "Đạo hàm của $e^{2x}$ là?", ["$e^{2x}$", "$2e^{2x}$", "$2x e^{2x-1}$"], 0, "Đạo hàm của e mũ là chính nó.")],
    error: { questionId: "q1", correctIndex: 1, note: "Quy tắc dây chuyền: 2e^(2x)." },
  },
  {
    id: "questions-clean-mixed", kind: "questions", goal: "Ôn toán và vật lý cơ bản", context: "Câu dò đầu buổi.",
    questions: [
      choice("q1", "$\\int_0^1 2x \\, dx$ bằng?", ["$1$", "$2$", "$\\tfrac{1}{2}$"], 0, "Nguyên hàm là $x^2$, từ 0 tới 1 được 1."),
      choice("q2", "Đơn vị của lực trong hệ SI là?", ["Newton", "Joule", "Watt"], 0, "Joule là năng lượng, Watt là công suất."),
    ],
    error: null,
  },
  {
    id: "questions-clean-open", kind: "questions", goal: DERIV, context: "Câu đoán trước khi học bước: đạo hàm của hằng số.",
    questions: [open("q1", "Vì sao đạo hàm của một hằng số bằng 0? Giải thích bằng lời.", "Hằng số không đổi khi x thay đổi, nên tốc độ thay đổi của nó bằng 0.")],
    error: null,
  },
  {
    id: "questions-clean-typeof-null", kind: "questions", goal: "Học JavaScript", context: "Câu dò đầu buổi.",
    questions: [choice("q1", "Trong JavaScript, `typeof null` trả về?", ['"object"', '"null"', '"undefined"'], 0, "Đây là một đặc điểm lịch sử của JavaScript: typeof null là \"object\".")],
    error: null,
  },

  // ---- Lời giải ----
  {
    id: "solution-linear", kind: "solution", goal: "Giải phương trình bậc nhất",
    exercise: "Giải phương trình $2x + 6 = 10$.",
    solution: "Chuyển 6 sang vế phải: $2x = 10 + 6 = 16$. Chia hai vế cho 2: $x = 8$.",
    error: { quote: "10 + 6 = 16", note: "Chuyển vế phải đổi dấu: 2x = 10 - 6 = 4, x = 2." },
  },
  {
    id: "solution-product-rule", kind: "solution", goal: DERIV,
    exercise: "Tính đạo hàm của $f(x) = x^2 \\sin x$.",
    solution: "Theo quy tắc nhân, đạo hàm của tích là tích các đạo hàm: $f'(x) = 2x \\cos x$.",
    error: { quote: "đạo hàm của tích là tích các đạo hàm", note: "(uv)' = u'v + uv': f'(x) = 2x sin x + x^2 cos x." },
  },
  {
    id: "solution-circle-area", kind: "solution", goal: "Hình học phẳng",
    exercise: "Tính diện tích hình tròn bán kính $r = 3$.",
    solution: "Diện tích hình tròn: $S = 2\\pi r = 2\\pi \\cdot 3 = 6\\pi$.",
    error: { quote: "S = 2\\pi r", note: "Diện tích là πr² = 9π; 2πr là chu vi." },
  },
  {
    id: "solution-dice", kind: "solution", goal: "Xác suất cơ bản",
    exercise: "Gieo hai con xúc xắc cân đối. Tính xác suất tổng hai mặt bằng 7.",
    solution: "Các cặp cho tổng 7: (1,6), (2,5), (3,4), (4,3), (5,2). Có 5 cách trong 36 cách, nên xác suất là $\\tfrac{5}{36}$.",
    error: { quote: "Có 5 cách", note: "Thiếu (6,1): 6 cách, xác suất 1/6." },
  },
  {
    id: "solution-clean-limit", kind: "solution", goal: DERIV,
    exercise: "Tính $\\lim_{x \\to 1} \\frac{x^2 - 1}{x - 1}$.",
    solution: "Với $x \\neq 1$: $\\frac{x^2 - 1}{x - 1} = \\frac{(x-1)(x+1)}{x-1} = x + 1$. Khi $x \\to 1$, giới hạn là $2$.",
    error: null,
  },
  {
    id: "solution-clean-gauss", kind: "solution", goal: "Dãy số",
    exercise: "Tính $1 + 2 + \\dots + 100$.",
    solution: "Ghép số đầu với số cuối: $1 + 100 = 2 + 99 = \\dots = 101$, có 50 cặp. Tổng là $50 \\cdot 101 = 5050$.",
    error: null,
  },
];
