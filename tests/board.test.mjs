import { test } from "node:test";
import assert from "node:assert/strict";
import { prUrls, prRefs } from "../mods/orchestrator-board/urls.js";
import { parsePr, parseRemote, buildQuery, readResult } from "../mods/orchestrator-board/github.js";
import { columnOf, cardsOf, nextBadge } from "../mods/orchestrator-board/model.js";

const pr = (over = {}) => ({
  url: "https://github.com/o/r/pull/1", number: 1, title: "t", state: "OPEN", isDraft: false, reviewDecision: null,
  createdAt: "2026-12-01T10:00:00Z", mergedAt: null, closedAt: null,
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] }, reviewThreads: { nodes: [] }, ...over,
});
const checks = (state) => ({ commits: { nodes: [{ commit: { statusCheckRollup: { state } } }] } });

test("prUrls finds links, once each, without trailing punctuation or paths", () => {
  assert.deepEqual(prUrls("READY https://github.com/a/b/pull/12.\nsee https://github.com/a/b/pull/12/files"), ["https://github.com/a/b/pull/12"]);
  assert.equal(prUrls("https://github.com/o/r1/pull/1 and https://github.com/o/r2/pull/2").length, 2);
});

test("prUrls joins a link an agent's TUI wrapped at full width, inside a box", () => {
  const W = 40, row = (s) => ("│ " + s).padEnd(W - 1) + "│";
  const box = [row("Opened the pull request:"), "│ https://github.com/example-corp/rocketr│", row("y/pull/2104"), row("1. next")].join("\n");
  assert.deepEqual(prUrls(box), ["https://github.com/example-corp/rocketry/pull/2104"]);
});

test("prUrls doesn't join a link that ends a short line", () => {
  assert.deepEqual(prUrls("y".repeat(80) + "\nREADY https://github.com/a/b/pull/7\n1. next"), ["https://github.com/a/b/pull/7"]);
});

test("parsePr and parseRemote", () => {
  assert.deepEqual(parsePr("https://github.com/o/r.x/pull/9"), { owner: "o", name: "r.x", number: 9 });
  assert.equal(parsePr("https://gitlab.com/o/r/pull/9"), null);
  assert.equal(parseRemote("git@github.com:o/r.git\n"), "o/r");
  assert.equal(parseRemote("https://github.com/o/r"), "o/r");
  assert.equal(parseRemote("https://gitlab.com/o/r.git"), null);
});

test("buildQuery keeps values out of the query text", () => {
  const q = buildQuery(["https://github.com/o/r/pull/3"], [{ key: "k", repo: "o/r", branch: 'x"){evil}' }]);
  assert.ok(!q.query.includes("evil"));
  assert.equal(q.variables.bb0, 'x"){evil}');
  assert.equal(q.variables.x0, 3);
  assert.equal(buildQuery([], []), null);
});

test("readResult maps aliases back, missing ones to null", () => {
  const prs = ["https://github.com/o/r/pull/1", "https://github.com/o/r/pull/2"];
  const branches = [{ key: "a", repo: "o/r", branch: "feat" }, { key: "b", repo: "o/r", branch: "none" }];
  const found = pr({ url: "https://github.com/o/r/pull/5" });
  const r = readResult({ data: { p0: { pullRequest: pr() }, p1: null, b0: { pullRequests: { nodes: [found] } }, b1: { pullRequests: { nodes: [] } } } }, prs, branches);
  assert.equal(r.info[prs[0]].number, 1);
  assert.equal(r.info[prs[1]], null);
  assert.equal(r.branchPr.a, found.url);
  assert.equal(r.branchPr.b, null);
  assert.equal(r.info[found.url], found);
});

test("columnOf follows the orchestrator's flow", () => {
  const col = (p, a) => columnOf({ pr: p, agent: a }).column;
  assert.equal(col(null, { status: "working" }), "building");
  assert.equal(col(pr(), { status: "blocked" }), "needs");
  assert.equal(col(pr(checks("FAILURE")), { status: "idle" }), "needs");
  assert.equal(col(pr(checks("FAILURE")), { status: "working" }), "review");
  assert.equal(col(pr(checks("PENDING")), null), "review");
  assert.equal(col(pr({ reviewThreads: { nodes: [{ isResolved: false }] } }), null), "review");
  assert.equal(col(pr({ isDraft: true }), null), "review");
  assert.equal(col(pr({ reviewDecision: "CHANGES_REQUESTED" }), null), "review");
  assert.equal(col(pr({ reviewDecision: "REVIEW_REQUIRED" }), null), "review");
  assert.equal(col(pr({ reviewDecision: "APPROVED" }), null), "ready");
  assert.equal(col(pr({ isDraft: true, ...checks("FAILURE") }), null), "review");
  assert.equal(col(pr(), null), "ready");
  assert.equal(col(pr(checks(null)), null), "ready");
  assert.equal(col(pr({ state: "MERGED" }), { status: "working" }), "done");
});

test("cardsOf links PRs to agents by branch, not by who printed the link", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const orch = { pane: "p1", terminal: "t1", status: "working", branch: "main", cwd: "/repo" };
  const impl = { pane: "p2", terminal: "t2", status: "working", branch: "feat/a", cwd: "/wt/a" };
  const fresh = { pane: "p3", terminal: "t3", status: "idle", branch: "feat/b", cwd: "/wt/b" };
  const a = pr({ url: "https://github.com/o/r/pull/1" });
  const old = pr({ url: "https://github.com/o/r/pull/2", state: "MERGED", mergedAt: "2026-11-20T00:00:00Z" });
  const { cards, others, older } = cardsOf({
    agents: [orch, impl, fresh],
    prs: [{ url: a.url, pr: a, by: "t1" }, { url: old.url, pr: old, by: "t1" }],
    branchPr: { "/wt/a\nfeat/a": a.url }, now,
  });
  assert.equal(older, 1);
  assert.deepEqual(others.map((x) => x.pane), ["p1"]);
  const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
  assert.equal(byId[a.url].agent.pane, "p2");
  assert.equal(byId[a.url].column, "review");
  assert.equal(byId["pane:p3"].column, "building");
});

test("an agent whose PR merged before today stays visible as an agent, not a card", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const agent = { pane: "p9", status: "idle", branch: "feat/old", cwd: "/wt/old" };
  const old = pr({ url: "https://github.com/o/r/pull/8", state: "MERGED", mergedAt: "2026-11-01T00:00:00Z" });
  const { cards, others, older } = cardsOf({ agents: [agent], prs: [{ url: old.url, pr: old }], branchPr: { "/wt/old\nfeat/old": old.url }, now });
  assert.equal(cards.length, 0);
  assert.equal(older, 1);
  assert.deepEqual(others.map((a) => a.pane), ["p9"]);
});

test("every agent on a PR's branch is on its card; the card goes by the most urgent", () => {
  const a = pr({ url: "https://github.com/o/r/pull/66" });
  const lead = { pane: "p1", terminal: "t1", status: "idle", branch: "perf/x", cwd: "/r" };
  const helper = { pane: "p2", terminal: "t2", status: "blocked", branch: "perf/x", cwd: "/wt/x" };
  const other = { pane: "p3", terminal: "t3", status: "working", branch: "perf/x", cwd: "/wt/y" };
  const { cards, others } = cardsOf({
    agents: [lead, helper, other], prs: [{ url: a.url, pr: a }],
    branchPr: { "/r\nperf/x": a.url, "/wt/x\nperf/x": a.url, "/wt/y\nperf/x": a.url },
  });
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0].agents.map((x) => x.pane), ["p1", "p2", "p3"]);
  assert.equal(cards[0].agent.pane, "p2");
  assert.equal(cards[0].column, "needs");
  assert.equal(others.length, 0);
});

test("a plain shell on a branch links its PR but is no card of its own", () => {
  const shell = { pane: "p5", status: null, branch: "feat/x", cwd: "/wt/x" };
  const a = pr({ url: "https://github.com/o/r/pull/4" });
  const none = cardsOf({ agents: [shell], prs: [], branchPr: {} });
  assert.equal(none.cards.length + none.others.length, 0);
  const linked = cardsOf({ agents: [shell], prs: [{ url: a.url, pr: a }], branchPr: { "/wt/x\nfeat/x": a.url } });
  assert.equal(linked.cards[0].agent.pane, "p5");
});

test("a blocked agent is a card even on main", () => {
  const { cards } = cardsOf({ agents: [{ pane: "p1", status: "blocked", branch: "main", cwd: "/r" }], prs: [], branchPr: {} });
  assert.equal(cards[0].column, "needs");
  assert.equal(cards[0].reason, "Asks you");
});

test("nextBadge clears what an earlier run left, then sets only on change", () => {
  assert.deepEqual(nextBadge(undefined, 0), { value: null, set: true });
  assert.deepEqual(nextBadge(null, 0), { value: null, set: false });
  assert.deepEqual(nextBadge(null, 2), { value: "2", set: true });
  assert.deepEqual(nextBadge("2", 2), { value: "2", set: false });
});

test("prRefs finds the short references agents write, for the space's owners", () => {
  const text = "The fix is reviewed in billing-api#467 and release-bot#34. Merge #467 first.\nSee octo/tools#12 and https://github.com/a/b/pull/5.";
  assert.deepEqual(prRefs(text, ["acme"]).sort(), [
    "https://github.com/a/b/pull/5",
    "https://github.com/acme/billing-api/pull/467",
    "https://github.com/acme/release-bot/pull/34",
    "https://github.com/octo/tools/pull/12",
  ]);
});

test("prRefs skips bare numbers, words that aren't repos, and parts of links", () => {
  assert.deepEqual(prRefs("PR#12, issue#3, step#2, round#1 and #467", ["acme"]), []);
  assert.deepEqual(prRefs("see https://github.com/a/b/pull/5#discussion_r1", ["acme"]), ["https://github.com/a/b/pull/5"]);
  assert.deepEqual(prRefs("billing-api#467", []), []); // no owner known: can't tell whose repo
  assert.deepEqual(prRefs("tools#9", ["acme", "octo"]).sort(), ["https://github.com/acme/tools/pull/9", "https://github.com/octo/tools/pull/9"]);
});
