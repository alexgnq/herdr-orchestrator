// The board's cards and columns, worked out from Herdr's panes and GitHub's PRs. Pure (no Herdr
// calls), so tests run it under plain node.

export const BASE = new Set(["main", "master", "trunk", "develop"]);
export const DAY = 86400000;

export const COLUMNS = [
  { id: "building", label: "Building" },
  { id: "needs", label: "Needs you" },
  { id: "review", label: "In review" },
  { id: "ready", label: "Ready" },
  { id: "done", label: "Merged" },
];
// The side list shows what needs you first.
export const LIST_ORDER = ["needs", "ready", "review", "building", "done"];

export const checksOf = (pr) => pr?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null;
export const openThreads = (pr) => (pr?.reviewThreads?.nodes ?? []).filter((n) => !n.isResolved).length;
export const failing = (pr) => ["FAILURE", "ERROR"].includes(checksOf(pr));
export const pending = (pr) => ["PENDING", "EXPECTED"].includes(checksOf(pr));
export const workBranch = (b) => Boolean(b) && !BASE.has(b);

// Where a card stands, and why when it needs you.
//   needs:    its agent asks something, or CI failed on a PR that isn't a draft and no agent is fixing it
//   building: an agent on a work branch without a PR yet
//   review:   PR open and something is still going on: a draft, CI running, open threads, changes
//             requested, an approval the repo requires, or its agent working on it
//   ready:    PR open, CI green (or none), nothing unresolved, approved or no approval required:
//             it can be merged
//   done:     merged or closed
export function columnOf({ pr, agent }) {
  if (agent?.status === "blocked") return { column: "needs", reason: "Asks you" };
  if (!pr) return { column: "building" };
  if (pr.state !== "OPEN") return { column: "done" };
  if (agent?.status === "working" || pr.isDraft) return { column: "review" };
  if (failing(pr)) return { column: "needs", reason: "CI failed" };
  if (pending(pr) || openThreads(pr) || ["CHANGES_REQUESTED", "REVIEW_REQUIRED"].includes(pr.reviewDecision)) return { column: "review" };
  return { column: "ready" };
}

// The Dock badge after a count: always set the first time (prev undefined: what an earlier run of the
// board left there is unknown), then only when it changes.
export function nextBadge(prev, needs) {
  const value = needs > 0 ? String(needs) : null;
  return { value, set: prev === undefined || prev !== value };
}

const URGENCY = { blocked: 4, working: 3, done: 2, idle: 1 };
// The agent a card goes by: the one that asks, else one that works, else the first.
export const leadOf = (agents) => [...agents].sort((x, y) => (URGENCY[y.status] ?? 0) - (URGENCY[x.status] ?? 0))[0] ?? null;

// One space's cards. A PR's agents are the panes on its branch (same repo), all of them; a pane that
// printed a link isn't one (an orchestrator prints every PR's link). Agents without a PR become a card
// when they ask something or work on a branch; other agents are `others`. A plain shell is never a
// card of its own: it only links its branch's PR.
//   agents:   panes of this space: { pane, terminal, status, branch, cwd, ... }
//   prs:      [{ url, pr, by }] visible PRs of this space (pr non-null)
//   branchPr: { "cwd\nbranch": url | null }
// A card: { id, url, pr, agents, agent (the lead), by, column, reason }.
export function cardsOf({ agents, prs, branchPr, now = Date.now() }) {
  const agentsOf = new Map();
  const linked = new Set();
  for (const a of agents) {
    const url = workBranch(a.branch) ? branchPr[`${a.cwd}\n${a.branch}`] : null;
    if (!url) continue;
    agentsOf.set(url, [...(agentsOf.get(url) ?? []), a]);
    linked.add(a.pane);
  }
  const cards = [];
  let older = 0;
  for (const { url, pr, by } of prs) {
    const own = (agentsOf.get(url) ?? []).filter((a) => a.status);
    const agent = leadOf(own) ?? agentsOf.get(url)?.[0] ?? null;
    const { column, reason } = columnOf({ pr, agent });
    if (column === "done" && now - Date.parse(pr.mergedAt ?? pr.closedAt ?? 0) > DAY) {
      // Its card is gone; its agents, if still around, stay visible as agents.
      older++;
      for (const a of agentsOf.get(url) ?? []) linked.delete(a.pane);
      continue;
    }
    cards.push({ id: url, url, pr, agents: own, agent, by, column, reason });
  }
  const others = [];
  const finished = new Set([...agentsOf].filter(([url]) => !cards.some((c) => c.id === url)).flatMap(([, list]) => list.map((a) => a.pane)));
  for (const a of agents) {
    if (linked.has(a.pane)) continue;
    if (!a.status) continue;
    if (a.status === "blocked" || (workBranch(a.branch) && !finished.has(a.pane))) {
      const { column, reason } = columnOf({ pr: null, agent: a });
      cards.push({ id: `pane:${a.pane}`, url: null, pr: null, agents: [a], agent: a, column, reason });
    } else others.push(a);
  }
  // Newest first within a column; cards without a PR by pane order.
  cards.sort((x, y) => String(y.pr?.createdAt ?? "").localeCompare(String(x.pr?.createdAt ?? "")));
  return { cards, others, older };
}
