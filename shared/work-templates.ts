import { t } from "./i18n.ts";
import type { WorkDetail } from "./work.ts";

export interface TemplateText {
  name: string;
  instruction: string;
  criteria: string;
}

/** 一份已验收的报告可关联一套要求。每次保存都换修订号，删除重建也不复用。 */
export interface WorkTemplate extends TemplateText {
  key: string;
  assistantId: string;
  revision: string;
  updatedAt: string;
}

export type TemplateCommand =
  | { action: "save"; key: string; revision?: string; text: TemplateText }
  | { action: "delete"; key: string; revision: string };

const variable = /\{\{([\p{L}\p{N}_ -]{1,32})\}\}/gu;

export function templateFields(text: TemplateText): string[] {
  return [...new Set(Array.from((text.instruction + "\n" + text.criteria).matchAll(variable), m => m[1].trim()).filter(Boolean))];
}

export function templateText(value: unknown): TemplateText | undefined {
  if (!value || typeof value !== "object") return;
  const { name, instruction, criteria } = value as TemplateText;
  if (typeof name !== "string" || !name.trim() || name.length > 100 ||
    typeof instruction !== "string" || !instruction.trim() || instruction.length > 12000 ||
    typeof criteria !== "string" || criteria.length > 4000) return;
  const text = { name: name.trim(), instruction: instruction.trim(), criteria: criteria.trim() };
  if (templateFields(text).length <= 12) return text;
}

/** 只预填要求。剔除已知附件的原路径，使用时重新提供。 */
export function initialTemplate(detail: WorkDetail): TemplateText {
  let instruction = detail.request;
  const paths = [...new Set([...(detail.inputs ?? []), ...(detail.files ?? [])])].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const path of paths) instruction = instruction.replaceAll(path, t("{{本次资料}}"));
  return { name: detail.item.title.slice(0, 100), instruction, criteria: "" };
}

/** 参数只做单次文本替换。预览和最终填入的草稿共用这段文本。 */
export function templateDraft(text: TemplateText, values: ReadonlyMap<string, string>, extra: string) {
  const fill = (s: string) => s.replace(variable, (token, name: string) => values.get(name.trim())?.trim() || token);
  return [
    fill(text.instruction),
    text.criteria && t("验收标准") + "\n" + fill(text.criteria),
    extra.trim() && t("本次补充") + "\n" + extra.trim(),
    t("请先把成果交给我检查。涉及对外发送、发布或付费时，请另行向我确认。"),
  ].filter(Boolean).join("\n\n");
}
