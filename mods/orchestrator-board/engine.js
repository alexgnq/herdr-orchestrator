// The board's data, shared by every copy of the mod (the side list and the kanban view): module
// scope is shared between copies, so there is one engine. Each copy's timer calls tick(); the
// engine does work only when something changed, and bumps a shared key so every copy redraws.
//
// Cheap by design:
//   - a terminal is read (`hc read`) only when its turn or status changed and it isn't working,
//     which is when an agent has printed a READY link; never on a timer
//   - GitHub is one HTTPS request for every PR and branch (GraphQL, an alias each), every 30 s while
//     CI runs or an agent works on a PR, every 5 min when all is settled, never with no open PR
//   - merged and closed PRs are stored and never asked for again
//   - the token is read once from `gh` and kept in memory only

import { spaces, panes, terminals, exec, hc, appHome, window, setShared, notify, setBadge, layout, run } from "herdr";
import * as fs from "fs/promises";
import { prUrls } from "./urls.js";
import { API, buildQuery, readResult, parseRemote } from "./github.js";
import { cardsOf, workBranch, pending } from "./model.js";

const ACTIVE_MS = 30000;
const SETTLED_MS = 300000;
const BUSY_STALE_MS = 120000;
const TOKEN_RETRY_MS = 300000;
const KEEP_MS = 14 * 86400000;
const BATCH = 40;
const REV = "orchestrator-board.rev";

const E = {
  loaded: false,
  loading: false,
  // Saved: found PRs per space, hidden ones, merged/closed PRs (final), git remotes per folder,
  // the turn|status each terminal was last read at, folded spaces.
  state: { found: {}, hidden: {}, closed: {}, remotes: {}, sigs: {}, folded: [] },
  info: {},      // open PRs this run: url -> pr, or null when GitHub has none
  branchPr: {},  // "cwd\nbranch" -> url | null
  token: null,
  tokenFailedAt: 0,
  busySince: 0,
  nextGithub: 0,
  lastGithub: 0,
  error: null,
  cols: null,    // card id -> column, to notify on moves
  badge: null,
  rev: 0,
  dirty: false,
  lastToggle: 0,
  stats: { since: Date.now(), processes: 0, requests: 0, reads: 0 },
};

const statePath = () => `${appHome()}/orchestrator-board.state.json`;
const configPath = () => `${appHome()}/orchestrator-board.json`;

export const engine = () => E;

// A PR's fields: final ones for merged/closed PRs, else this run's (undefined: not asked yet).
export const infoOf = (url) => E.state.closed[url] ?? E.info[url];

function bump() {
  E.rev++;
  setShared(REV, E.rev);
}

async function readJson(path) {
  try { return JSON.parse(await fs.readFile(path, "utf8")); } catch { return null; }
}

async function load() {
  const s = await readJson(statePath());
  if (s && typeof s === "object") for (const k of Object.keys(E.state)) if (s[k] && typeof s[k] === "object") E.state[k] = s[k];
}

async function save() {
  if (!E.dirty) return;
  E.dirty = false;
  const live = new Set(terminals().map((t) => t.address));
  for (const a of Object.keys(E.state.sigs)) if (!live.has(a)) delete E.state.sigs[a];
  const ids = new Set(spaces().map((s) => s.id));
  for (const [sp, urls] of Object.entries(E.state.found)) {
    if (ids.has(sp) || !Object.values(urls).every((u) => Date.now() - u.at > KEEP_MS)) continue;
    for (const u of Object.keys(urls)) delete E.state.closed[u];
    delete E.state.found[sp];
    delete E.state.hidden[sp];
  }
  await fs.writeFile(statePath(), JSON.stringify({ ...E.state, stats: E.stats }));
}

function remember(space, url, by) {
  const s = (E.state.found[space] ??= {});
  if (s[url]) return false;
  s[url] = { by, at: Date.now() };
  E.dirty = true;
  return true;
}

// Agent panes and panes on a work branch, per space id.
export function agentsBySpace(all = spaces()) {
  const spaceOf = new Map();
  for (const s of all) for (const tab of s.tabs) spaceOf.set(tab.id, s.id);
  const out = new Map(all.map((s) => [s.id, []]));
  for (const p of panes()) {
    const sp = spaceOf.get(p.tab);
    if (sp && p.terminal && (p.status || workBranch(p.branch))) out.get(sp).push(p);
  }
  return out;
}

// Local terminals and their space: the ones Herdr labelled, and every helper they started.
function terminalsBySpace(local) {
  const list = terminals().filter((t) => t.state === "live" && !String(t.address).includes("/"));
  const owner = new Map();
  for (const t of list) if (local.has(t.labels?.["herdr.space"])) owner.set(t.address, t.labels["herdr.space"]);
  for (let grew = true; grew;) {
    grew = false;
    for (const t of list) if (!owner.has(t.address) && owner.has(t.parent)) { owner.set(t.address, owner.get(t.parent)); grew = true; }
  }
  // Looking at a finished agent turns done into idle: that's no reason to read it again.
  const word = (s) => (s === "done" ? "idle" : s ?? "");
  return list.filter((t) => owner.has(t.address))
    .map((t) => ({ address: t.address, space: owner.get(t.address), status: t.status, sig: `${t.turn ?? 0}|${word(t.status)}` }));
}

// Every space's cards (model.js) from what Herdr and GitHub know now.
export function board(all = spaces()) {
  const agents = agentsBySpace(all);
  return all.map((space) => {
    const hidden = E.state.hidden[space.id] ?? {};
    const entries = Object.entries(E.state.found[space.id] ?? {});
    const prs = entries.filter(([u]) => !hidden[u] && infoOf(u)).map(([u, f]) => ({ url: u, pr: infoOf(u), by: f.by }));
    const { cards, others, older } = cardsOf({ agents: agents.get(space.id) ?? [], prs, branchPr: E.branchPr });
    return { space, cards, others, older, hiddenCount: entries.filter(([u]) => hidden[u]).length };
  });
}

async function token() {
  if (E.token) return E.token;
  if (Date.now() - E.tokenFailedAt < TOKEN_RETRY_MS) return null;
  const user = (await readJson(configPath()))?.githubUser;
  // A stray GITHUB_TOKEN or GH_TOKEN would pick another identity: ask gh's own store.
  const r = await exec("env", ["-u", "GITHUB_TOKEN", "-u", "GH_TOKEN", "gh", "auth", "token", "--hostname", "github.com", ...(user ? ["--user", user] : [])], { timeout: 15000 })
    .catch(() => null);
  E.stats.processes++;
  E.token = r?.code === 0 ? r.stdout.trim() || null : null;
  if (!E.token) {
    E.tokenFailedAt = Date.now();
    E.error = user ? `gh has no token for ${user}. Run: gh auth login` : "gh has no GitHub token. Run: gh auth login";
  }
  return E.token;
}

// Asks GitHub about urls and branches; returns whether anything new was found.
async function ask(urls, branches) {
  const t = await token();
  if (!t) return false;
  let added = false;
  for (let i = 0; i < Math.max(urls.length, branches.length); i += BATCH) {
    const u = urls.slice(i, i + BATCH), b = branches.slice(i, i + BATCH);
    const q = buildQuery(u, b);
    if (!q) continue;
    let res, json;
    try {
      res = await fetch(API, {
        method: "POST",
        headers: { Authorization: `bearer ${t}`, "Content-Type": "application/json", "User-Agent": "herdr-orchestrator" },
        body: JSON.stringify(q),
      });
      E.stats.requests++;
      json = await res.json();
    } catch (e) {
      E.error = `GitHub unreachable: ${String(e?.message ?? e).slice(0, 120)}`;
      return added;
    }
    if (res.status === 401) { E.token = null; E.error = "GitHub refused the token. Run: gh auth login"; return added; }
    if (!json?.data) { E.error = String(json?.message ?? json?.errors?.[0]?.message ?? `GitHub answered ${res.status}`).slice(0, 160); return added; }
    E.error = null;
    const { info, branchPr } = readResult(json, u, b);
    for (const [url, pr] of Object.entries(info)) {
      if (pr && pr.state !== "OPEN") { E.state.closed[url] = pr; delete E.info[url]; E.dirty = true; }
      else E.info[url] = pr;
    }
    for (const item of b) {
      E.branchPr[item.key] = branchPr[item.key];
      if (branchPr[item.key]) added = remember(item.space, branchPr[item.key], item.terminal) || added;
    }
  }
  E.lastGithub = Date.now();
  return added;
}

// Work-branch panes on GitHub, as branch lookups.
function branchItems(all, local) {
  const agents = agentsBySpace(all);
  const out = [];
  for (const s of all) {
    if (!local.has(s.id)) continue;
    for (const p of agents.get(s.id)) {
      const repo = p.cwd && workBranch(p.branch) ? E.state.remotes[p.cwd] : null;
      if (repo) out.push({ key: `${p.cwd}\n${p.branch}`, repo, branch: p.branch, space: s.id, terminal: p.terminal });
    }
  }
  return out;
}

function followed() {
  return [...new Set(Object.entries(E.state.found).flatMap(([sp, urls]) => Object.keys(urls).filter((u) => !E.state.hidden[sp]?.[u])))];
}

// Notifications for cards that move to Ready or fail CI (Herdr itself tells you when an agent asks),
// and the Dock badge: how many cards need you.
function evaluate() {
  const all = board();
  const cols = {};
  let needs = 0;
  const kanban = kanbanTarget();
  for (const { cards } of all) for (const c of cards) {
    cols[c.id] = c.column;
    if (c.column === "needs") needs++;
    const before = E.cols?.[c.id];
    if (!E.cols || !before || before === c.column || !c.pr) continue;
    const name = `${c.url.split("/")[4]} #${c.pr.number}`;
    const action = kanban ? { name: "layout.select", args: kanban } : undefined;
    if (c.column === "ready") notify({ title: `Ready to merge: ${name}`, body: c.pr.title, level: "success", action });
    else if (c.column === "needs" && c.reason === "CI failed") notify({ title: `CI failed: ${name}`, body: c.pr.title, level: "error", action });
  }
  E.cols = cols;
  const badge = needs ? String(needs) : null;
  if (badge !== E.badge) { E.badge = badge; setBadge(badge); }
}

export function tick(cx, force = false) {
  if (!E.loaded) {
    if (E.loading) return;
    E.loading = true;
    cx.spawn(async () => {
      await load();
      E.loaded = true;
      bump();
    });
    return;
  }
  if (E.busySince && Date.now() - E.busySince < BUSY_STALE_MS) return;
  if (!force && window()?.visible === false) return;
  const now = Date.now();
  const all = spaces();
  const local = new Set(all.filter((s) => !s.machine).map((s) => s.id));
  const reads = terminalsBySpace(local).filter((t) => E.state.sigs[t.address] !== t.sig && t.status !== "working");
  const agents = agentsBySpace(all);
  const cwds = [...new Set(all.filter((s) => local.has(s.id)).flatMap((s) => agents.get(s.id))
    .filter((p) => p.cwd && workBranch(p.branch) && !(p.cwd in E.state.remotes)).map((p) => p.cwd))];
  const unknownUrls = followed().filter((u) => infoOf(u) === undefined);
  const unknownBranches = branchItems(all, local).filter((b) => !(b.key in E.branchPr));
  // A turn that ended may have pushed a fix: refresh with the read.
  const due = force || now >= E.nextGithub || reads.length > 0;
  if (!reads.length && !cwds.length && !unknownUrls.length && !unknownBranches.length && !(force || (due && Number.isFinite(E.nextGithub)))) return;
  E.busySince = now;
  cx.spawn(async () => {
    try {
      for (const t of reads) {
        const first = !(t.address in E.state.sigs);
        const r = await hc(["read", t.address, "--lines", first ? "100000" : "400"]).catch(() => null);
        E.stats.processes++;
        E.stats.reads++;
        E.state.sigs[t.address] = t.sig;
        E.dirty = true;
        if (r?.code === 0) for (const url of prUrls(r.stdout)) remember(t.space, url, t.address);
      }
      for (const cwd of cwds) {
        const r = await exec("git", ["-C", cwd, "remote", "get-url", "origin"], { timeout: 10000 }).catch(() => null);
        E.stats.processes++;
        E.state.remotes[cwd] = r?.code === 0 ? parseRemote(r.stdout) ?? "" : "";
        E.dirty = true;
      }
      const items = branchItems(all, local);
      if (due) {
        const urls = followed().filter((u) => !E.state.closed[u] && E.info[u] !== null);
        if (urls.length || items.length) await ask(urls, items);
        const open = followed().map(infoOf).filter((p) => p?.state === "OPEN");
        const active = open.some(pending) || items.some((b) => b.space && agents.get(b.space)?.some((p) => p.terminal === b.terminal && p.status === "working"));
        E.nextGithub = Date.now() + (active ? ACTIVE_MS : open.length || items.length ? SETTLED_MS : Infinity);
      } else {
        const urls = followed().filter((u) => infoOf(u) === undefined);
        const branches = items.filter((b) => !(b.key in E.branchPr));
        if (urls.length || branches.length) await ask(urls, branches);
        if (!Number.isFinite(E.nextGithub) && followed().some((u) => infoOf(u)?.state === "OPEN")) E.nextGithub = Date.now() + ACTIVE_MS;
      }
      await save();
      evaluate();
    } finally {
      E.busySince = 0;
      bump();
    }
  });
}

// Layout helpers: a node and the path to it.
function pathTo(pred, node = layout(), path = []) {
  if (!node || typeof node !== "object") return null;
  const here = [...path, node];
  if (pred(node)) return here;
  for (const c of node.children ?? []) {
    const found = pathTo(pred, c, here);
    if (found) return found;
  }
  return null;
}

// The stack and child that show the kanban view, or null in a layout without one.
export function kanbanTarget() {
  const path = pathTo((n) => n.content?.mod === "orchestrator-board" && n.content?.props?.view === "kanban");
  const stack = path?.at(-2);
  return stack?.type === "stack" ? { stack: stack.id, child: path.at(-1).id } : null;
}

export function kanbanShown() {
  const k = kanbanTarget();
  return Boolean(k) && pathTo((n) => n.id === k.stack)?.at(-1)?.active === k.child;
}

// Shows the kanban view, or the other child of its stack (the terminals) when it's shown.
// Every shown copy gets the key: the first one in 300 ms acts.
export function toggleKanban(show) {
  if (Date.now() - E.lastToggle < 300) return;
  E.lastToggle = Date.now();
  const k = kanbanTarget();
  if (!k) return;
  const stack = pathTo((n) => n.id === k.stack).at(-1);
  const want = show ?? stack.active !== k.child;
  const child = want ? k.child : (stack.children.find((c) => c.id !== k.child)?.id ?? k.child);
  run("layout.select", { stack: k.stack, child });
}

// Corgi's PR review (github.com/saefty/herdr-corgi), when this layout has it: shows its block and
// hands it the PR.
export const reviewAvailable = () => Boolean(pathTo((n) => n.content?.mod === "pr-review"));
export function review(url) {
  const path = pathTo((n) => n.content?.mod === "pr-review");
  if (!path) return;
  for (let i = 0; i < path.length; i++) {
    const n = path[i];
    if (n.hidden) run("layout.show", { id: n.id });
    if (n.type === "stack" && path[i + 1]) run("layout.select", { stack: n.id, child: path[i + 1].id });
  }
  if (kanbanShown()) toggleKanban(false);
  run(`pr-review.want:${url}`, {});
}

export function hide(space, url) {
  (E.state.hidden[space] ??= {})[url] = true;
  E.dirty = true;
  save();
  bump();
}

export function unhide(space) {
  delete E.state.hidden[space];
  E.dirty = true;
  save();
  E.nextGithub = 0;
  bump();
}

export function toggleFold(space) {
  const f = new Set(E.state.folded);
  f.has(space) ? f.delete(space) : f.add(space);
  E.state.folded = [...f];
  E.dirty = true;
  save();
  bump();
}
