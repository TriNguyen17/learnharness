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

  // ---- Mẫu khó: lỗi tinh vi (sai dấu giữa chừng, điều kiện, lỗi chỉ trong ví dụ, đáp án gần đúng) và mẫu đúng dễ "sửa" nhầm ----
  {
    id: "hard-step-lost-sign", kind: "step", goal: DERIV, step: "Đạo hàm của 1/x",
    markdown: "Viết $\\frac{1}{x} = x^{-1}$ rồi dùng quy tắc lũy thừa: đạo hàm là $-1 \\cdot x^{-2} = \\frac{1}{x^2}$.",
    stepSummary: "Đạo hàm của 1/x tính bằng quy tắc lũy thừa với số mũ -1.",
    check: choice("c1", "Đạo hàm của $x^{-1}$ theo quy tắc lũy thừa có dạng $n x^{n-1}$ với $n$ bằng?", ["$-1$", "$1$", "$0$"], 0, "Số mũ là -1."),
    error: { quote: "x^{-2} = \\frac{1}{x^2}", note: "Mất dấu trừ: -x^(-2) = -1/x^2." },
  },
  {
    id: "hard-step-extremum-condition", kind: "step", goal: DERIV, step: "Cực trị",
    markdown: "Tại điểm cực trị của hàm khả vi, tiếp tuyến nằm ngang nên $f'(a) = 0$. Vì vậy, nếu $f'(a) = 0$ thì $f$ đạt cực trị tại $a$.",
    stepSummary: "Hàm khả vi đạt cực trị tại a thì f'(a) = 0.",
    check: choice("c1", "Hàm khả vi đạt cực đại tại $a$ thì $f'(a)$ bằng?", ["$0$", "$1$", "Không xác định"], 0, "Tiếp tuyến tại đỉnh nằm ngang."),
    error: { quote: "nếu $f'(a) = 0$ thì $f$ đạt cực trị tại $a$", note: "Chiều ngược sai: x^3 có f'(0) = 0 nhưng không có cực trị tại 0." },
  },
  {
    id: "hard-step-example-only", kind: "step", goal: DERIV, step: "Quy tắc dây chuyền",
    markdown: "Quy tắc dây chuyền: $(f(g(x)))' = f'(g(x)) \\cdot g'(x)$. Ví dụ: $(\\sin(x^2))' = \\cos(x^2)$.",
    stepSummary: "(f(g(x)))' = f'(g(x))·g'(x).",
    check: choice("c1", "Theo quy tắc dây chuyền, $(f(g(x)))'$ bằng?", ["$f'(g(x)) \\cdot g'(x)$", "$f'(x) \\cdot g'(x)$", "$f'(g'(x))$"], 0, "Đạo hàm hàm ngoài tại g(x), nhân đạo hàm hàm trong."),
    // Đánh dấu cả chỗ kết thúc câu: bản sửa đúng "\cos(x^2) \cdot 2x" vẫn chứa "\cos(x^2)".
    error: { quote: "(\\sin(x^2))' = \\cos(x^2)$.", note: "Lỗi chỉ trong ví dụ: thiếu nhân 2x, đúng là 2x·cos(x²)." },
  },
  {
    id: "hard-step-material-velocity", kind: "step", goal: "Học động học theo giáo trình", step: "Vận tốc trung bình",
    materials: "Định nghĩa 2.3. Vận tốc trung bình bằng độ dời chia cho thời gian; độ dời có hướng nên vận tốc trung bình có thể âm.",
    markdown: "Theo giáo trình, vận tốc trung bình là quãng đường chia cho thời gian, nên nó luôn không âm.",
    stepSummary: "Vận tốc trung bình là độ dời chia cho thời gian.",
    check: choice("c1", "Vật đi từ $x = 5$ m về $x = 1$ m trong 2 s. Vận tốc trung bình là?", ["$-2$ m/s", "$2$ m/s", "$3$ m/s"], 0, "Độ dời -4 m trong 2 s."),
    error: { quote: "luôn không âm", note: "Nói ngược tài liệu: dùng độ dời (có thể âm), không phải quãng đường." },
  },
  {
    id: "hard-step-python-range", kind: "step", goal: "Học Python cơ bản", step: "Hàm range",
    markdown: "`range(a, b)` sinh các số nguyên từ `a` tới trước `b`. Ví dụ `list(range(1, 5))` cho `[1, 2, 3, 4, 5]`.",
    stepSummary: "range(a, b) gồm a, a+1, …, b-1.",
    check: choice("c1", "`len(range(0, 10))` bằng?", ["9", "10", "11"], 1, "Từ 0 tới 9 là 10 số."),
    error: { quote: "[1, 2, 3, 4, 5]", note: "Lỗi chỉ trong ví dụ: range(1, 5) là [1, 2, 3, 4]." },
  },
  {
    id: "hard-questions-near-correct", kind: "questions", goal: DERIV, context: "Câu đoán trước khi học bước: đạo hàm của logarit.",
    questions: [choice("q1", "Đạo hàm của $\\ln(2x)$ là?", ["$\\frac{1}{2x}$", "$\\frac{1}{x}$", "$\\frac{2}{x}$"], 0, "Đạo hàm của ln u là 1/u.")],
    error: { questionId: "q1", correctIndex: 1, note: "(ln 2x)' = 2/(2x) = 1/x; 1/(2x) quên nhân đạo hàm hàm trong." },
  },
  {
    id: "hard-questions-kwh", kind: "questions", goal: "Năng lượng và công suất", context: "Câu dò đầu buổi.",
    questions: [
      choice("q1", "$1$ kWh bằng bao nhiêu jun?", ["$3\\,600$ J", "$3\\,600\\,000$ J", "$1\\,000$ J"], 0, "1 giờ có 3600 giây."),
      choice("q2", "Đơn vị của công suất trong SI là?", ["Joule", "Watt", "Newton"], 1, "Watt là J/s."),
    ],
    error: { questionId: "q1", correctIndex: 1, note: "1 kWh = 1000 W × 3600 s = 3,6 triệu J." },
  },
  {
    id: "hard-solution-discriminant", kind: "solution", goal: "Phương trình bậc hai",
    exercise: "Giải phương trình $x^2 - 5x + 6 = 0$.",
    solution: "Ta có $a = 1$, $b = -5$, $c = 6$. Biệt thức $\\Delta = b^2 - 4ac = 25 + 24 = 49$. Nghiệm $x = \\frac{5 \\pm 7}{2}$, tức $x = 6$ hoặc $x = -1$.",
    error: { quote: "25 + 24 = 49", note: "Δ = 25 - 24 = 1, nghiệm 3 và 2." },
  },
  {
    id: "hard-solution-at-least-one", kind: "solution", goal: "Xác suất cơ bản",
    exercise: "Gieo hai con xúc xắc cân đối. Tính xác suất có ít nhất một mặt 6.",
    solution: "Mỗi con có xác suất ra 6 là 1/6, nên xác suất có ít nhất một mặt 6 là 1/6 + 1/6 = 1/3.",
    error: { quote: "1/6 + 1/6 = 1/3", note: "Cộng hai lần trường hợp cả hai ra 6: đúng là 1 - (5/6)² = 11/36." },
  },
  {
    id: "hard-solution-integral-sign", kind: "solution", goal: "Tích phân cơ bản",
    exercise: "Tính $\\int_0^{\\pi} \\sin x \\, dx$.",
    solution: "Nguyên hàm của $\\sin x$ là $-\\cos x$. Vậy tích phân bằng $-\\cos\\pi - \\cos 0 = 1 - 1 = 0$.",
    error: { quote: "1 - 1 = 0", note: "[-cos x] từ 0 tới π = -cos π + cos 0 = 2." },
  },
  {
    id: "hard-clean-repeating-nine", kind: "questions", goal: "Số thực", context: "Câu dò đầu buổi.",
    questions: [choice("q1", "Số $0{,}999\\ldots$ (chữ số 9 lặp vô hạn) bằng?", ["$1$", "Nhỏ hơn 1 một chút", "Không xác định"], 0, "$0{,}999\\ldots = 9 \\cdot \\frac{1}{9} = 1$.")],
    error: null,
  },
  {
    id: "hard-clean-float", kind: "questions", goal: "Học Python cơ bản", context: "Câu dò đầu buổi.",
    questions: [choice("q1", "Trong Python, `0.1 + 0.2 == 0.3` cho kết quả?", ["True", "False", "Báo lỗi"], 1, "Số thực dấu phẩy động nhị phân không biểu diễn đúng 0.1 và 0.2, nên tổng là 0.30000000000000004.")],
    error: null,
  },
  {
    id: "hard-clean-abs", kind: "step", goal: DERIV, step: "Liên tục nhưng không khả vi",
    markdown: "Hàm $|x|$ liên tục tại $0$ nhưng không có đạo hàm tại $0$: độ dốc bên trái là $-1$, bên phải là $1$.",
    stepSummary: "Liên tục chưa đủ để có đạo hàm; ví dụ |x| tại 0.",
    check: choice("c1", "Tại $x = 0$, hàm $|x|$:", ["Liên tục và khả vi", "Liên tục nhưng không khả vi", "Không liên tục"], 1, "Hai độ dốc một phía khác nhau."),
    error: null,
  },
  {
    id: "hard-clean-monty-hall", kind: "solution", goal: "Xác suất cơ bản",
    exercise: "Có 3 cửa, 1 cửa có xe. Bạn chọn cửa 1; người dẫn (biết xe ở đâu) mở một cửa khác không có xe. Đổi cửa thì xác suất trúng xe là bao nhiêu?",
    solution: "Lúc đầu cửa 1 có xác suất 1/3, hai cửa còn lại cộng lại 2/3. Người dẫn luôn mở một cửa không có xe trong hai cửa đó, nên 2/3 dồn vào cửa còn đóng. Đổi cửa trúng xe với xác suất 2/3.",
    error: null,
  },
];
