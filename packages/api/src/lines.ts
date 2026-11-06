/** Product-line policy contribution. Plugin-shaped: id + aliases + copy hooks. */
export type SummaryStyle = "ops" | "product" | "inbox";

export type LinePolicy = {
  id: string;
  summary_style: SummaryStyle;
  nudge_copy: string;
  handoff_hint: string;
  aliases: string[];
  cwd_hints: string[];
};

export type PolicyPatch = {
  summary_style?: SummaryStyle;
  nudge_copy?: string;
  handoff_hint?: string;
  aliases?: string[];
  cwd_hints?: string[];
};

export type BuiltinLine = {
  agent_id: string;
  line: string;
  display_name: string;
  avatar: string;
  description: string;
  policy: LinePolicy;
};

export const INBOX_AGENT_ID = "inbox";

export const BUILTIN_LINES: BuiltinLine[] = [
  {
    agent_id: INBOX_AGENT_ID,
    line: "inbox",
    display_name: "待分拣",
    avatar: "📥",
    description: "置信度不够时的收件箱。轻路由不会把会话盲分到某条产品线。",
    policy: {
      id: INBOX_AGENT_ID,
      summary_style: "inbox",
      nudge_copy: "这条会话还在待分拣。补一个 #产品线 标签，或手动归线。",
      handoff_hint: "待分拣里的会话先归线，再考虑换马。",
      aliases: ["待分拣", "inbox", "unsorted"],
      cwd_hints: [],
    },
  },

];

export function defaultPolicy(agentId: string, displayName: string): LinePolicy {
  const builtin = BUILTIN_LINES.find((line) => line.agent_id === agentId);
  if (builtin) return { ...builtin.policy, aliases: [...builtin.policy.aliases], cwd_hints: [...builtin.policy.cwd_hints] };
  return {
    id: agentId,
    summary_style: "product",
    nudge_copy: `${displayName}：看一下这条产品线还卡在哪一步，补一句下一步。`,
    handoff_hint: `若要换马，为 ${displayName} 写清未完成目标。`,
    aliases: [],
    cwd_hints: [agentId],
  };
}

function isStyle(value: unknown): value is SummaryStyle {
  return value === "ops" || value === "product" || value === "inbox";
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean);
}

export function parsePolicy(agentId: string, displayName: string, raw: string | null): LinePolicy {
  const base = defaultPolicy(agentId, displayName);
  if (!raw) return base;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return base;
  }
  if (!parsed || typeof parsed !== "object") return base;
  return mergePolicy(base, parsed as PolicyPatch);
}

export function mergePolicy(base: LinePolicy, patch: PolicyPatch): LinePolicy {
  const aliases = stringList(patch.aliases);
  const cwdHints = stringList(patch.cwd_hints);
  return {
    id: base.id,
    summary_style: isStyle(patch.summary_style) ? patch.summary_style : base.summary_style,
    nudge_copy: typeof patch.nudge_copy === "string" && patch.nudge_copy.trim() ? patch.nudge_copy.trim() : base.nudge_copy,
    handoff_hint: typeof patch.handoff_hint === "string" ? patch.handoff_hint.trim() : base.handoff_hint,
    aliases: aliases ?? base.aliases,
    cwd_hints: cwdHints ?? base.cwd_hints,
  };
}

export function policyJson(policy: LinePolicy): string {
  return JSON.stringify(policy);
}
