import { AI_BOT_WEIGHTS, type AiBotName, type BotAccessStatus, type RobotsEvaluation } from "../types.js";

interface Rule {
  type: "allow" | "disallow";
  path: string;
}

interface AgentGroup {
  agents: string[];
  rules: Rule[];
}

const MAX_RULE_LENGTH = 2048;

function parseRobotsGroups(raw: string): { groups: AgentGroup[]; sitemaps: string[] } {
  const groups: AgentGroup[] = [];
  const sitemaps: string[] = [];
  let current: AgentGroup | null = null;
  let seenRuleInCurrent = false;

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;

    const field = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (field === "sitemap" && value) {
      if (/^https?:\/\//i.test(value)) {
        sitemaps.push(value);
      }
      continue;
    }

    if (field === "user-agent" && value) {
      if (!current || seenRuleInCurrent) {
        current = { agents: [], rules: [] };
        groups.push(current);
        seenRuleInCurrent = false;
      }
      current.agents.push(value.toLowerCase());
      continue;
    }

    if ((field === "allow" || field === "disallow") && current) {
      seenRuleInCurrent = true;
      if (field === "disallow" && value === "") continue;
      if (value && value.length <= MAX_RULE_LENGTH) {
        current.rules.push({ type: field, path: value });
      }
    }
  }

  return { groups, sitemaps: [...new Set(sitemaps)] };
}

/**
 * Linear/non-backtracking wildcard matcher supporting RFC 9309 `*` and trailing `$`.
 * Immune to ReDoS regardless of adversarial robots.txt patterns.
 */
function matchPattern(rulePath: string, targetPath: string): number {
  const anchoredEnd = rulePath.endsWith("$");
  const pattern = anchoredEnd ? rulePath.slice(0, -1) : rulePath;
  const pLen = pattern.length;
  const tLen = targetPath.length;

  let pIdx = 0;
  let tIdx = 0;
  let starPIdx = -1;
  let starTIdx = 0;

  while (pIdx < pLen && tIdx < tLen) {
    const ch = pattern[pIdx]!;
    if (ch === "*") {
      // Collapse consecutive wildcards
      while (pIdx < pLen && pattern[pIdx] === "*") pIdx += 1;
      starPIdx = pIdx;
      starTIdx = tIdx;
      if (pIdx === pLen) return rulePath.length;
    } else if (ch === targetPath[tIdx]) {
      pIdx += 1;
      tIdx += 1;
    } else if (starPIdx !== -1) {
      starTIdx += 1;
      tIdx = starTIdx;
      pIdx = starPIdx;
    } else {
      return -1;
    }
  }

  // Consume any trailing '*' in pattern
  while (pIdx < pLen && pattern[pIdx] === "*") pIdx += 1;

  if (pIdx < pLen) return -1;
  if (anchoredEnd && tIdx !== tLen) {
    // Backtrack star to match up to end of targetPath if possible
    if (starPIdx === -1) return -1;
    // Re-check suffix match from end when anchored with `$`
    const suffix = pattern.slice(starPIdx);
    if (!suffix.includes("*")) {
      return targetPath.endsWith(suffix) && tLen - suffix.length >= starTIdx ? rulePath.length : -1;
    }
    // General anchored match via O(pLen * tLen) rolling DP (strictly bounded)
    return dpAnchoredMatch(pattern, targetPath) ? rulePath.length : -1;
  }

  return rulePath.length;
}

function dpAnchoredMatch(pattern: string, target: string): boolean {
  const m = pattern.length;
  const n = target.length;
  // Cap DP work strictly to avoid memory blowup on extreme URLs
  if (m * n > 2_000_000) return false;
  let prev = new Uint8Array(n + 1);
  let curr = new Uint8Array(n + 1);
  prev[0] = 1;
  for (let i = 1; i <= m; i += 1) {
    curr.fill(0);
    const p = pattern[i - 1]!;
    if (p === "*") {
      let seen = 0;
      for (let j = 0; j <= n; j += 1) {
        if (prev[j]) seen = 1;
        curr[j] = seen;
      }
    } else {
      for (let j = 1; j <= n; j += 1) {
        if (prev[j - 1] && p === target[j - 1]) {
          curr[j] = 1;
        }
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n] === 1;
}

function evaluateBot(groups: AgentGroup[], botName: string, targetPath: string): BotAccessStatus {
  const botLower = botName.toLowerCase();

  const specificGroups = groups.filter((g) => g.agents.some((a) => a === botLower));
  const applicableGroups =
    specificGroups.length > 0 ? specificGroups : groups.filter((g) => g.agents.includes("*"));

  if (applicableGroups.length === 0) return "allowed";

  let bestLength = -1;
  let bestDecision: BotAccessStatus = "allowed";

  for (const group of applicableGroups) {
    for (const rule of group.rules) {
      const len = matchPattern(rule.path, targetPath);
      if (len < 0) continue;
      if (len > bestLength || (len === bestLength && rule.type === "allow")) {
        bestLength = len;
        bestDecision = rule.type === "allow" ? "allowed" : "blocked";
      }
    }
  }

  return bestDecision;
}

export function evaluateRobotsTxt(robotsTxt: string | null, targetPath: string): RobotsEvaluation {
  const botNames = Object.keys(AI_BOT_WEIGHTS) as AiBotName[];
  const path = targetPath.startsWith("/") ? targetPath : `/${targetPath}`;

  if (robotsTxt === null) {
    const bots = {} as Record<AiBotName, BotAccessStatus>;
    for (const bot of botNames) {
      bots[bot] = "allowed";
    }
    return { found: false, raw: null, sitemaps: [], bots };
  }

  const { groups, sitemaps } = parseRobotsGroups(robotsTxt);
  const bots = {} as Record<AiBotName, BotAccessStatus>;
  for (const bot of botNames) {
    bots[bot] = evaluateBot(groups, bot, path);
  }

  return {
    found: true,
    raw: robotsTxt,
    sitemaps,
    bots,
  };
}
