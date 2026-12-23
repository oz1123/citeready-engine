export type AiBotName =
  | "OAI-SearchBot"
  | "PerplexityBot"
  | "GPTBot"
  | "ClaudeBot"
  | "Claude-SearchBot"
  | "Google-Extended"
  | "Applebot-Extended"
  | "CCBot";

export const AI_BOT_WEIGHTS: Record<AiBotName, number> = {
  "OAI-SearchBot": 4,
  PerplexityBot: 4,
  GPTBot: 4,
  ClaudeBot: 4,
  "Claude-SearchBot": 3,
  "Google-Extended": 2,
  "Applebot-Extended": 2,
  CCBot: 2,
};

export type BotAccessStatus = "allowed" | "blocked";

export interface RobotsEvaluation {
  found: boolean;
  raw: string | null;
  sitemaps: string[];
  bots: Record<AiBotName, BotAccessStatus>;
}

export interface LlmsEvaluation {
  exists: boolean;
  validContentType: boolean;
  hasH1: boolean;
  hasBlockquote: boolean;
  sectionCount: number;
  linkCount: number;
  hasLlmsFull: boolean;
}

export interface JsonLdAnalysis {
  validBlocks: Record<string, unknown>[];
  parseErrors: number;
  hasSchemaOrgContext: boolean;
  types: string[];
  hasIdentityType: boolean;
  hasCitableType: boolean;
  hasCompleteIdentity: boolean;
}

export interface InternalLink {
  url: string;
  text: string;
}

export interface HtmlAnalysis {
  title: string;
  metaDescription: string;
  lang: string | null;
  canonical: string | null;
  ogTitle: string | null;
  ogDescription: string | null;
  hasNoIndex: boolean;
  hasNoAi: boolean;
  visibleWordCount: number;
  isEmptySpaShell: boolean;
  h1Count: number;
  h1Text: string | null;
  h2Headings: string[];
  h3Headings: string[];
  leadParagraphWords: number;
  hasListsOrTables: boolean;
  questionHeadingCount: number;
  internalLinks: InternalLink[];
  jsonLd: JsonLdAnalysis;
}

export interface AuditSignals {
  url: string;
  finalUrl: string;
  origin: string;
  robots: RobotsEvaluation;
  llms: LlmsEvaluation;
  html: HtmlAnalysis;
  sitemapUrls: string[];
  sitemapFound: boolean;
}

export type Severity = "critical" | "high" | "medium" | "low";

export type PillarName =
  | "aiCrawlerAccess"
  | "llmsDiscovery"
  | "structuredData"
  | "ssrContentVisibility"
  | "citabilityStructure"
  | "canonicalAndDiscovery";

export interface AuditFinding {
  id: string;
  pillar: PillarName;
  severity: Severity;
  impactPoints: number;
  issue: string;
  howToFix: string;
}

export interface PillarScore {
  score: number;
  maxScore: number;
  details: Record<string, unknown>;
}

export type Grade = "A" | "B" | "C" | "D" | "F";

export interface ScoreResult {
  totalScore: number;
  grade: Grade;
  pillars: Record<PillarName, PillarScore>;
  findings: AuditFinding[];
  priorityFixes: AuditFinding[];
}

export interface FixKit {
  llmsTxt: string;
  robotsTxtPatch: string;
  jsonLdSnippet: string;
  priorityFixes: AuditFinding[];
}

export interface RedactedFixKit {
  redacted: true;
  llmsTxtPreview: string;
  robotsTxtSummary: string;
  jsonLdTypes: string[];
  priorityFixes: AuditFinding[];
  upgradeNote: string;
}

export interface OriginArtifacts {
  origin: string;
  robotsTxt: string | null;
  robotsFound: boolean;
  llmsTxt: string | null;
  llmsContentType: string | null;
  llmsFound: boolean;
  hasLlmsFull: boolean;
  sitemapUrls: string[];
  sitemapFound: boolean;
}

export type FetchErrorCode =
  | "INVALID_URL"
  | "SSRF_BLOCKED"
  | "TOO_MANY_REDIRECTS"
  | "NON_HTML_CONTENT"
  | "HTTP_ERROR"
  | "TIMEOUT"
  | "NETWORK_ERROR";

export interface SubrequestBudget {
  used: number;
  limit: number;
}

export interface AuditOptions {
  includeFixes?: boolean;
  timeoutMs?: number;
  maxHtmlBytes?: number;
  sitemapLimit?: number;
  maxSubrequests?: number;
  subrequestBudget?: SubrequestBudget;
  fetchImpl?: typeof fetch;
}

export interface AuditSuccessResult {
  status: "ok";
  url: string;
  finalUrl: string;
  origin: string;
  auditedAt: string;
  score: number;
  grade: Grade;
  pillars: Record<PillarName, PillarScore>;
  aiBotMatrix: Record<AiBotName, BotAccessStatus>;
  findings: AuditFinding[];
  priorityFixes: AuditFinding[];
  fixKit?: FixKit;
  meta: {
    title: string;
    visibleWordCount: number;
    truncatedHtml: boolean;
    sitemapUrlCount: number;
  };
}

export interface AuditErrorResult {
  status: "error";
  url: string;
  auditedAt: string;
  errorCode: FetchErrorCode;
  errorMessage: string;
  httpStatus?: number;
}

export type AuditResult = AuditSuccessResult | AuditErrorResult;

export interface BatchAuditResult {
  results: AuditResult[];
  deduplicatedCount: number;
  succeededCount: number;
  failedCount: number;
}
