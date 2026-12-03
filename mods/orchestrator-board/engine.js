// The board's data, shared by every copy of the mod (the side list and the kanban view): module
// scope is shared between copies, so there is one engine. Each copy's timer calls tick(); the
// engine does work only when something changed, and bumps a shared key so every copy redraws.
//
// A space's PRs are the ones its terminals produced: links any of its terminals printed (an agent's
// READY <url>), live or finished, and the PR of each pane's branch.
//
// Cheap by design:
//   - a terminal is read (`hc read`) only when its turn or status changed and it isn't working,
//     which is when an agent has printed a link, and once more when it has finished; never on a timer
//   - GitHub is one HTTPS request for everything (GraphQL, an alias per PR and branch),
//     every 30 s while CI runs or an agent works on a PR, every 5 min otherwise, never with nothing
//     open and never while the window is hidden
//   - merged and closed PRs are stored and never asked for again; links to PRs that don't exist
//     are dropped
//   - `git remote` runs once per work-branch folder, `gh auth token` once; the token stays in memory

import { spaces, panes, terminals, agents as agentList, terminalRows, exec, hc, appHome, window, setShared, notify, setBadge, layout, run } from "herdr";
import * as fs from "fs/promises";
import { prRefs, createdLinks, rowsText } from "./urls.js";
import { API, buildQuery, readResult, parseRemote } from "./github.js";
import { groupsOf, namedBy, agentName, workBranch, pending, nextBadge } from "./model.js";

const ACTIVE_MS = 30000;
const SETTLED_MS = 300000;
const BUSY_STALE_MS = 120000;
const TOKEN_RETRY_MS = 300000;
const KEEP_MS = 14 * 86400000;
const REJECTED_MS = 7 * 86400000; // a reference that isn't a PR is not asked about again for a week
const SCREEN_MS = 60000; // a working agent whose history hc can't read is read this often
// Part of the turn|status each terminal was last read at: raise it when reading finds more (a new
// kind of reference), and every terminal is read once more.
const READ_VERSION = 5;
const FIRST_ROWS = 4000; // rows of history read the first time from Herdr's own view
const LATER_ROWS = 400;  // rows read after that

// A terminal's text from Herdr's own view of it, in-process: no hc, and wrapped rows joined exactly.
// Null when Herdr has no view of that terminal (then hc reads it).
export function viewText(address, rows) {
  const probe = terminalRows(address, 0, 1);
  if (!probe) return null;
  const parts = [];
  for (let from = Math.max(0, probe.total - rows); from < probe.total; from += 128) {
    const got = terminalRows(address, from, Math.min(128, probe.total - from));
    if (!got) return null;
    parts.push(...got.rows);
  }
  return rowsText(parts);
}
const BATCH = 40;
const REV = "orchestrator-board.rev";

const E = {
  loaded: false,
  loading: false,
  // Saved: found PRs per space, hidden ones, merged/closed PRs (final), git remotes per folder,
  // the turn|status each terminal was last read at, folded spaces.
  state: { found: {}, hidden: {}, closed: {}, remotes: {}, sigs: {}, folded: [], scope: "all", rejected: {}, names: {} },
  info: {},       // open PRs this run: url -> pr
  branchPr: {},   // "cwd\nbranch" -> url | null
  token: null,
  tokenFailedAt: 0,
  screenOnly: new Set(), // terminals hc reads as their screen only (no history): Claude Code
  lastRead: new Map(),   // terminal -> when it was last read
  busySince: 0,
  nextGithub: 0,
  lastGithub: 0,
  error: null,
  cols: null,      // card id -> column, to notify on moves
  badge: undefined, // unknown until the first count: an earlier run may have left one
  rev: 0,
  dirty: false,
  lastToggle: 0,
  stats: { since: Date.now(), processes: 0, requests: 0, reads: 0, viewReads: 0 },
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
  if (s && typeof s === "object") for (const k of Object.keys(E.state)) if (s[k] && typeof s[k] === typeof E.state[k]) E.state[k] = s[k];
}

async function save() {
  if (!E.dirty) return;
  E.dirty = false;
  const live = new Set(terminals().map((t) => t.address));
  for (const a of Object.keys(E.state.sigs)) if (!live.has(a)) delete E.state.sigs[a];
  for (const [u, at] of Object.entries(E.state.rejected)) if (Date.now() - at > REJECTED_MS) delete E.state.rejected[u];
  // Names are kept for agents that named a PR, so an ended agent's group keeps its name.
  const named = new Set(Object.values(E.state.found).flatMap((urls) => Object.values(urls).flatMap((e) => Object.keys(namedBy(e)))));
  for (const t of Object.keys(E.state.names)) if (!live.has(t) && !named.has(t)) delete E.state.names[t];
  const ids = new Set(spaces().map((s) => s.id));
  for (const [sp, urls] of Object.entries(E.state.found)) {
    if (ids.has(sp) || !Object.values(urls).every((u) => Date.now() - u.at > KEEP_MS)) continue;
    for (const u of Object.keys(urls)) delete E.state.closed[u];
    delete E.state.found[sp];
    delete E.state.hidden[sp];
  }
  await fs.writeFile(statePath(), JSON.stringify({ ...E.state, stats: E.stats }));
}

// A PR a terminal named (by: its address), or one found on a pane's branch (viaBranch). Every terminal
// that names it is kept: the group a PR goes under is the agent that names the most PRs.
function remember(space, url, by, viaBranch = false) {
  if (E.state.rejected[url]) return false;
  const s = (E.state.found[space] ??= {});
  const e = s[url];
  if (!e) {
    s[url] = viaBranch ? { at: Date.now(), seen: {}, branch: by } : { at: Date.now(), seen: { [by]: Date.now() } };
    E.dirty = true;
    return true;
  }
  if (!viaBranch && !namedBy(e)[by]) {
    e.seen = { ...namedBy(e), [by]: Date.now() };
    E.dirty = true;
  }
  return false;
}

// A link or reference GitHub has no PR for (an issue, a word that looked like a repo, a made-up link
// in a test): forget it everywhere, and don't ask about it again for a while.
function forget(url) {
  for (const urls of Object.values(E.state.found)) if (urls[url]) delete urls[url];
  E.state.rejected[url] = Date.now();
  E.dirty = true;
  delete E.info[url];
}

// The owners of the repos a space's agents work in: "repo#12" means one of their repos.
function ownersOf(space, agents) {
  const owners = new Set();
  for (const p of agents.get(space) ?? []) {
    const repo = p.cwd ? E.state.remotes[p.cwd] : null;
    if (repo) owners.add(repo.split("/")[0]);
  }
  return [...owners];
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

// Local terminals and their space: the ones Herdr labelled, and every helper they started. Finished
// ones too: an agent that opened a PR and exited is read once more before it's gone.
function terminalsBySpace(local) {
  const list = terminals().filter((t) => ["live", "finished"].includes(t.state) && !String(t.address).includes("/"));
  const owner = new Map();
  for (const t of list) if (local.has(t.labels?.["herdr.space"])) owner.set(t.address, t.labels["herdr.space"]);
  for (let grew = true; grew;) {
    grew = false;
    for (const t of list) if (!owner.has(t.address) && owner.has(t.parent)) { owner.set(t.address, owner.get(t.parent)); grew = true; }
  }
  // Looking at a finished agent turns done into idle: that's no reason to read it again.
  const word = (s) => (s === "done" ? "idle" : s ?? "");
  return list.filter((t) => owner.has(t.address))
    .map((t) => ({ address: t.address, space: owner.get(t.address), status: t.status, sig: `${READ_VERSION}|${t.turn ?? 0}|${t.state === "finished" ? "finished" : word(t.status)}` }));
}

// Every terminal pane, per space id.
function panesBySpace(all) {
  const spaceOf = new Map();
  for (const s of all) for (const tab of s.tabs) spaceOf.set(tab.id, s.id);
  const out = new Map(all.map((s) => [s.id, []]));
  for (const p of panes()) {
    const sp = spaceOf.get(p.tab);
    if (sp && p.terminal) out.get(sp).push(p);
  }
  return out;
}

// Every space's agent groups (model.js) from what Herdr and GitHub know now. Each agent pane carries
// `since`: when its state last changed (agents()), for how long it has asked, worked or waited.
export function board(all = spaces()) {
  const since = new Map(agentList().map((a) => [a.address, a.since]));
  const bySpace = new Map([...panesBySpace(all)].map(([sp, list]) => [sp, list.map((p) => ({ ...p, since: since.get(p.terminal) ?? null }))]));
  const parents = Object.fromEntries(terminals().filter((t) => t.parent).map((t) => [t.address, t.parent]));
  return all.map((space) => {
    const hidden = E.state.hidden[space.id] ?? {};
    const entries = Object.entries(E.state.found[space.id] ?? {});
    const prs = entries.filter(([u]) => !hidden[u] && infoOf(u)).map(([u, entry]) => ({ url: u, pr: infoOf(u), entry }));
    const { groups, older } = groupsOf({ panes: bySpace.get(space.id) ?? [], prs, branchPr: E.branchPr, parents, names: E.state.names });
    return { space, groups, older, hiddenCount: entries.filter(([u]) => hidden[u]).length };
  });
}

// Remembers each agent's name and icon, for when it has ended.
function rememberNames(all) {
  for (const list of panesBySpace(all).values()) for (const p of list) {
    if (!p.status) continue;
    const next = { name: agentName(p), program: p.program ? { name: p.program.name, icon: p.program.icon, tint: p.program.tint } : null };
    if (JSON.stringify(E.state.names[p.terminal]) === JSON.stringify(next)) continue;
    E.state.names[p.terminal] = next;
    E.dirty = true;
  }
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

const HEADERS = (t) => ({ Authorization: `bearer ${t}`, "User-Agent": "herdr-orchestrator" });

// One GraphQL query for an action (a click): its data, or an Error saying why not.
export async function githubQuery(body) {
  const t = await token();
  if (!t) throw new Error(E.error ?? "No GitHub token");
  const res = await fetch(API, { method: "POST", headers: { ...HEADERS(t), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  E.stats.requests++;
  if (res.status === 401) { E.token = null; throw new Error("GitHub refused the token. Run: gh auth login"); }
  const json = await res.json();
  if (!json?.data) throw new Error(String(json?.message ?? json?.errors?.[0]?.message ?? `GitHub answered ${res.status}`));
  return json.data;
}

// A text download from GitHub's REST API (a job log): { status, text }. GitHub answers a log with a
// redirect to short-lived signed storage; Herdr won't follow a redirect to another host while the
// request carries the token (good: the token stays with GitHub), and names the target in its error.
// The signed link needs no token, so it's fetched again without one, as a browser would.
export async function githubText(url) {
  const t = await token();
  if (!t) throw new Error(E.error ?? "No GitHub token");
  let res;
  try {
    res = await fetch(url, { headers: HEADERS(t) });
  } catch (e) {
    const signed = /redirect from \S+ to (https:\/\/\S+) refused/.exec(String(e?.message ?? e))?.[1];
    if (!signed) throw new Error("GitHub's log link couldn't be followed");
    E.stats.requests++;
    res = await fetch(signed, { headers: { "User-Agent": "herdr-orchestrator" } });
  }
  E.stats.requests++;
  return { status: res.status, text: res.status === 200 ? await res.text() : "" };
}

// Asks GitHub about urls and branches, one request per batch.
async function ask(urls, branches) {
  if (!urls.length && !branches.length) return;
  const t = await token();
  if (!t) return;
  for (let i = 0; i < Math.max(urls.length, branches.length); i += BATCH) {
    const u = urls.slice(i, i + BATCH), b = branches.slice(i, i + BATCH);
    const q = buildQuery(u, b);
    if (!q) continue;
    let res, json;
    try {
      res = await fetch(API, { method: "POST", headers: { ...HEADERS(t), "Content-Type": "application/json" }, body: JSON.stringify(q) });
      E.stats.requests++;
      json = await res.json();
    } catch (e) {
      E.error = `GitHub unreachable: ${String(e?.message ?? e).slice(0, 120)}`;
      return;
    }
    if (res.status === 401) { E.token = null; E.error = "GitHub refused the token. Run: gh auth login"; return; }
    if (!json?.data) { E.error = String(json?.message ?? json?.errors?.[0]?.message ?? `GitHub answered ${res.status}`).slice(0, 160); return; }
    E.error = null;
    const r = readResult(json, u, b);
    for (const [url, pr] of Object.entries(r.info)) {
      if (!pr) forget(url);
      else if (pr.state !== "OPEN") { E.state.closed[url] = pr; delete E.info[url]; E.dirty = true; }
      else E.info[url] = pr;
    }
    for (const item of b) {
      E.branchPr[item.key] = r.branchPr[item.key];
      if (r.branchPr[item.key]) remember(item.space, r.branchPr[item.key], item.terminal, true);
    }
  }
  E.lastGithub = Date.now();
}

// Work-branch panes on GitHub, as branch lookups.
function branchItems(all, local, agents) {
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

// Notifications for PRs that move to Ready or fail CI (Herdr itself tells you when an agent asks),
// and the Dock badge: agents that ask you something plus PRs that need you.
function evaluate() {
  const cols = {};
  let needs = 0;
  const kanban = kanbanTarget();
  for (const { groups } of board()) for (const g of groups) {
    if (g.agent?.status === "blocked") needs++;
    for (const c of g.prs) {
    cols[c.url] = c.column;
    if (c.column === "needs") needs++;
    const before = E.cols?.[c.url];
    if (!E.cols || !before || before === c.column) continue;
    const name = `${c.url.split("/")[4]} #${c.pr.number}`;
    const action = kanban ? { name: "layout.select", args: kanban } : undefined;
    if (c.column === "ready") notify({ title: `Ready to merge: ${name}`, body: c.pr.title, level: "success", action });
    else if (c.column === "needs" && c.reason === "CI failed") notify({ title: `CI failed: ${name}`, body: c.pr.title, level: "error", action });
    }
  }
  E.cols = cols;
  const badge = nextBadge(E.badge, needs);
  if (badge.set) setBadge(badge.value);
  E.badge = badge.value;
}

export function tick(cx, force = false) {
  if (!E.loaded) {
    if (E.loading) return;
    E.loading = true;
    cx.spawn(async () => {
      await load();
      E.loaded = true;
      evaluate();
      bump();
    });
    return;
  }
  if (E.busySince && Date.now() - E.busySince < BUSY_STALE_MS) return;
  if (!force && window()?.visible === false) return;
  const now = Date.now();
  const all = spaces();
  const local = new Set(all.filter((s) => !s.machine).map((s) => s.id));
  const agents = agentsBySpace(all);
  // Read a terminal when its turn ended or its status changed, and an agent whose history can't be
  // read (only its screen) once a minute while it works, so its links don't scroll away first.
  const terms = terminalsBySpace(local);
  const ended = terms.filter((t) => E.state.sigs[t.address] !== t.sig && t.status !== "working");
  const peeks = terms.filter((t) => t.status === "working" && E.screenOnly.has(t.address) && now - (E.lastRead.get(t.address) ?? 0) >= SCREEN_MS);
  const reads = [...ended, ...peeks];
  const cwds = [...new Set(all.filter((s) => local.has(s.id)).flatMap((s) => agents.get(s.id))
    .filter((p) => p.cwd && !(p.cwd in E.state.remotes)).map((p) => p.cwd))];
  const unknownUrls = followed().filter((u) => infoOf(u) === undefined);
  const unknownBranches = branchItems(all, local, agents).filter((b) => !(b.key in E.branchPr));
  // A turn that ended may have opened a PR or pushed a fix: refresh with the read.
  const due = force || now >= E.nextGithub || ended.length > 0;
  if (!due && !reads.length && !cwds.length && !unknownUrls.length && !unknownBranches.length) return;
  E.busySince = now;
  cx.spawn(async () => {
    try {
      rememberNames(all);
      // Remotes first: they tell which owner a short "repo#12" belongs to.
      for (const cwd of cwds) {
        const r = await exec("git", ["-C", cwd, "remote", "get-url", "origin"], { timeout: 10000 }).catch(() => null);
        E.stats.processes++;
        E.state.remotes[cwd] = r?.code === 0 ? parseRemote(r.stdout) ?? "" : "";
        E.dirty = true;
      }
      for (const t of reads) {
        const first = !(t.address in E.state.sigs);
        E.stats.reads++;
        E.lastRead.set(t.address, Date.now());
        // A peek while it works leaves the turn's own read for when it ends.
        if (t.status !== "working") { E.state.sigs[t.address] = t.sig; E.dirty = true; }
        // Herdr's own view first (in-process, it keeps what it showed); hc for terminals it has none of.
        let out = null;
        const text = viewText(t.address, first ? FIRST_ROWS : LATER_ROWS);
        if (text !== null) { out = { text, how: "view" }; E.stats.viewReads++; }
        else {
          const r = await hc(["read", "--json", t.address, "--lines", first ? "100000" : String(LATER_ROWS)]).catch(() => null);
          E.stats.processes++;
          try { out = r?.code === 0 ? JSON.parse(r.stdout) : null; } catch {}
        }
        if (!out?.text) continue;
        // hc gives only the screen of a blocked agent too; that says nothing about its history.
        if (out.how === "screen" && t.status !== "blocked") E.screenOnly.add(t.address);
        else if (out.how !== "screen") E.screenOnly.delete(t.address);
        for (const url of prRefs(out.text, ownersOf(t.space, agents))) remember(t.space, url, t.address);
        // The terminal that ran `gh pr create` for a PR created it: that decides whose it is.
        for (const url of createdLinks(out.text)) {
          const e = E.state.found[t.space]?.[url];
          if (e && !e.creator) { e.creator = t.address; E.dirty = true; }
        }
      }
      const items = branchItems(all, local, agents);
      if (due) {
        await ask(followed().filter((u) => !E.state.closed[u]), items);
        const open = followed().map(infoOf).filter((p) => p?.state === "OPEN");
        const working = new Set([...agents.values()].flat().filter((p) => p.status === "working").map((p) => p.terminal));
        const active = open.some(pending) || items.some((b) => working.has(b.terminal) && E.branchPr[b.key]);
        // Nothing open and no branch to watch: wait for a terminal to print a link.
        E.nextGithub = active ? Date.now() + ACTIVE_MS : open.length || items.length ? Date.now() + SETTLED_MS : Infinity;
      } else {
        await ask(followed().filter((u) => infoOf(u) === undefined), items.filter((b) => !(b.key in E.branchPr)));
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

// Every shown copy gets a command (the side list and the kanban): true for the first in 500 ms.
let lastCommand = { c: null, at: 0 };
export function firstToHear(c) {
  if (lastCommand.c === c && Date.now() - lastCommand.at < 500) return false;
  lastCommand = { c, at: Date.now() };
  return true;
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
  evaluate();
  bump();
}

export function unhide(space) {
  delete E.state.hidden[space];
  E.dirty = true;
  save();
  E.nextGithub = 0;
  bump();
}

// The kanban shows every session ("all") or only the shown space's ("space").
export function setScope(scope) {
  E.state.scope = scope === "space" ? "space" : "all";
  E.dirty = true;
  save();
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
