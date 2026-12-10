// Gọi Claude thật một lượt nhỏ (haiku) để kiểm tra đăng nhập và cách ly. Chạy: npm run smoke
import { ProbeTurn } from "../shared/schemas";
import { ClaudeEngine } from "../server/engines/claude";
import { runStructured } from "../server/engines/structured";

const started = Date.now();
try {
  const r = await runStructured(new ClaudeEngine(), {
    role: "prober", expect: "ask_or_done", model: "haiku", effort: null, signal: new AbortController().signal,
    meta: { sessionId: "smoke", goalType: "deep", currentNodeId: null, nextNodeId: null },
    system: "Bạn là gia sư nói tiếng Việt. Chỉ trả JSON đúng schema.",
    prompt: "Người học muốn hiểu phân số. Hỏi đúng 1 câu trắc nghiệm 3 lựa chọn (kind 'choice', có correctIndex và explanation, method null).",
  }, ProbeTurn, (o) => (o.action.kind === "ask" && o.action.questions.length === 1 ? [] : ["cần đúng 1 câu hỏi"]));
  console.log(`Claude OK ${((Date.now() - started) / 1000).toFixed(1)}s (lần gọi: ${r.attempts}, token ra: ${r.usage.output})`);
} catch (e) {
  console.log(`Claude LỖI: ${(e as Error).message}`);
  process.exitCode = 1;
}
