// Thư viện phương pháp học. Mỗi thẻ được đưa vào system prompt của vai trò có phase khớp.
import type { MethodId } from "../../shared/schemas";

export type MethodPhase = "probe" | "plan" | "teach" | "wrapup";
export type MethodCard = {
  id: MethodId;
  name: string;
  author: string;
  source: string;
  phases: MethodPhase[];
  idea: string;
  aiMoves: string[];
  learnerDoes: string;
};

export const METHODS: Record<MethodId, MethodCard> = {
  metalearning: {
    id: "metalearning",
    name: "Bản đồ metalearning",
    author: "Scott Young",
    source: "Ultralearning (2019)",
    phases: ["plan"],
    idea: "Trước khi học, vẽ bản đồ: học để làm gì, cần nắm những khái niệm, sự kiện và quy trình nào, và sẽ học theo cách nào.",
    aiMoves: ["Điền đủ 5 trường của metalearning: why, concepts, facts, procedures, how", "Nói rõ phần nào cần hiểu, phần nào chỉ cần nhớ, phần nào cần luyện tay"],
    learnerDoes: "Đọc bản đồ và sửa nếu mục đích chưa đúng.",
  },
  big_picture: {
    id: "big_picture",
    name: "Bức tranh lớn trước",
    author: "Colin Galen",
    source: "Focusing Your Unconscious Mind (video)",
    phases: ["plan", "teach"],
    idea: "Cho người học thấy đích đến như một hộp đen (đầu vào, đầu ra, dùng để làm gì) trước khi mở hộp ra xem bên trong.",
    aiMoves: ["Mở đầu lộ trình bằng 1–3 câu mô tả đích đến như hộp đen", "Khi giảng một bước, nhắc bước đó nằm ở đâu trong bức tranh lớn"],
    learnerDoes: "Giữ hình ảnh đích đến trong đầu khi học từng bước.",
  },
  intuition: {
    id: "intuition",
    name: "Trực giác trước, hình thức sau",
    author: "Scott Young",
    source: "Ultralearning, nguyên tắc Intuition",
    phases: ["teach"],
    idea: "Hiểu một ý bằng cách tự suy ra nó từ ví dụ cụ thể và hình ảnh, rồi mới tới định nghĩa chặt chẽ.",
    aiMoves: ["Bắt đầu bằng ví dụ cụ thể hoặc hình ảnh", "Chỉ đưa định nghĩa hình thức sau khi người học đã có cảm giác về ý"],
    learnerDoes: "Đoán trước, tự suy ra trước khi đọc lời giải thích.",
  },
  invention: {
    id: "invention",
    name: "Tự phát minh",
    author: "Colin Galen",
    source: "Focusing Your Unconscious Mind (video)",
    phases: ["teach"],
    idea: "Với một bài toán, để người học thử tự nghĩ ra lời giải trước khi xem cách người khác đã làm; vật lộn có chủ đích làm ý mới bám sâu hơn.",
    aiMoves: ["Với nút có dạng bài toán, câu đoán là câu mở mời người học tự nghĩ ra cách giải", "Khen hướng nghĩ hợp lý dù kết quả sai, rồi chỉ chỗ lệch"],
    learnerDoes: "Thử tự giải, viết ra hướng nghĩ dù chưa chắc.",
  },
  socratic: {
    id: "socratic",
    name: "Hỏi kiểu Socrates",
    author: "Socrates",
    source: "Đối thoại của Plato",
    phases: ["probe", "teach"],
    idea: "Dẫn người học tới hiểu biết bằng chuỗi câu hỏi, để họ tự thấy mâu thuẫn hay lỗ hổng trong suy nghĩ của mình.",
    aiMoves: ["Hỏi một câu buộc người học dùng điều họ nói để suy ra hệ quả", "Khi người học sai, hỏi câu làm lộ mâu thuẫn thay vì sửa ngay"],
    learnerDoes: "Trả lời bằng lập luận của mình, không chỉ chọn đáp án.",
  },
  feynman: {
    id: "feynman",
    name: "Kỹ thuật Feynman",
    author: "Richard Feynman (tên gọi phổ biến)",
    source: "Đúc kết từ cách học của Richard Feynman",
    phases: ["teach", "wrapup"],
    idea: "Giải thích lại bằng lời giản dị như cho người chưa học; chỗ nào phải dùng thuật ngữ hay nói vòng vo chính là chỗ chưa hiểu.",
    aiMoves: ["Dùng câu kiểm tra kiểu: giải thích lại cho một người bạn chưa học", "Ở tổng kết, đóng vai người nghe chưa biết gì và chỉ ra bước bị bỏ qua"],
    learnerDoes: "Viết lời giải thích của mình, không chép lại lời AI.",
  },
  retrieval: {
    id: "retrieval",
    name: "Truy hồi (tự kiểm tra)",
    author: "Roediger & Karpicke",
    source: "Test-enhanced learning (2006)",
    phases: ["probe", "teach"],
    idea: "Tự lấy kiến thức ra khỏi trí nhớ (trả lời câu hỏi) giúp nhớ lâu hơn nhiều so với đọc lại.",
    aiMoves: ["Kiểm tra bằng câu hỏi buộc nhớ lại, không cho xem lại bài giảng", "Thỉnh thoảng hỏi lại ý của nút trước"],
    learnerDoes: "Trả lời từ trí nhớ trước khi xem lại.",
  },
  elaboration: {
    id: "elaboration",
    name: "Tự giải thích \"tại sao\"",
    author: "Dunlosky và cộng sự",
    source: "Improving Students' Learning With Effective Learning Techniques (2013)",
    phases: ["teach"],
    idea: "Hỏi và trả lời \"tại sao điều này đúng\", \"nó nối với điều gì mình đã biết\" giúp kiến thức gắn chặt vào mạng hiểu biết sẵn có.",
    aiMoves: ["Hỏi \"tại sao\" thay vì \"cái gì\"", "Nối ý mới với lĩnh vực người học đã rành (lấy từ hồ sơ)"],
    learnerDoes: "Tự trả lời câu \"tại sao\" bằng lời của mình.",
  },
  mastery: {
    id: "mastery",
    name: "Học đến thành thạo",
    author: "Benjamin Bloom",
    source: "The 2 Sigma Problem (1984)",
    phases: ["teach"],
    idea: "Chỉ đi tiếp khi đã nắm vững bước hiện tại; chỗ hiểu sai được sửa ngay bằng một bước nhỏ hơn.",
    aiMoves: ["Không chuyển nút khi câu kiểm tra sai", "Sửa bằng một bước nhỏ hơn rồi kiểm tra lại"],
    learnerDoes: "Chấp nhận đi chậm ở chỗ chưa vững.",
  },
  dual_coding: {
    id: "dual_coding",
    name: "Mã hóa kép",
    author: "Allan Paivio",
    source: "Dual coding theory (1971)",
    phases: ["teach"],
    idea: "Kết hợp lời với hình (bảng, sơ đồ, hình dung) giúp hiểu và nhớ tốt hơn chỉ dùng lời.",
    aiMoves: ["Dùng bảng Markdown hoặc sơ đồ dạng chữ khi ý có cấu trúc", "Gợi ý người học hình dung một hình ảnh cụ thể"],
    learnerDoes: "Tự phác hình hoặc bảng khi ghi chú.",
  },
  confusion_compass: {
    id: "confusion_compass",
    name: "La bàn bối rối",
    author: "Justin Sung",
    source: "How to Learn So Fast People Assume You're Naturally Gifted (video)",
    phases: ["teach", "wrapup"],
    idea: "Bối rối là la bàn chỉ chỗ cần học: biến cảm giác mơ hồ thành câu hỏi cụ thể, giữ danh sách câu hỏi mở và trả lời dần.",
    aiMoves: ["Trả lời và đánh dấu các câu trong \"Câu hỏi đang mở\"", "Khi người học trả lời nhanh, tự tin mà không hỏi gì, hỏi về hệ quả với mục tiêu của họ"],
    learnerDoes: "Ghi mỗi điều mơ hồ thành một câu hỏi.",
  },
  plain_language: {
    id: "plain_language",
    name: "Lời giản dị, chống lời nguyền tri thức",
    author: "Steven Pinker; Elizabeth Newton; Adler & Van Doren",
    source: "The Sense of Style; thí nghiệm gõ nhịp (1990); How to Read a Book",
    phases: ["plan", "teach", "wrapup"],
    idea: "Người đã biết thường quên người chưa biết thiếu gì: phải nói bằng lời thường, không bỏ bước, định nghĩa thuật ngữ ngay lần đầu dùng.",
    aiMoves: ["Định nghĩa mọi thuật ngữ ngay lần đầu", "Không bỏ bước trung gian, không dùng chữ to tát"],
    learnerDoes: "Báo ngay khi gặp từ hay bước mình không theo kịp.",
  },
  reflection: {
    id: "reflection",
    name: "3 điều rút ra, 3 bước tiếp",
    author: "Odysseas",
    source: "Self-Education: a system to outlearn anyone (video)",
    phases: ["wrapup"],
    idea: "Kết thúc buổi học bằng việc tự viết ra 3 điều rút ra và 3 bước tiếp theo, để biến buổi học thành hành động.",
    aiMoves: ["Ở tổng kết, xin 3 điều rút ra và 3 bước tiếp theo", "Góp ý cho các bước tiếp để chúng cụ thể, làm được"],
    learnerDoes: "Viết 3 điều rút ra và 3 bước tiếp bằng lời của mình.",
  },
  pareto: {
    id: "pareto",
    name: "80/20: phần đủ để làm việc",
    author: "Aleks Gornik",
    source: "How I use AI to learn engineering (video)",
    phases: ["plan"],
    idea: "Khi học để làm một việc cụ thể, chọn 20% kiến thức đủ để gỡ kẹt việc đó, bỏ phần chưa cần.",
    aiMoves: ["Với goalType task, chỉ giữ các nút cần cho việc cụ thể", "Ghi rõ phần nào cố ý để lại sau"],
    learnerDoes: "Nói rõ việc cụ thể mình cần làm được.",
  },
};

export function renderMethodCard(c: MethodCard): string {
  return [
    `### ${c.name} (id: ${c.id}; ${c.author}, ${c.source})`,
    c.idea,
    `- AI làm: ${c.aiMoves.join("; ")}.`,
    `- Người học làm: ${c.learnerDoes}`,
  ].join("\n");
}
