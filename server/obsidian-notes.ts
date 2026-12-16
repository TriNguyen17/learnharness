// Đọc note mệnh đề người học sửa trong vault và áp vào đồ thị.
import { inferenceKey, inferencesOf, wouldCycle, type Edge, type GraphData, type Inference } from "../shared/graph";
import { NOTES, claimFileName, notesHeading, notesStart, splitFrontmatter } from "./obsidian";

export const MAX_CLAIM_TEXT = 500;

export const ID = /^[A-Za-z0-9_-]+$/;

export function idIn(fm: string | null): string | null {
  const id = fm?.match(/^lh_id:\s*"?([^"\n]+?)"?\s*$/m)?.[1];
  return id && ID.test(id) ? id : null;
}

/** lh_id trong frontmatter của note do app tạo; null nếu thiếu hoặc không phải id hợp lệ. */
export const frontmatterId = (raw: string): string | null => idIn(splitFrontmatter(raw).fm);

/** premiseLines: đích link của từng dòng trong mục Tiền đề; một dòng nhiều link nối bằng ∧ là một bước nhiều tiền đề. */
/** premiseSteps: mỗi dòng có link trong mục "Tiền đề" là một bước (một link: một tiền đề; "[[A]] ∧ [[B]]": nhiều tiền đề). */
export type ParsedClaimNote = { id: string | null; text: string; premises: string[]; premiseLines?: string[][]; premiseSteps?: string[][]; conclusions: string[]; note: string | null };

/** Đích của mọi [[wikilink]] trong một đoạn (bỏ #heading và |bí danh). */
export function linkTargets(lines: string[]): string[] {
  const out: string[] = [];
  for (const l of lines) for (const m of l.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)) out.push(m[1].trim());
  return out;
}

/** Đọc ngược một note mệnh đề do renderClaimNote tạo (có thể đã bị người học sửa). */
export function parseClaimNote(raw: string): ParsedClaimNote {
  const { fm, body } = splitFrontmatter(raw);
  const ni = notesStart(body);
  const main = ni >= 0 ? body.slice(0, ni) : body;
  const text: string[] = [];
  const sections = new Map<string, string[]>();
  let section: string | null = null;
  for (const line of main.split("\n")) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) {
      section = h[1];
      if (!sections.has(section)) sections.set(section, []);
      continue;
    }
    if (section !== null) sections.get(section)!.push(line);
    else if (/^Câu kiểm tra:/.test(line.trim())) section = "";
    else text.push(line);
  }
  return {
    id: idIn(fm),
    text: text.join(" ").replace(/\s+/g, " ").trim(),
    premises: linkTargets(sections.get("Tiền đề") ?? []),
    premiseLines: (sections.get("Tiền đề") ?? []).filter((l) => l.includes("∧")).map((l) => linkTargets([l])).filter((xs) => xs.length > 1),
    premiseSteps: (sections.get("Tiền đề") ?? []).map((l) => linkTargets([l])).filter((xs) => xs.length > 0),
    conclusions: linkTargets(sections.get("Dẫn tới") ?? []),
    note: userNotesOf(body),
  };
}

/**
 * Phần người học tự viết (sau "## Ghi chú của tôi") của một note bất kỳ do app tạo. null: không thấy tiêu đề, khác với ""
 * (người học xóa hết ghi chú): mất tiêu đề không được hiểu là xóa ghi chú.
 */
export function userNotesOf(raw: string): string | null {
  const t = raw.replace(/\r\n/g, "\n");
  const h = notesHeading(t);
  return h ? t.slice(h.end).trim() : null;
}

/** Báo lỗi đồng bộ khi một note mất tiêu đề ghi chú (ghi chú cũ được giữ, note không bị ghi đè). */
export const notesHeadingGone = (file: string, many = false): string => many
  ? `Note "${file}": có nhiều dòng giống tiêu đề "${NOTES}" nên không biết dòng nào mở phần ghi chú của bạn; giữ ghi chú cũ và không ghi đè note. Sửa dòng mở phần ghi chú thành đúng "${NOTES}".`
  : `Note "${file}": không thấy tiêu đề "${NOTES}"; giữ ghi chú cũ và không ghi đè note. Thêm lại dòng đó phía trên phần ghi chú của bạn.`;

/** Tìm id mệnh đề từ đích wikilink: ưu tiên hậu tố "(6 ký tự id)", rồi tới tên file đầy đủ. */
export function claimResolver(g: GraphData, files: Record<string, string> = {}): (target: string) => string | null {
  const byPrefix = new Map<string, string[]>();
  const byName = new Map<string, string>();
  for (const c of g.claims) {
    const p = c.id.slice(0, 6);
    byPrefix.set(p, [...(byPrefix.get(p) ?? []), c.id]);
    byName.set(claimFileName(c).replace(/\.md$/i, ""), c.id);
  }
  // Tên file thật (giữ cố định, hoặc người học đã đổi tên trong Obsidian) thắng tên tính từ câu.
  for (const [id, file] of Object.entries(files)) byName.set(file.replace(/\.md$/i, ""), id);
  return (target) => {
    const base = target.split("/").pop()!.replace(/\.md$/i, "").trim();
    const m = base.match(/\(([A-Za-z0-9_-]{6})\)$/);
    const ids = m ? byPrefix.get(m[1]) : undefined;
    if (ids?.length === 1) return ids[0];
    return byName.get(base) ?? null;
  };
}

/**
 * Cấu trúc một note đang hiện (dòng tiền đề và link "Dẫn tới" nhận ra được), phân giải như applyClaimNote: dòng có link lạ
 * hay link tới chính mệnh đề bị bỏ qua. Dùng làm mốc cho note lần đầu thấy, để lần sửa sau so với đúng những gì note hiện.
 */
export function noteStructure(p: ParsedClaimNote, resolve: (target: string) => string | null): { pre: string[]; post: string[]; steps: string[] } {
  const id = p.id!;
  const lines = (p.premiseSteps ?? p.premises.map((x) => [x])).map((targets) => targets.map(resolve))
    .filter((ids): ids is string[] => ids.every((x) => !!x) && !ids.includes(id))
    .map((ids) => [...new Set(ids)]);
  return {
    pre: [...new Set(lines.flat())],
    post: [...new Set(p.conclusions.map(resolve).filter((x): x is string => !!x && x !== id))],
    steps: [...new Set(lines.map((ids) => inferenceKey(ids, id)))],
  };
}

/**
 * Áp các chỗ người học sửa trong note của mệnh đề `p.id` vào đồ thị (hàm thuần).
 * Câu mệnh đề theo note. Với cạnh vào (Tiền đề) và cạnh ra (Dẫn tới), chỉ áp phần người học đổi so với lần app ghi note
 * (`last`): link bị bỏ thì xóa cạnh, link mới thì thêm cạnh. Cạnh app thêm sau lần ghi đó được giữ nguyên.
 * Cạnh tạo vòng hoặc link lạ bị bỏ qua.
 * touched: các mệnh đề cần ghi lại note (chính nó và đầu kia của cạnh đổi).
 */
export function applyClaimNote(
  g: GraphData, p: ParsedClaimNote, now: string, last: { pre: string[]; post: string[]; steps?: string[] } = { pre: [], post: [] },
  files: Record<string, string> = {},
): { graph: GraphData; touched: string[]; errors: string[]; shown?: { pre: string[]; post: string[]; steps: string[] } } {
  const id = p.id;
  const c = id ? g.claims.find((x) => x.id === id) : undefined;
  if (!id || !c) return { graph: g, touched: [], errors: [] };
  const errors: string[] = [];
  const touched = new Set<string>();
  const next = { ...c, userNote: p.note === null ? c.userNote : p.note || null };
  // Note mất tiêu đề ghi chú: giữ ghi chú cũ; lỗi được lượt quét báo (mỗi lượt, theo dấu trong trạng thái đồng bộ).
  if (!p.text) errors.push(`Note "${claimFileName(c)}": câu mệnh đề bị xóa trống, giữ câu cũ.`);
  else if (p.text.length > MAX_CLAIM_TEXT) errors.push(`Note "${claimFileName(c)}": câu mệnh đề dài quá ${MAX_CLAIM_TEXT} ký tự, giữ câu cũ.`);
  else if (p.text !== c.text) {
    next.text = p.text;
    next.updatedAt = now;
    touched.add(id);
  }

  const resolve = claimResolver(g, files);
  const want = (targets: string[]) => [...new Set(targets.map(resolve).filter((x): x is string => !!x && x !== id))];
  const name = (x: string) => g.claims.find((k) => k.id === x)?.text ?? x;
  let edges: Edge[] = [...g.edges];
  const stepsTo = (to: string) => inferencesOf(edges.filter((e) => e.to === to));
  const keyOf = (premises: string[]) => inferenceKey(premises, id);
  /** Bỏ trọn một bước: mọi cạnh của nó (cùng inf và cùng kết luận; bước một tiền đề là một cạnh không có inf). */
  const drop = (x: Inference) => {
    edges = edges.filter((e) => !(e.to === x.conclusion && (e.inf ? e.inf === x.id : x.premises.length === 1 && e.from === x.premises[0] && `${e.from}>${e.to}` === x.id)));
    for (const f of x.premises) touched.add(f);
    touched.add(x.conclusion);
  };

  // Mục "Dẫn tới" trước: bỏ link tới t thì bỏ trọn mọi bước tới t có mệnh đề này làm tiền đề. Làm trước khi kiểm vòng của
  // các dòng tiền đề, để chuyển một link từ "Dẫn tới" sang "Tiền đề" (đảo chiều suy luận) không bị coi là tạo vòng.
  const post = want(p.conclusions);
  for (const t of last.post) {
    if (post.includes(t)) continue;
    for (const x of stepsTo(t)) if (x.premises.includes(id)) drop(x);
  }

  // Mục "Tiền đề": mỗi dòng là một bước. So tập bước trong note với tập bước app ghi lần trước (theo inferenceKey):
  // bước người học bỏ thì gỡ trọn, bước mới thì thêm đúng như dòng viết. Bước app thêm sau lần ghi trước thì giữ.
  const lines = (p.premiseSteps ?? p.premises.map((x) => [x])).map((targets) => {
    const ids = targets.map(resolve);
    return { ids: [...new Set(ids.filter((x): x is string => !!x && x !== id))], unresolved: ids.some((x) => !x), self: ids.includes(id), bad: false };
  });
  const lastKeys = new Set(last.steps ?? stepsTo(id).filter((x) => x.premises.every((f) => last.pre.includes(f))).map((x) => keyOf(x.premises)));
  // Kiểm từng dòng mới trước khi gỡ bất kỳ bước nào: dòng không áp được (có link tới chính mệnh đề này, hay sẽ tạo vòng)
  // bị bỏ, và bước nó định thay vẫn được giữ.
  const current = new Set(stepsTo(id).map((x) => keyOf(x.premises)));
  lines.forEach((l, i) => {
    if (l.unresolved) return;
    if (l.self) {
      l.bad = true;
      errors.push(`Bỏ qua dòng tiền đề thứ ${i + 1}: có link tới chính mệnh đề "${name(id)}".`);
    } else if (l.ids.length && !lastKeys.has(keyOf(l.ids)) && !current.has(keyOf(l.ids)) && l.ids.some((f) => wouldCycle(edges, f, id))) {
      // Một tiền đề tạo vòng thì bỏ cả dòng: thêm một phần của bước thì các tiền đề còn lại không đủ ra kết luận.
      l.bad = true;
      errors.push(l.ids.length > 1 ? `Bỏ qua dòng tiền đề thứ ${i + 1} có ∧: sẽ tạo vòng tiền đề.` : `Bỏ qua liên kết "${name(l.ids[0])}" → "${name(id)}": sẽ tạo vòng tiền đề.`);
    }
  });
  const noteKeys = new Set(lines.filter((l) => !l.unresolved && !l.bad && l.ids.length).map((l) => keyOf(l.ids)));
  // Dòng có link không nhận ra: không suy ra được bước của dòng đó, nên không gỡ bước nào có thể là nó.
  const unsure = lines.filter((l) => l.unresolved).map((l) => l.ids);
  // Có dòng bị bỏ: không biết người học định thay bước nào bằng dòng đó, nên lượt này không gỡ bước tiền đề nào (note được
  // ghi lại theo đồ thị, người học thấy và sửa lại).
  const refused = lines.some((l) => l.bad);
  // State cũ không lưu danh sách bước: không biết chắc note đã ghi những bước nào, nên chỉ gỡ bước khi note không còn nhắc
  // tới tiền đề nào của nó (đồ thị có thể đã thêm bước sau lần ghi note đó).
  const mentioned = new Set(lines.flatMap((l) => l.ids));
  for (const x of stepsTo(id)) {
    const k = keyOf(x.premises);
    if (!lastKeys.has(k) || noteKeys.has(k)) continue;
    if (unsure.some((ids) => ids.every((f) => x.premises.includes(f)))) continue;
    if (refused) continue;
    if (!last.steps && x.premises.some((f) => mentioned.has(f))) continue;
    drop(x);
  }

  const have = new Set(stepsTo(id).map((x) => keyOf(x.premises)));
  lines.forEach((l, i) => {
    if (l.unresolved || l.bad || !l.ids.length) return;
    const k = keyOf(l.ids);
    if (lastKeys.has(k) || have.has(k)) return;
    const inf = l.ids.length > 1 ? `${id}:${now}:${i}` : undefined;
    for (const f of l.ids) {
      edges.push(inf ? { from: f, to: id, inf } : { from: f, to: id });
      touched.add(f);
    }
    touched.add(id);
    have.add(k);
  });
  for (const t of post) {
    if (last.post.includes(t) || stepsTo(t).some((x) => x.premises.includes(id))) continue;
    if (wouldCycle(edges, id, t)) {
      errors.push(`Bỏ qua liên kết "${name(id)}" → "${name(t)}": sẽ tạo vòng tiền đề.`);
      continue;
    }
    edges.push({ from: id, to: t });
    touched.add(id).add(t);
  }
  // Cấu trúc thật có trong note này (các dòng tiền đề và link "Dẫn tới" áp được): lưu cùng hash của note, để lần sửa sau so
  // với đúng những gì người học đang thấy, không với cả đồ thị (có thể có bước app thêm mà note chưa hiện).
  const shown = { pre: [...new Set(lines.filter((l) => !l.unresolved && !l.bad).flatMap((l) => l.ids))], post, steps: [...noteKeys] };
  return { graph: { ...g, claims: g.claims.map((x) => (x.id === id ? next : x)), edges }, touched: [...touched], errors, shown };
}
