// What a card's buttons do: gather a round for an agent (a CI failure, open review threads) or read
// the question on its screen, and send the answer. GitHub is asked only when you click; nothing is
// sent before you press Send in the preview.

import { hc, run, terminalRows } from "herdr";
import { githubQuery, githubText, viewText } from "./engine.js";
import { parsePr } from "./github.js";
import { failedChecks, failureExcerpt, ciMessage, threadsMessage, parseOptions, screenTail } from "./rounds.js";

const LOGS = 3; // job logs fetched per round; more failed checks are listed with their links

// Why an hc call failed: hc prints {"error": {message, hint}} on stdout, other failures go to stderr.
function failure(r, fallback) {
  try {
    const e = JSON.parse(r.stdout)?.error;
    if (e?.message) return new Error(e.hint ? `${e.message}: ${e.hint}` : e.message);
  } catch {}
  return new Error((r.stderr || fallback).trim().split("\n")[0]);
}

const CI_QUERY = `query($o:String!,$n:String!,$x:Int!){repository(owner:$o,name:$n){pullRequest(number:$x){
  commits(last:1){nodes{commit{oid statusCheckRollup{contexts(first:100){nodes{__typename
    ...on CheckRun{name conclusion detailsUrl databaseId}
    ...on StatusContext{context state targetUrl description}}}}}}}}}}`;

const THREADS_QUERY = `query($o:String!,$n:String!,$x:Int!){repository(owner:$o,name:$n){pullRequest(number:$x){
  reviewThreads(first:100){nodes{isResolved isOutdated path line originalLine
    comments(first:20){nodes{author{login} body url}}}}}}}`;

function pr(url) {
  const p = parsePr(url);
  if (!p) throw new Error("Not a GitHub pull request link");
  return { ...p, repo: `${p.owner}/${p.name}`, variables: { o: p.owner, n: p.name, x: p.number } };
}

// The failed checks of the PR's latest commit, with the failing part of each job's log.
export async function ciRound(url) {
  const p = pr(url);
  const d = await githubQuery({ query: CI_QUERY, variables: p.variables });
  const commit = d.repository?.pullRequest?.commits?.nodes?.[0]?.commit;
  if (!commit) throw new Error("GitHub has no such pull request");
  const checks = failedChecks(commit.statusCheckRollup?.contexts?.nodes);
  if (!checks.length) throw new Error("No check failed on the latest commit");
  for (const [i, c] of checks.entries()) {
    if (!c.job) { c.missing = c.description ? `${c.description}, not a GitHub Actions job` : "not a GitHub Actions job"; continue; }
    if (i >= LOGS) { c.missing = "not fetched, more checks failed"; continue; }
    // One log that can't be had doesn't stop the round: that check is sent with its link only.
    try {
      const r = await githubText(`https://api.github.com/repos/${p.repo}/actions/jobs/${c.job}/logs`);
      if (r.status === 200) c.excerpt = failureExcerpt(r.text);
      else c.missing = r.status === 410 ? "GitHub no longer keeps this log" : `GitHub answered ${r.status}`;
    } catch (e) {
      c.missing = String(e?.message ?? e).slice(0, 120);
    }
  }
  return ciMessage({ url, number: p.number, repo: p.repo, sha: commit.oid, checks });
}

// The PR's unresolved review threads.
export async function threadsRound(url) {
  const p = pr(url);
  const d = await githubQuery({ query: THREADS_QUERY, variables: p.variables });
  const threads = d.repository?.pullRequest?.reviewThreads?.nodes;
  if (!threads) throw new Error("GitHub has no such pull request");
  if (!threads.some((t) => !t.isResolved)) throw new Error("No unresolved review threads");
  return threadsMessage({ url, number: p.number, repo: p.repo, threads });
}

// The end of an agent's screen and the choices on it, if it shows a picker: from Herdr's own view,
// else from hc.
export async function readQuestion(terminal) {
  let text = viewText(terminal, 80);
  if (text === null) {
    const r = await hc(["read", terminal]);
    if (r.code !== 0) throw failure(r, "Can't read the terminal");
    text = r.stdout;
  }
  return { tail: screenTail(text), options: parseOptions(screenTail(text, 40)) };
}

// force: type even into an agent that shows a dialog (an answer you wrote on purpose). Without it,
// hc refuses and says why, which keeps a round from answering a dialog by accident.
export async function sendText(terminal, text, force = false) {
  const r = await hc(["send", ...(force ? ["--force"] : []), terminal, text]);
  if (r.code !== 0) throw failure(r, "Sending failed");
}

// Keys for a choice: through Herdr's own view when it has one (in the terminal's own keyboard mode),
// else with hc.
export async function pressKeys(terminal, keys) {
  if (terminalRows(terminal, 0, 1)) {
    for (const k of keys) run("terminal.send_key", { keys: k, terminal });
    return;
  }
  const r = await hc(["keys", terminal, ...keys]);
  if (r.code !== 0) throw failure(r, "Sending keys failed");
}
