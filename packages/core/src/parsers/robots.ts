import { AI_BOT_WEIGHTS, type AiBotName, type BotAccessStatus, type RobotsEvaluation } from "../types.js";

interface Rule {
  type: "allow" | "disallow";
  path: string;
}

interface AgentGroup {
  agents: string[];
  rules: Rule[];
}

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
      // Empty Disallow means allow all — skip empty rule
      if (field === "disallow" && value === "") continue;
      if (value) {
        current.rules.push({ type: field, path: value });
      }
    }
  }

  return { groups, sitemaps: [...new Set(sitemaps)] };
}

function matchPattern(rulePath: string, targetPath: string): number {
  const anchoredEnd = rulePath.endsWith("$");
  const cleanPattern = anchoredEnd ? rulePath.slice(0, -1) : rulePath;
  const escaped = cleanPattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  const regex = new RegExp(`^${escaped}${anchoredEnd ? "$" : ""}`);
  if (!regex.test(targetPath)) return -1;
  return rulePath.length;
}

function evaluateBot(groups: AgentGroup[], botName: string, targetPath: string): BotAccessStatus {
  const botLower = botName.toLowerCase();

  // Specific user-agent groups override wildcard (*) groups per RFC 9309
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
