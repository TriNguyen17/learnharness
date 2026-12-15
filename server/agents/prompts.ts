import { effectivePrompt, onPromptsChanged } from "../prompt-files";
import type { Expect, MethodId, RoleName } from "../../shared/schemas";
import { METHODS, TEACHER_TURN_METHODS, renderMethodCard, type MethodPhase } from "../methods/catalog";

const ROLE_PHASES: Record<RoleName, MethodPhase[]> = {
  profiler: [],
  prober: ["probe"],
  planner: ["plan"],
  teacher: ["teach", "wrapup"],
  reader: [],
  extractor: ["extract"],
  coach: ["practice"],
  carder: [],
  reviewer: [],
  researcher: [],
  curriculum: ["plan"],
  illustrator: [],
  adapter: ["profile"],
};
/** Vai không dạy trực tiếp: không cần luật dạy chung trong shared.md. */
const NO_SHARED = new Set<RoleName>(["reader", "extractor", "carder", "reviewer", "researcher", "illustrator", "adapter"]);
/** Vai có trường learnerModel trong schema. */
const LEARNER_MODEL = new Set<RoleName>(["prober", "planner", "teacher"]);
/** Vai viết câu trắc nghiệm có đáp án đúng (correctIndex). */
const GRADED_CHOICE = new Set<RoleName>(["prober", "teacher"]);
/** Vai có trường method trong schema (ở câu hỏi và bài giảng). Vai khác vẫn nhận thẻ phương pháp, nhưng schema của chúng
 *  không có chỗ ghi id, nên không được dặn ghi: thêm khóa lạ thì lượt bị trả về và phải viết lại. */
const METHOD_FIELD = new Set<RoleName>(["prober", "profiler", "teacher"]);

const cache = new Map<string, string>();
// Người học sửa prompt trong Cài đặt: bỏ cache để lượt sau dùng bản mới.
onPromptsChanged(() => cache.clear());
async function doc(name: string): Promise<string> {
  let text = cache.get(name);
  if (text === undefined) {
    text = await effectivePrompt(name);
    cache.set(name, text);
  }
  return text;
}

/** Lời dặn riêng cho việc đọc chữ trên khung hình video (vẫn chạy bằng model của vai "reader"). */
export const framesPrompt = () => doc("frames");

/** shared.md + <role>.md + các thẻ phương pháp đang bật có phase khớp vai trò. */
export async function buildSystemPrompt(role: RoleName, enabled: MethodId[], expect?: Expect): Promise<string> {
  const phases = ROLE_PHASES[role];
  const forRole = enabled.map((id) => METHODS[id]).filter((c) => c && c.phases.some((p) => phases.includes(p)));
  // Lượt gia sư chỉ nhận thẻ hợp việc lượt đó làm; không thẻ nào trong số đó đang bật thì dùng mọi thẻ của vai như trước.
  const fit = role === "teacher" && expect ? TEACHER_TURN_METHODS[expect] : undefined;
  const forTurn = fit ? forRole.filter((c) => fit.includes(c.id)) : forRole;
  const cards = (forTurn.length ? forTurn : forRole).map(renderMethodCard);
  // Chỉ ghép phần khớp với schema của vai: vai không có learnerModel / câu trắc nghiệm có đáp án thì không được dặn viết chúng.
  const parts = NO_SHARED.has(role) ? [] : [await doc("shared")];
  if (LEARNER_MODEL.has(role)) parts.push(await doc("learner-model"));
  if (GRADED_CHOICE.has(role)) parts.push(await doc("choice-questions"));
  parts.push(await doc(role));
  if (cards.length) {
    const note = METHOD_FIELD.has(role) ? "Dùng các phương pháp này khi hợp; ghi id của phương pháp vào trường `method`." : "Dùng các phương pháp này khi hợp.";
    parts.push(`# Thẻ phương pháp đang bật\n\n${note}\n\n${cards.join("\n\n")}`);
  }
  return parts.join("\n\n");
}
