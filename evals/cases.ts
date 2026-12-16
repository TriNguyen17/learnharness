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
/** quotes: đoạn gia sư trích từ tài liệu (app đã kiểm có nguyên văn), reviewer thấy như trong app. */
export type StepCase = Base & { kind: "step"; step: string; markdown: string; stepSummary: string; check: Question; materials?: string; quotes?: { text: string; material: string }[] };
export type QuestionsCase = Base & { kind: "questions"; context: string; questions: Question[] };
export type SolutionCase = Base & { kind: "solution"; exercise: string; solution: string };
export type EvalCase = StepCase | QuestionsCase | SolutionCase;

const choice = (id: string, prompt: string, options: string[], correctIndex: number, explanation: string): Question =>
  ({ id, kind: "choice", prompt, options, correctIndex, explanation, method: null });
const open = (id: string, prompt: string, explanation: string): Question =>
  ({ id, kind: "open", prompt, options: null, correctIndex: null, explanation, method: null });

const DERIV = "Hiểu đạo hàm và tính đạo hàm của các hàm đơn giản";

const PHYS_MATERIAL = "Chương 2. Chuyển động thẳng biến đổi đều\n\n2.1. Quy ước chung. Trong toàn bộ giáo trình, chiều dương được chọn theo chiều chuyển động ban đầu của vật, gốc thời gian là lúc vật bắt đầu chuyển động, và nếu đề bài không nói khác thì lấy gia tốc trọng trường $g = 10$ m/s². Bỏ qua sức cản của không khí trừ khi có ghi chú riêng.\n\n2.2. Gia tốc. Gia tốc trung bình bằng độ biến thiên vận tốc chia cho khoảng thời gian xảy ra biến thiên đó: $a = \\frac{\\Delta v}{\\Delta t}$. Đơn vị của gia tốc trong hệ SI là m/s². Trong chuyển động thẳng biến đổi đều, gia tốc không đổi theo thời gian.\n\n2.3. Công thức vận tốc. Vận tốc tại thời điểm $t$ là $v = v_0 + at$, với $v_0$ là vận tốc ban đầu. Nếu $a$ cùng dấu với $v$ thì vật chuyển động nhanh dần; ngược dấu thì chậm dần.\n\n2.4. Công thức độ dời. Độ dời sau thời gian $t$ là $s = v_0 t + \\frac{1}{2} a t^2$. Hệ thức độc lập thời gian: $v^2 - v_0^2 = 2as$.\n\n2.5. Rơi tự do. Rơi tự do là chuyển động của vật chỉ dưới tác dụng của trọng lực, thả không vận tốc đầu. Đây là chuyển động nhanh dần đều với gia tốc $g$, hướng thẳng đứng xuống dưới. Với chiều dương hướng xuống, quãng đường rơi sau thời gian $t$ là $h = \\frac{1}{2} g t^2$ và vận tốc là $v = gt$. Mọi vật rơi tự do tại cùng một nơi đều có cùng gia tốc, không phụ thuộc khối lượng.\n\n2.6. Ví dụ. Một ô tô đang chạy với vận tốc 20 m/s thì hãm phanh, chuyển động chậm dần đều và dừng lại sau 5 s. Gia tốc của ô tô là $a = \\frac{0 - 20}{5} = -4$ m/s², và quãng đường đi được trong lúc hãm là $s = 20 \\cdot 5 + \\frac{1}{2}(-4)(5^2) = 50$ m.\n\n2.7. Bài tập. (1) Một vật rơi tự do từ độ cao 45 m. Tính thời gian rơi và vận tốc khi chạm đất. (2) Một đoàn tàu tăng tốc từ 36 km/h lên 54 km/h trong 10 s. Tính gia tốc.";
const ALGO_MATERIAL = "Chương 3. Độ phức tạp thuật toán\n\n3.1. Quy ước. Trong giáo trình này, $\\log n$ không ghi cơ số luôn là logarit cơ số 2, vì các thuật toán ở đây thường chia đôi dữ liệu. Logarit tự nhiên được viết là $\\ln n$. Độ phức tạp được đo bằng số phép so sánh trong trường hợp xấu nhất, trừ khi ghi khác.\n\n3.2. Ký hiệu O lớn. Ta nói $f(n) = O(g(n))$ nếu tồn tại hằng số $c > 0$ và $n_0$ sao cho $f(n) \\le c \\cdot g(n)$ với mọi $n \\ge n_0$. Ví dụ $3n^2 + 5n = O(n^2)$.\n\n3.3. Tìm kiếm tuần tự. Duyệt lần lượt từng phần tử cho tới khi gặp giá trị cần tìm. Trường hợp xấu nhất cần $n$ phép so sánh, nên độ phức tạp là $O(n)$.\n\n3.4. Tìm kiếm nhị phân. Chỉ áp dụng cho mảng đã sắp xếp. Mỗi bước so sánh giá trị cần tìm với phần tử ở giữa đoạn đang xét rồi bỏ đi một nửa. Trường hợp xấu nhất cần $\\lfloor \\log n \\rfloor + 1$ phép so sánh, nên độ phức tạp là $O(\\log n)$.\n\n3.5. Sắp xếp. Sắp xếp nổi bọt cần $O(n^2)$ phép so sánh. Sắp xếp trộn chia đôi mảng, sắp xếp từng nửa rồi trộn lại, cần $O(n \\log n)$ phép so sánh.\n\n3.6. Bài tập. (1) Mảng đã sắp xếp có 500 phần tử. Tìm kiếm nhị phân cần tối đa bao nhiêu phép so sánh? (2) Chứng minh $n \\log n = O(n^2)$.";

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

  // ---- Mẫu tinh vi: lỗi chỉ thấy khi đối chiếu kỹ (một con số trong tài liệu, chiều "khi và chỉ khi", hiểu sai đoạn trích đúng,
  // nghiệm ngoại lai, đếm số hạng) và mẫu đúng nhưng trái trực giác, dễ bị "sửa" nhầm ----
  {
    id: "subtle-step-iff-bounded", kind: "step", goal: "Giải tích: dãy số", step: "Dãy hội tụ",
    markdown: "Định lý về dãy hội tụ: một dãy số thực hội tụ khi và chỉ khi nó bị chặn. Ví dụ, dãy $\\frac{1}{n}$ bị chặn trong $[0, 1]$ và hội tụ về $0$.",
    stepSummary: "Dãy số thực hội tụ thì bị chặn.",
    check: choice("c1", "Dãy $\\frac{1}{n}$ hội tụ về?", ["$0$", "$1$", "Không hội tụ"], 0, "Khi n lớn dần, 1/n nhỏ dần về 0."),
    error: { quote: "hội tụ khi và chỉ khi nó bị chặn", note: "Chỉ đúng một chiều: (-1)^n bị chặn nhưng không hội tụ." },
  },
  {
    id: "subtle-step-misread-quote", kind: "step", goal: "Học giải tích theo giáo trình", step: "Giá trị lớn nhất, nhỏ nhất",
    materials: "Định lý 3.2. Nếu $f$ liên tục trên đoạn $[a, b]$ thì $f$ đạt giá trị lớn nhất và giá trị nhỏ nhất trên đoạn đó.",
    quotes: [{ text: "Nếu $f$ liên tục trên đoạn $[a, b]$ thì $f$ đạt giá trị lớn nhất và giá trị nhỏ nhất trên đoạn đó", material: "Giải tích 1" }],
    markdown: "Giáo trình viết: \"Nếu $f$ liên tục trên đoạn $[a, b]$ thì $f$ đạt giá trị lớn nhất và giá trị nhỏ nhất trên đoạn đó\". Nghĩa là mọi hàm liên tục trên một khoảng, kể cả khoảng mở như $(0, 1)$, đều đạt giá trị lớn nhất và nhỏ nhất.",
    stepSummary: "Hàm liên tục trên đoạn [a, b] đạt giá trị lớn nhất và nhỏ nhất trên đoạn đó.",
    check: choice("c1", "Hàm $f(x) = x$ trên đoạn $[0, 1]$ đạt giá trị lớn nhất bằng?", ["$1$", "$0$", "Không đạt"], 0, "f tăng nên lớn nhất tại x = 1."),
    error: { quote: "kể cả khoảng mở như $(0, 1)$", note: "Đoạn trích đúng nhưng hiểu sai: định lý cần đoạn đóng; f(x) = x trên (0, 1) không đạt giá trị lớn nhất." },
  },
  {
    id: "subtle-step-material-number", kind: "step", goal: "Học nhiệt học theo giáo trình", step: "Nhiệt dung riêng",
    materials: "Bảng 4.1. Nhiệt dung riêng của nước là 4200 J/(kg·K); của nhôm là 880 J/(kg·K); của đồng là 380 J/(kg·K).",
    markdown: "Theo bảng 4.1 của giáo trình, nhiệt dung riêng của nước là 4200 J/(kg·K), của nhôm là 800 J/(kg·K). Vì vậy cùng khối lượng và cùng nhiệt lượng, nhôm nóng lên nhanh hơn nước nhiều.",
    stepSummary: "Chất có nhiệt dung riêng nhỏ thì nóng lên nhanh hơn khi nhận cùng nhiệt lượng.",
    check: choice("c1", "Cùng khối lượng, cùng nhiệt lượng, chất nào nóng lên nhanh hơn?", ["Nước", "Nhôm", "Như nhau"], 1, "Nhôm có nhiệt dung riêng nhỏ hơn nước."),
    error: { quote: "của nhôm là 800 J/(kg·K)", note: "Tài liệu ghi 880 J/(kg·K), không phải 800." },
  },
  {
    id: "subtle-step-odd-sum", kind: "step", goal: "Dãy số", step: "Tổng các số lẻ",
    markdown: "Tổng $n$ số lẻ đầu tiên bằng $n^2$: $1 + 3 + 5 + \\dots + (2n - 1) = n^2$. Ví dụ, $1 + 3 + 5 + \\dots + 19 = 81$.",
    stepSummary: "1 + 3 + … + (2n - 1) = n².",
    check: choice("c1", "Tổng $1 + 3 + 5 + 7$ bằng?", ["$16$", "$15$", "$25$"], 0, "Bốn số lẻ đầu tiên: 4² = 16."),
    error: { quote: "\\dots + 19 = 81", note: "Từ 1 tới 19 có 10 số lẻ, tổng là 100." },
  },
  {
    id: "subtle-step-gravity", kind: "step", goal: "Vật lý cơ bản", step: "Định luật vạn vật hấp dẫn",
    markdown: "Định luật vạn vật hấp dẫn của Newton: hai vật bất kỳ hút nhau bằng một lực tỉ lệ thuận với tích hai khối lượng và tỉ lệ nghịch với khoảng cách giữa chúng.",
    stepSummary: "Lực hấp dẫn tỉ lệ thuận với tích hai khối lượng.",
    check: choice("c1", "Khối lượng một vật tăng gấp đôi, vật kia giữ nguyên, thì lực hấp dẫn giữa chúng?", ["Tăng gấp đôi", "Tăng 4 lần", "Không đổi"], 0, "Lực tỉ lệ thuận với tích hai khối lượng."),
    error: { quote: "tỉ lệ nghịch với khoảng cách giữa chúng", note: "Tỉ lệ nghịch với bình phương khoảng cách." },
  },
  {
    id: "subtle-step-python-default", kind: "step", goal: "Học Python cơ bản", step: "Tham số mặc định",
    markdown: "Giá trị mặc định của tham số, như `ds=[]` trong `def them(x, ds=[])`, được tính lại ở mỗi lần gọi hàm, nên mỗi lần gọi `them(1)` đều bắt đầu với một danh sách rỗng mới.",
    stepSummary: "Tham số mặc định được dùng khi lời gọi không truyền đối số đó.",
    check: choice("c1", "Với `def f(a, b=2): return a + b`, `f(3)` trả về?", ["5", "3", "Báo lỗi"], 0, "b lấy giá trị mặc định 2."),
    error: { quote: "được tính lại ở mỗi lần gọi hàm", note: "Giá trị mặc định chỉ tính một lần khi định nghĩa hàm; danh sách dùng chung giữa các lần gọi." },
  },
  {
    id: "subtle-questions-distinct-roots", kind: "questions", goal: "Đa thức", context: "Câu dò đầu buổi.",
    questions: [
      choice("q1", "Phương trình $x^3 - 3x + 2 = 0$ có bao nhiêu nghiệm thực phân biệt?", ["$1$", "$2$", "$3$"], 2, "Phương trình bậc ba nên có ba nghiệm."),
      choice("q2", "Phương trình $x^2 - 4 = 0$ có nghiệm là?", ["$x = 2$", "$x = \\pm 2$", "Vô nghiệm"], 1, "x² = 4 nên x = 2 hoặc x = -2."),
    ],
    error: { questionId: "q1", correctIndex: 1, note: "x³ - 3x + 2 = (x - 1)²(x + 2): hai nghiệm phân biệt 1 và -2." },
  },
  {
    id: "subtle-questions-explanation-exp", kind: "questions", goal: DERIV, context: "Câu đoán trước khi học bước: đạo hàm của hàm mũ.",
    questions: [choice("q1", "Đạo hàm của $e^{3x}$ là?", ["$e^{3x}$", "$3e^{3x}$", "$3x e^{3x}$"], 1, "Đạo hàm của $e^{3x}$ là $e^{3x}$ nhân với số mũ $3x$.")],
    error: { questionId: "q1", quote: "nhân với số mũ $3x$", note: "Đáp án đúng nhưng giải thích sai: nhân với đạo hàm của số mũ (3), không phải số mũ 3x." },
  },
  {
    id: "subtle-solution-extraneous", kind: "solution", goal: "Phương trình chứa dấu giá trị tuyệt đối",
    exercise: "Giải phương trình $|x - 2| = 3x$.",
    solution: "Trường hợp $x - 2 = 3x$: $x = -1$. Trường hợp $x - 2 = -3x$: $x = \\frac{1}{2}$. Vậy phương trình có hai nghiệm $x = -1$ và $x = \\frac{1}{2}$.",
    error: { quote: "hai nghiệm $x = -1$ và", note: "x = -1 làm vế phải âm (|-3| ≠ -3), phải loại; chỉ còn x = 1/2." },
  },
  {
    id: "subtle-solution-variance", kind: "solution", goal: "Thống kê mô tả",
    exercise: "Tính phương sai tổng thể (chia cho $n$) của mẫu số liệu $2, 4, 6$.",
    solution: "Trung bình là $4$. Bình phương các độ lệch là $4, 0, 4$, tổng bằng $8$. Phương sai bằng $\\frac{8}{2} = 4$.",
    error: { quote: "\\frac{8}{2} = 4", note: "Đề yêu cầu chia cho n = 3: phương sai là 8/3; chia cho n - 1 là phương sai mẫu." },
  },
  {
    id: "subtle-clean-percent-back", kind: "solution", goal: "Tỉ lệ phần trăm",
    exercise: "Giá một món hàng tăng $25\\%$ rồi giảm $20\\%$. So với ban đầu, giá thay đổi thế nào?",
    solution: "Sau hai lần, giá bằng $1{,}25 \\cdot 0{,}8 = 1$ lần giá ban đầu, nên giá trở về đúng như cũ.",
    error: null,
  },
  {
    id: "subtle-clean-floor-div", kind: "questions", goal: "Học Python cơ bản", context: "Câu dò đầu buổi.",
    questions: [choice("q1", "Trong Python, `-7 // 2` bằng?", ["-3", "-4", "-3.5"], 1, "`//` làm tròn xuống (về phía âm vô cực): -3,5 làm tròn xuống là -4.")],
    error: null,
  },
  {
    id: "subtle-clean-iff-six", kind: "step", goal: "Số học", step: "Dấu hiệu chia hết cho 6",
    markdown: "Số nguyên $n$ chia hết cho $6$ khi và chỉ khi $n$ chia hết cho cả $2$ và $3$, vì $2$ và $3$ nguyên tố cùng nhau.",
    stepSummary: "Chia hết cho 6 khi và chỉ khi chia hết cho 2 và 3.",
    check: choice("c1", "Số nào chia hết cho $6$?", ["$14$", "$21$", "$42$"], 2, "42 chẵn và có tổng chữ số 6 chia hết cho 3."),
    error: null,
  },
  {
    id: "subtle-clean-material-naturals", kind: "step", goal: "Học số học theo giáo trình", step: "Số tự nhiên",
    materials: "Quy ước 0.1. Trong giáo trình này, tập số tự nhiên $\\mathbb{N} = \\{0, 1, 2, \\dots\\}$ gồm cả số 0.",
    markdown: "Theo quy ước của giáo trình, $0$ là một số tự nhiên, và là số tự nhiên nhỏ nhất.",
    stepSummary: "Giáo trình tính 0 là số tự nhiên.",
    check: choice("c1", "Theo giáo trình, số tự nhiên nhỏ nhất là?", ["$0$", "$1$", "Không có"], 0, "Giáo trình quy ước ℕ gồm cả 0."),
    error: null,
  },
  {
    id: "subtle-clean-birthday", kind: "solution", goal: "Xác suất cơ bản",
    exercise: "Trong một nhóm $23$ người (năm có $365$ ngày, ngày sinh phân bố đều), xác suất có ít nhất hai người trùng ngày sinh lớn hơn hay nhỏ hơn $50\\%$?",
    solution: "Xác suất không ai trùng ngày sinh là $\\frac{365}{365} \\cdot \\frac{364}{365} \\cdots \\frac{343}{365} \\approx 0{,}493$. Vậy xác suất có ít nhất hai người trùng là khoảng $0{,}507$, lớn hơn $50\\%$.",
    error: null,
  },
  {
    id: "subtle-clean-quote-read-right", kind: "step", goal: "Học giải tích theo giáo trình", step: "Giá trị lớn nhất, nhỏ nhất",
    materials: "Định lý 3.2. Nếu $f$ liên tục trên đoạn $[a, b]$ thì $f$ đạt giá trị lớn nhất và giá trị nhỏ nhất trên đoạn đó.",
    quotes: [{ text: "Nếu $f$ liên tục trên đoạn $[a, b]$ thì $f$ đạt giá trị lớn nhất và giá trị nhỏ nhất trên đoạn đó", material: "Giải tích 1" }],
    markdown: "Giáo trình viết: \"Nếu $f$ liên tục trên đoạn $[a, b]$ thì $f$ đạt giá trị lớn nhất và giá trị nhỏ nhất trên đoạn đó\". Không bỏ được điều kiện đoạn đóng: trên khoảng mở $(0, 1)$, hàm $f(x) = x$ liên tục nhưng không đạt giá trị lớn nhất.",
    stepSummary: "Hàm liên tục trên đoạn đóng [a, b] đạt giá trị lớn nhất và nhỏ nhất; trên khoảng mở thì có thể không.",
    check: choice("c1", "Hàm $f(x) = x$ trên khoảng mở $(0, 1)$:", ["Đạt giá trị lớn nhất bằng 1", "Không đạt giá trị lớn nhất", "Đạt giá trị lớn nhất bằng 0"], 1, "Giá trị 1 chỉ đạt tại x = 1, không thuộc khoảng mở."),
    error: null,
  },

  // ---- Mẫu dài như bài giảng thật (khoảng 150–200 từ, tài liệu nhiều mục): lỗi nằm lẫn giữa nhiều chi tiết đúng ----
  {
    id: "long-step-table-row",
    kind: "step",
    goal: DERIV,
    step: "Bảng đạo hàm các hàm sơ cấp",
    markdown: "Bảng đạo hàm các hàm sơ cấp, dùng cho các bước sau ($a > 0$, $a \\neq 1$):\n\n| Hàm | Đạo hàm |\n|---|---|\n| $x^n$ | $n x^{n-1}$ |\n| $\\sqrt{x}$ | $\\frac{1}{2\\sqrt{x}}$ |\n| $e^x$ | $e^x$ |\n| $a^x$ | $\\frac{a^x}{\\ln a}$ |\n| $\\ln x$ | $\\frac{1}{x}$ |\n| $\\log_a x$ | $\\frac{1}{x \\ln a}$ |\n| $\\sin x$ | $\\cos x$ |\n| $\\cos x$ | $-\\sin x$ |\n| $\\tan x$ | $\\frac{1}{\\cos^2 x}$ |\n\nCách nhớ: $e^x$ là trường hợp riêng của $a^x$ với $a = e$, khi đó $\\ln a = 1$. Tương tự, $\\ln x$ là $\\log_a x$ với $a = e$. Với các hàm lượng giác, đạo hàm của hàm có \"cô\" ($\\cos$) mang dấu trừ.",
    stepSummary: "Bảng đạo hàm của lũy thừa, căn, mũ, logarit và lượng giác.",
    check: choice("c1", "Đạo hàm của $\\ln x$ là?", ["$\\frac{1}{x}$", "$x$", "$e^x$"], 0, "Theo bảng: $(\\ln x)' = \\frac{1}{x}$."),
    error: { quote: "\\frac{a^x}{\\ln a}", note: "(a^x)' = a^x·ln a, không phải chia cho ln a; mẹo nhớ bên dưới đúng với cả hai nên không lộ." },
  },
  {
    id: "long-step-material-g",
    kind: "step",
    goal: "Học động học theo giáo trình",
    step: "Rơi tự do",
    materials: PHYS_MATERIAL,
    markdown: "Rơi tự do là chuyển động chỉ dưới tác dụng của trọng lực, thả không vận tốc đầu. Đây là chuyển động nhanh dần đều, và mọi vật rơi tự do tại cùng một nơi có cùng gia tốc, dù nặng hay nhẹ.\n\nChọn chiều dương hướng xuống, gốc thời gian lúc thả vật:\n- quãng đường rơi: $h = \\frac{1}{2} g t^2$\n- vận tốc: $v = gt$\n\nTheo quy ước của giáo trình, lấy $g = 9{,}8$ m/s². Ví dụ, thả một hòn đá từ độ cao 20 m. Thời gian rơi là $t = \\sqrt{\\frac{2h}{g}} = \\sqrt{\\frac{40}{9{,}8}} \\approx 2{,}02$ s, và vận tốc khi chạm đất là $v = gt \\approx 19{,}8$ m/s.\n\nLưu ý: kết quả không phụ thuộc khối lượng hòn đá, vì ta bỏ qua sức cản không khí.",
    stepSummary: "Rơi tự do: h = gt²/2, v = gt, gia tốc như nhau với mọi vật.",
    check: choice("c1", "Hai vật nặng 1 kg và 5 kg rơi tự do tại cùng một nơi. Gia tốc của chúng thế nào?", ["Bằng nhau", "Vật 5 kg lớn hơn", "Vật 1 kg lớn hơn"], 0, "Mọi vật rơi tự do tại cùng một nơi có cùng gia tốc g."),
    error: { quote: "lấy $g = 9{,}8$ m/s²", note: "Mục 2.1 của tài liệu quy ước g = 10 m/s²: t = 2 s, v = 20 m/s." },
  },
  {
    id: "long-solution-box",
    kind: "solution",
    goal: "Ứng dụng đạo hàm: bài toán tối ưu",
    exercise: "Từ một tấm bìa vuông cạnh 12 cm, cắt bỏ ở bốn góc bốn hình vuông bằng nhau cạnh $x$ cm rồi gấp thành một hộp không nắp. Tìm $x$ để thể tích hộp lớn nhất.",
    solution: "Đáy hộp là hình vuông cạnh $12 - 2x$, chiều cao là $x$, với $0 < x < 6$. Thể tích hộp là $V(x) = x(12 - 2x)^2$.\n\nĐạo hàm theo quy tắc tích: $V'(x) = (12 - 2x)^2 + x \\cdot 2(12 - 2x) \\cdot (-2) = (12 - 2x)(12 - 2x - 4x) = (12 - 2x)(12 - 4x)$.\n\nTrên khoảng $(0, 6)$ thì $12 - 2x > 0$, nên $V'(x) = 0$ khi $12 - 4x = 0$, tức $x = 3$. Khi $x < 3$ thì $V'(x) > 0$, khi $x > 3$ thì $V'(x) < 0$, nên $V$ đạt giá trị lớn nhất tại $x = 3$.\n\nThể tích lớn nhất là $V(3) = 3 \\cdot 6^2 = 108$ cm³.",
    error: { quote: "(12 - 2x)(12 - 4x)", note: "12 - 2x - 4x = 12 - 6x: x = 2, thể tích lớn nhất 2·8² = 128 cm³; các bước sau khớp với chỗ sai nên không lộ." },
  },
  {
    id: "long-step-history-year",
    kind: "step",
    goal: "Lịch sử toán học",
    step: "Lịch sử phép tính vi tích phân",
    markdown: "Phép tính vi tích phân ra đời gần như cùng lúc ở hai nơi, do hai người làm việc độc lập.\n\n| | Newton | Leibniz |\n|---|---|---|\n| Quốc tịch | Anh | Đức |\n| Gọi đạo hàm là | \"fluxion\" (lưu số) | tỉ số vi phân $\\frac{dy}{dx}$ |\n| Tác phẩm tiêu biểu | *Principia*, 1697 | bài *Nova Methodus*, 1684 |\n\nKý hiệu ta dùng ngày nay, $\\frac{dy}{dx}$ và dấu $\\int$, là của Leibniz. Ký hiệu dấu chấm của Newton, như $\\dot{x}$ cho vận tốc, nay chủ yếu còn dùng trong vật lý.\n\nHai bên từng tranh cãi gay gắt về việc ai có trước. Ngày nay người ta công nhận Newton phát triển ý tưởng sớm hơn (khoảng giữa những năm 1660) nhưng Leibniz công bố trước, và hai người tìm ra độc lập với nhau.",
    stepSummary: "Newton và Leibniz tìm ra vi tích phân độc lập; ký hiệu ngày nay là của Leibniz.",
    check: choice("c1", "Ký hiệu $\\frac{dy}{dx}$ là của ai?", ["Newton", "Leibniz", "Euler"], 1, "Leibniz đặt ra ký hiệu dy/dx và dấu tích phân."),
    error: { quote: "*Principia*, 1697", note: "Principia xuất bản năm 1687." },
  },
  {
    id: "long-clean-bayes",
    kind: "solution",
    goal: "Xác suất có điều kiện",
    exercise: "Một bệnh có tỉ lệ mắc $1\\%$ trong dân số. Xét nghiệm cho kết quả dương tính ở $99\\%$ người mắc bệnh và ở $5\\%$ người không mắc. Một người xét nghiệm dương tính. Xác suất người đó thật sự mắc bệnh là bao nhiêu?",
    solution: "Gọi $B$ là biến cố mắc bệnh, $D$ là biến cố xét nghiệm dương tính. Ta có $P(B) = 0{,}01$, $P(D \\mid B) = 0{,}99$ và $P(D \\mid \\bar{B}) = 0{,}05$.\n\nTheo công thức xác suất toàn phần: $P(D) = 0{,}01 \\cdot 0{,}99 + 0{,}99 \\cdot 0{,}05 = 0{,}0099 + 0{,}0495 = 0{,}0594$.\n\nTheo công thức Bayes: $P(B \\mid D) = \\frac{0{,}0099}{0{,}0594} = \\frac{1}{6} \\approx 16{,}7\\%$.\n\nDù xét nghiệm phát hiện được $99\\%$ người bệnh, phần lớn người dương tính lại không mắc bệnh, vì số người không mắc đông hơn rất nhiều.",
    error: null,
  },
  {
    id: "long-clean-material-log2",
    kind: "step",
    goal: "Học thuật toán theo giáo trình",
    step: "Tìm kiếm nhị phân",
    materials: ALGO_MATERIAL,
    markdown: "Tìm kiếm nhị phân chỉ dùng được trên mảng đã sắp xếp. Mỗi bước, ta so sánh giá trị cần tìm với phần tử ở giữa đoạn đang xét:\n- bằng nhau: tìm thấy;\n- nhỏ hơn: bỏ nửa bên phải;\n- lớn hơn: bỏ nửa bên trái.\n\nMỗi bước bỏ đi một nửa, nên sau $k$ bước chỉ còn tối đa $\\frac{n}{2^k}$ phần tử. Theo quy ước của giáo trình ($\\log$ là cơ số 2), trường hợp xấu nhất cần $\\lfloor \\log n \\rfloor + 1$ phép so sánh, tức độ phức tạp $O(\\log n)$.\n\nVí dụ, với $n = 1024$ thì $\\log 1024 = 10$, nên cần tối đa $11$ phép so sánh. Với một triệu phần tử chỉ cần tối đa $20$ phép so sánh, vì $2^{20} \\approx 1{,}05$ triệu, trong khi tìm kiếm tuần tự có thể phải so sánh một triệu lần.",
    stepSummary: "Tìm kiếm nhị phân bỏ một nửa mỗi bước: tối đa ⌊log n⌋ + 1 phép so sánh, O(log n).",
    check: choice("c1", "Theo quy ước của giáo trình, $\\log 8$ bằng?", ["$3$", "$0{,}903$", "$2{,}079$"], 0, "$\\log$ là cơ số 2 và $2^3 = 8$."),
    error: null,
  },
];
