import type { LlmsEvaluation } from "../types.js";

const MARKDOWN_LINK_RE = /\[[^\]]+\]\(https?:\/\/[^)\s]+\)/g;

export function isValidLlmsContentType(contentType: string | null, bodyText?: string): boolean {
  const ctLower = (contentType ?? "").toLowerCase().split(";")[0]?.trim() ?? "";
  if (ctLower !== "text/plain" && ctLower !== "text/markdown" && ctLower !== "text/x-markdown") {
    return false;
  }
  if (bodyText !== undefined) {
    const trimmed = bodyText.trim();
    if (!trimmed) return false;
    if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
      return false;
    }
  }
  return true;
}

export function parseLlmsTxt(
  llmsTxt: string | null,
  contentType: string | null,
  hasLlmsFull: boolean
): LlmsEvaluation {
  if (llmsTxt === null) {
    return {
      exists: false,
      validContentType: false,
      hasH1: false,
      hasBlockquote: false,
      sectionCount: 0,
      linkCount: 0,
      hasLlmsFull,
    };
  }

  const trimmed = llmsTxt.trim();
  const validContentType = isValidLlmsContentType(contentType, trimmed);

  const lines = trimmed.split(/\r?\n/);
  const hasH1 = lines.some((l) => /^#\s+\S+/.test(l.trim()));
  const hasBlockquote = lines.some((l) => /^>\s+\S+/.test(l.trim()));
  const sectionCount = lines.filter((l) => /^##\s+\S+/.test(l.trim())).length;
  const linkCount = (trimmed.match(MARKDOWN_LINK_RE) ?? []).length;

  return {
    exists: true,
    validContentType,
    hasH1,
    hasBlockquote,
    sectionCount,
    linkCount,
    hasLlmsFull,
  };
}
