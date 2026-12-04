# Orchestrator

A Herdr layout for running several coding agents at once. Each space is one session. A board beside
the terminals shows every agent in it and, under each agent, the pull requests it created, in any
repo, from opened to merged. PRs move between Needs you, In review, Ready and Merged by themselves,
worked out from GitHub and the agents' status. `cmd-k` swaps the terminals for a full-width kanban.

![Orchestrator](preview.png)

## What you see

Herdr 0.1.19's `main` (the sheet look), with the board added. Left to right:

- **Sidebar** (268 px, chrome): Herdr's own `sheet-side` (top, spaces, agents, foot), unchanged.
- **Work column**: Herdr's `sheet-tabs` (46 px), then the `sheet` (background color, 11 px rounded
  corners) holding `work-stack`, a header-less stack that shows either the active tab's terminals
  (`main`) or the kanban (`kanban`), and Herdr's bare Files and Changes panel (`panel`, hidden at
  start). Right of the sheet, an 8 px gap and `board-card`, a column with the same background and
  11 px corners (320 px, min 240, max 600) holding the `board` block.
- **Options** in Settings › Look: Herdr's `pane_gaps`, `sidebar_button`, `space_marks` (color dots
  by default) and `helpers`, then `board` (show / hide: hides `board-card` and `board-gap`) and
  `board_width` (280 / 320 / 420 px on `board-card`).
- **Side board**: a 40 px header ("Board", "N need you" in the blocked color, a kanban button, ↻),
  then each space with agents or PRs (the shown space always):
  - a space header: fold chevron, name (foreground when shown, muted otherwise), its machine for
    remote spaces, "asks you" (blocked color) when folded and an agent asks, "N open PRs";
  - an agent header per agent (30 px): program icon (14 px), name (12.5 px, medium; muted when
    ended), "ended", "N open", "no open PRs" or "no PRs", how long since its state changed
    (`agents()` `since`: "asks · 6m" in the blocked color, else dim "25m"), an **Answer…** button
    and a blocked-color border when it asks, its status (spinner working, filled dot blocked or
    done, ring idle). Agents that ask come first, the one that waited longest first. In the side
    list an ended agent or Other PRs with nothing open is left out;
  - its open PRs under it, indented 13 px on a 1 px guide line, ordered Needs you, Ready, In
    review; merged and closed ones are left out (the kanban has them), and the space's notes say
    "N merged or closed today". The header says "no open PRs" when all its PRs are done.
- **Kanban**: a 40 px header ("Board", an "All sessions | This space" switch saved with the board's
  state, "N sessions" for all, ↻, a "Terminals" button), a row of four column titles with counts
  (Needs you in the blocked color when not empty), then each space: its header, and per agent a
  lane: the agent header across, its PRs in four equal columns under it.
- **A PR card** (surface, 1 px border, the blocked color in Needs you, 8 px radius):
  - top line, 11 px: a pull-request mark (12 px; ansi2 open, dim draft, ansi5 merged, ansi1 closed),
    `repo #number` (muted), then the reason ("CI failed") in the blocked color, CI (✓ ansi2, ✗ ansi1,
    ● ansi3), "N open" review threads in the blocked color, Approved (ansi2), Changes (ansi1) or
    Needs approval (dim), Draft, Merged (ansi5) or Closed; on hover Review (with Corgi) and ×;
  - the title at 12.5 px (dim once merged or closed);
  - its branch (11 px dim), and at the end the icon and status of an agent working on that branch;
  - **Send CI failure…** and **Send N threads…** buttons (22 px, bordered) where they apply.
- Under a space, dim notes: PRs merged or closed before today, hidden PRs ("N hidden · show"), and
  for a space on another machine that its PRs aren't looked up.

## How it behaves

- **Columns** (`model.js` `columnOf`):
  - Needs you: CI failed on a PR that isn't a draft, and no agent works on its branch ("CI failed").
  - In review: a draft, CI running, unresolved review threads, `REVIEW_REQUIRED` or
    `CHANGES_REQUESTED`, or an agent working on its branch.
  - Ready: CI green or none, nothing unresolved, approved or no approval required.
  - Merged: merged or closed today; older ones fold into the note.
- **Which PRs** belong to a space: every `github.com/<owner>/<repo>/pull/<n>` link, `owner/repo#n`
  and `repo#n` (for the owners of the space's agents' repos; not after words like PR, issue, step)
  that any of its terminals printed (and every helper terminal they started, live or finished), plus
  the newest PR of each agent's branch. Not every PR you authored: a session is what its terminals
  produced.
- **Which agent** a PR goes under (`groupsOf`): the agent that created it, which is the terminal
  where `gh pr create` printed it (`urls.js` `createdLinks`: its link alone on a line, within 250
  lines after the command); else the one agent in its own worktree on the PR's branch (a folder no
  other agent sits in); else the terminal that first printed or named it; a helper started with `hc run` counts as its parent. A PR found only by a
  branch in a shared folder goes under "Other PRs". An agent that ended keeps its PRs under its last
  name, marked ended. A plain shell is a group only when it created a PR.
- **Clicks**: an agent header goes to the agent (switching space, and back to the terminals from the
  kanban); a PR card opens the PR; the working agent's icon on a card goes to it. On hover, × hides a
  PR from that space, and Review hands it to Corgi's PR review when the layout has a `pr-review`
  block. A space header folds it in both views.
- **Keys**: `cmd-k` (`orchestrator-board.kanban`) toggles kanban and terminals; the kanban button and
  "Terminals" do the same. `cmd-shift-k` (`orchestrator-board.answer`) opens Answer for the first
  agent that asks, the shown space first. `orchestrator-board.send:<ask|ci|threads>:<PR url>` opens
  that dialog for a PR.
- **Buttons** open a 780 px dialog (another copy of the mod, `props.view: "send"`) on the popover
  color: a 15 px title, the PR or the kind of ask under it, then:
  - **Answer…** (an agent that is `blocked`): the end of its screen (Herdr's view, else `hc read`;
    frames and blank lines removed, monospace), its numbered choices as buttons (the selected one with the accent border),
    "Read the screen again", "Go to the agent", and a three-row text box. A choice sends the arrow
    keys and Enter (`hc keys`); typed text goes with `hc send --force`.
  - **Send CI failure…**: "To" chips of the space's agents (the one the PR is under first), and an
    editable text box filled with the PR and commit, each failed check with its link, the failing
    part of up to three Actions job logs (the step that ended in the last `##[error]`, timestamps
    removed; for a long step its first line, each failure line with 3 lines before and 8 after, and
    the last 25), and "Find the cause, fix it, and push. When CI should pass, reply READY <url>."
  - **Send N threads…**: the same, filled with each unresolved thread (file:line, outdated, every
    comment's author and text, its link) and "For each one: fix it, or explain why not. Push, then
    reply READY <url>."
  - Cancel and Send; Send pastes with `hc send` and Enter, then a toast says who got it.
- **Notifications**: a PR that moves to Ready posts "Ready to merge: repo #n"; one that moves to Needs
  you posts "CI failed: repo #n". Clicking either shows the kanban. Herdr already notifies when an
  agent asks, so the board doesn't. The Dock badge counts agents that ask and PRs in Needs you; it is
  set from scratch when the board starts.
- **What it costs**: a terminal is read when its turn or status changed and it isn't working: 4000
  rows the first time, 400 after. It reads Herdr's own view (`terminalRows`, in-process, wrapped rows
  joined exactly, Claude Code's history included); a terminal without a view is read with
  `hc read --json`, and if hc can give only its screen, it's also read once a minute while it
  works. Answer choices go with `terminal.send_key` (or `hc keys` without a view). GitHub is one GraphQL request with an alias
  per PR and branch, every 30 s while CI runs or an agent works on a PR, every 5 min otherwise, never
  with nothing open, never while the window is hidden; the buttons ask GitHub only when clicked.
  Merged and closed PRs are saved and not asked again; a reference GitHub has no PR for is rejected
  for a week. `git remote get-url origin` runs once per agent folder. The token comes from
  `gh auth token` once and stays in memory. ↻'s tooltip counts processes, requests and reads.

## Built from

- `layouts/orchestrator.json`: 0.1.19's `main` tree and options, with `work-stack` (`main`:
  `{ "tab": "active" }`, `kanban`: `orchestrator-board` with `{ "view": "kanban" }`), `board-gap`,
  and `board-card` holding the `board` block (`orchestrator-board`, no props). Both views draw no
  frame of their own: the layout gives background and corners. No theme or fonts.
- `mod.json`: `place: none`, and `palette` entries for `kanban`, `answer` and `refresh`.
- `mods/orchestrator-board/`:
  - `main.js`: the views; `props().view` picks one. Each copy ticks the engine every 5 s and listens
    for `kanban`, `refresh`, `answer` and `send:…` commands.
  - `engine.js`: one engine shared by all copies (module scope is shared). It bumps shared key
    `orchestrator-board.rev` when its data changes so every copy redraws. Uses `spaces()`, `panes()`,
    `terminals()` (labels `herdr.space`, `parent`, `turn`, `status`), `hc read --json`, `exec` for
    `git -C <cwd> remote get-url origin` and `gh auth token`, `fetch` to GitHub's API, `notify`,
    `setBadge`, and `layout.select`, `layout.show`, `space.select`, `pane.focus`. Opens links with
    `open`.
  - `actions.js`: what the buttons do: GitHub queries on click, the agent's screen (Herdr's view,
    else `hc read`), `hc send`, and keys with `terminal.send_key` (else `hc keys`).
  - `model.js` (groups, owners and columns), `github.js` (the query, values as GraphQL variables),
    `urls.js` (links and references in terminal text) and `rounds.js` (log excerpts, messages, an
    agent's choices and the keys that pick one): pure, tested under node.
  - Icons: `pull-request.svg`, `git-branch.svg`, `spinner.svg`, `chevron-*.svg`, `kanban.svg`.
- State: `<app home>/orchestrator-board.state.json`: found PRs per space with every terminal that
  named each (`seen`), the one that opened it (`creator`) or the branch that found it, hidden ones, merged and closed PRs, rejected
  references, git remotes per folder, agents' last names and icons, the version|turn|status each
  terminal was read at, folded spaces, the kanban's scope, counters. Settings:
  `<app home>/orchestrator-board.json`, optional: `{ "githubUser": "<login>" }` picks which `gh`
  account's token to use.
- `keys.json`: `cmd-k` → `orchestrator-board.kanban`, `cmd-shift-k` → `orchestrator-board.answer`.

## Watch out

- The side list and the kanban have different props, so they don't share `localStorage`: state lives
  in the engine and its file.
- `<mod>.<command>` reaches every shown copy: with both views shown, both get it. The engine acts on
  the first one in 300–500 ms.
- A hot reload of `main.js` can leave the old build's `nextCommand()` loop waiting; it swallows the
  next command unless the loop touches `cx` right after a command arrives (which ends it).
- `hc read --json` says how much it got: `"how": "stitched"` is the whole history, `"screen"` only
  the screen. Claude Code is always screen-only, and so is any agent while it's blocked; peek at
  screen-only agents while they work, and don't count a blocked read as screen-only.
- The version|turn|status each terminal was read at: raise the version when reading learns to find
  more, or terminals read before the change aren't read again until their turn moves.
- Agents write PRs as short references ("billing-api#467") as often as links; a bare `#467` names no
  repo and doesn't count.
- In a checkout several agents share, every one of them is on the same branch: the branch says nothing
  about who made a PR. Only an agent alone in its folder owns the PRs on its branch.
- A long `--body` puts the new PR's link far below `gh pr create` (79 lines in a real Copilot run).
  A link alone on a line is strict enough to allow a wide window; "READY <url>" never counts.
- Claude Code collapses tool output, so a PR it opened usually shows only as a mention; it then
  owns the PR by naming it first, unless another terminal shows the `gh pr create`.
- "First to name it" is when the board first saw it in a terminal: close to the real order once the
  board runs, a best guess for links printed before it started.
- Agents' TUIs wrap long lines themselves (Claude Code, Copilot): a link that runs to the end of a
  full-width line continues at the start of the next.
- `gh auth token` runs with `GITHUB_TOKEN` and `GH_TOKEN` unset, so a token in the environment
  doesn't pick the identity.
- GitHub answers a job log with a redirect to signed storage on another host. Herdr's `fetch` refuses
  that redirect while the request carries the token and names the target in its error; fetch that
  link again without the token. Logs older than GitHub keeps answer 410.
- `hc send` refuses to type into an agent that shows a dialog (`{"error": {...}}` on stdout, with a
  hint); only a typed answer passes `--force`.
- Agents draw dialogs in boxes, and a small pane may not show the whole question; strip the frames,
  and offer to go to the agent.
- `corners` go on a row, column or stack, not a block; a row needs `children`, even empty. Herdr
  keeps the last good layout and says why in `herdr-app status`.
- `terminalRows` reads at most 128 rows a call and needs Herdr to have a view of the terminal;
  it returns null otherwise. Empty cells are "" (write a space); `wrapped` joins a row to the next.
- Only GitHub. PRs are found for spaces on this computer only; remote spaces show their agents.
- GitHub's search `checks:failure` also matches PRs whose older runs failed; the board goes by the
  latest commit's status (`statusCheckRollup`).
- Review needs Corgi's `pr-review` (github.com/saefty/herdr-corgi) as a block in the layout.

## Done when

- `node --test` passes.
- `herdr-app check mods/orchestrator-board` passes, and `herdr-app status` shows no mod errors.
- A pane that prints PR links from two repos puts both PRs under its agent within a few seconds of
  its turn ending, in the right columns; a link to a PR that doesn't exist shows nothing.
- An implementer in its own worktree keeps its PR when the orchestrator later relays the link; in a
  checkout agents share, the agent that printed a PR first has it.
- `cmd-k` swaps terminals and kanban; clicking an agent goes to it and shows the terminals.
- With no agent working and CI settled, ↻'s tooltip shows no new processes and one request per five
  minutes.
- An agent that prints a PR link and exits keeps that PR under its name, marked ended.
- On a Copilot asking for permission, Answer shows its question and choices; picking "No" sends
  down, down, Enter and the agent goes back to idle.
- Send CI failure on a PR with a failed Actions job shows the failing test and its error, and Send
  threads lists every unresolved thread with its link.
- Restarting the board with nothing in Needs you clears the Dock badge.
