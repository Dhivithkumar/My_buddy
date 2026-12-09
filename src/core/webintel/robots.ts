export interface RobotsDirective {
  allow: string[];
  disallow: string[];
}

export interface ParsedRobotsTxt {
  groups: Map<string, RobotsDirective>;
}

/**
 * Parses a robots.txt document into user-agent groups with Allow/Disallow paths.
 */
export function parseRobotsTxt(rawText: string): ParsedRobotsTxt {
  const groups = new Map<string, RobotsDirective>();
  let currentAgents: string[] = [];
  let sawRuleInBlock = false;

  for (const rawLine of rawText.split(/\r?\n/)) {
    const uncommented = rawLine.split('#')[0]?.trim() ?? '';
    if (!uncommented) {
      continue;
    }

    const colonIndex = uncommented.indexOf(':');
    if (colonIndex <= 0) {
      continue;
    }

    const field = uncommented.slice(0, colonIndex).trim().toLowerCase();
    const value = uncommented.slice(colonIndex + 1).trim();

    if (field === 'user-agent') {
      const agent = value.toLowerCase();
      if (sawRuleInBlock) {
        currentAgents = [];
        sawRuleInBlock = false;
      }
      if (agent) {
        currentAgents.push(agent);
        if (!groups.has(agent)) {
          groups.set(agent, { allow: [], disallow: [] });
        }
      }
      continue;
    }

    if ((field === 'disallow' || field === 'allow') && currentAgents.length > 0) {
      sawRuleInBlock = true;
      for (const agent of currentAgents) {
        const entry = groups.get(agent);
        if (!entry) continue;
        if (field === 'disallow' && value !== '') {
          entry.disallow.push(value);
        } else if (field === 'allow' && value !== '') {
          entry.allow.push(value);
        }
      }
    }
  }

  return { groups };
}

function matchesRobotsPattern(pathWithQuery: string, pattern: string): boolean {
  if (!pattern) return false;
  if (pattern === '/') return true;

  const endsWithDollar = pattern.endsWith('$');
  const rawPattern = endsWithDollar ? pattern.slice(0, -1) : pattern;
  const escaped = rawPattern
    .split('*')
    .map((segment) => segment.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');

  const regex = new RegExp(`^${escaped}${endsWithDollar ? '$' : ''}`);
  return regex.test(pathWithQuery);
}

/**
 * Checks whether a relative path (e.g. `/contact`) is permitted by parsed robots.txt
 * rules for our user-agent token or `*` wildcard using RFC 9309 longest-match order.
 */
export function isPathAllowedByRobots(
  parsed: ParsedRobotsTxt | null,
  pathWithQuery: string,
  agentTokens: readonly string[] = ['mybuddyai', '*'],
): boolean {
  if (!parsed || parsed.groups.size === 0) {
    return true;
  }

  const normalizedPath = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  let selectedGroup: RobotsDirective | undefined;

  for (const token of agentTokens) {
    const candidate = parsed.groups.get(token.toLowerCase());
    if (candidate) {
      selectedGroup = candidate;
      break;
    }
  }

  if (!selectedGroup) {
    return true;
  }

  let bestAllowLen = -1;
  for (const allowRule of selectedGroup.allow) {
    if (matchesRobotsPattern(normalizedPath, allowRule)) {
      bestAllowLen = Math.max(bestAllowLen, allowRule.length);
    }
  }

  let bestDisallowLen = -1;
  for (const disallowRule of selectedGroup.disallow) {
    if (matchesRobotsPattern(normalizedPath, disallowRule)) {
      bestDisallowLen = Math.max(bestDisallowLen, disallowRule.length);
    }
  }

  if (bestDisallowLen === -1) {
    return true;
  }
  return bestAllowLen >= bestDisallowLen;
}
