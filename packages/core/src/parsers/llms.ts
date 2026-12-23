import type { LlmsEvaluation } from "../types.js";

const MARKDOWN_LINK_RE = /\[[^\]]+\]\(https?:\/\/[^)\s]+\)/g;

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
  const ctLower = (contentType ?? "").toLowerCase().split(";")[0]?.trim() ?? "";
  const looksLikeHtml =
    ctLower === "text/html" ||
    /^<!doctype\s+html/i.test(trimmed) ||
    /^<html[\s>]/i.test(trimmed);
  const validContentType =
    !looksLikeHtml &&
    (ctLower === "" ||
      ctLower === "text/plain" ||
      ctLower === "text/markdown" ||
      ctLower === "text/x-markdown" ||
      ctLower === "application/octet-stream");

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
