# Orchestrator

A Herdr layout for running several coding agents at once. Each space is one session: a board beside
the terminals shows every change its agents make, in any repo, from first commit to merge. Cards move
by themselves between Building, Needs you, In review, Ready and Merged, worked out from the agents'
status and GitHub's PRs. `cmd-k` swaps the terminals for a full-width kanban.

![Orchestrator](preview.png)

## What you see

Left to right, the same as Herdr's `main` layout with a third column:

- **Sidebar** (268 px, chrome): Herdr's own `spaces`, `agents` and `workspace-chrome`, unchanged.
- **Work column**: Herdr's `tabs` bar (42 px), then `work-stack`, a header-less stack that shows
  either the active tab's terminals (`main`, panes as cards with the `pane` header, 8 px gaps,
  10 px radius) or the kanban (`kanban`). Herdr's Files and Changes panel (`panel`, hidden at start)
  sits right of it, then `board` (320 px, min 240, max 600). The status bar runs along the bottom.
- **Board** (side list): a 40 px header ("Board", "N need you" in the blocked color, a kanban button,
  ↻), then one group per space with agents or PRs (the shown space always). A group header has a
  fold chevron, the space name (foreground when shown, muted otherwise), its machine for remote
  spaces, a small chip per agent that isn't a card (program icon and status), and "N open PRs".
  Cards follow, ordered Needs you, Ready, In review, Building, Merged.
- **Kanban**: a 40 px header ("Board", an "All sessions | This space" switch saved with the board's
  state, "N sessions" for all, ↻, a "Terminals" button), a row of five column
  titles with counts (Needs you in the blocked color when not empty), then one lane per space: the
  same group header, and five equal columns of cards under it.
- **A card** is a PR or a session. A PR card is filled (surface); a session card (an agent without a
  PR) has the panel's own color, its agent's icon (15 px) and name as the title, "Session · no PR
  yet" and its branch under it. Both: 1 px border, 8 px radius, the blocked color in Needs you; a
  session card's border is the accent when its agent has the keyboard. A PR card:
  - top line, 11 px dim: a pull-request mark (12 px, ansi2 open, dim draft, ansi5 merged, ansi1
    closed), `repo #number`, then the reason ("CI failed", "Asks
    you") in the blocked color, CI (✓ ansi2, ✗ ansi1, ● ansi3), "N open" review threads in the
    blocked color, Approved (ansi2) or Changes (ansi1), Draft, Merged (ansi5) or Closed;
  - the PR title at 12.5 px (dim once merged or closed), or the agent's name;
  - its branch, then a 22 px row per agent on that branch (program icon, name, status: spinner
    working, filled dot blocked or done, ring idle); a click on a row goes to that agent. The card's
    column follows its most urgent agent.
- Under a space's cards, dim notes: PRs merged or closed before today, hidden PRs ("N hidden ·
  show"), and for a space on another machine that its PRs aren't looked up.

## How it behaves

- **Columns** (`model.js` `columnOf`):
  - Needs you: the agent is `blocked` ("Asks you"), or CI failed on a PR that isn't a draft and no
    agent is working on it ("CI failed").
  - Building: an agent on a work branch (not main, master, trunk, develop) without a PR. A plain
    shell (no agent status) is never a card of its own; on a PR's branch it links that PR.
  - In review: PR open, and a draft, CI running, unresolved review threads, `REVIEW_REQUIRED`
    ("Needs approval", dim) or `CHANGES_REQUESTED`, or its agent `working`.
  - Ready: PR open, CI green or none, nothing unresolved, approved or no approval required.
  - Merged: merged or closed today; older ones fold into the note.
- **Which PRs** belong to a space: every `github.com/<owner>/<repo>/pull/<n>` link, `owner/repo#n`
  and `repo#n` (for the owners of the space's agents' repos; not after words like PR, issue, step)
  any of its terminals printed (and every helper terminal they started, live or finished), plus the newest PR
  of each pane's branch. Not every PR you authored: a session is what its terminals produced. A PR's
  agent is the pane on its branch, never the pane that printed the link, so an orchestrator printing
  every READY link doesn't take over its implementers' cards.
- **Clicks**: a card focuses its agent (switching space, and back to the terminals from the
  kanban); without an agent it opens the PR. `repo #n` opens the PR. On hover, × hides a PR from
  that space, and Review hands it to Corgi's PR review when the layout has a `pr-review` block.
  A space header folds its group in both views.
- **Keys**: `cmd-k` (`orchestrator-board.kanban`) toggles kanban and terminals; the kanban button
  and "Terminals" do the same. `cmd-shift-k` (`orchestrator-board.answer`) opens Answer for the
  first card that asks, the shown space first. `orchestrator-board.send:<ask|ci|threads>:<PR url>`
  opens that dialog for a PR's card.
- **Card buttons** (22 px, bordered; Answer's border in the blocked color), under the card, only
  where they apply. Each opens a 780 px dialog (another copy of the mod, `props.view: "send"`) on the
  popover color: a 15 px title, the PR or the kind of ask under it, then:
  - **Answer…** (an agent that is `blocked`): the end of its screen (`hc read`, frames and blank lines
    removed, monospace), its numbered choices as buttons (the selected one with the accent border),
    "Read the screen again", "Go to the agent", and a three-row text box. A choice sends the arrow
    keys and Enter (`hc keys`); typed text goes with `hc send --force`.
  - **Send CI failure…** (open PR, failing CI): "To" chips of the space's agents (the PR's own
    first), and an editable text box filled with: the PR and commit, each failed check with its
    link, the failing part of up to three Actions job logs (the step that ended in the last
    `##[error]`, timestamps removed; for a long step its first line, each failure line with 3 lines
    before and 8 after, and the last 25), and "Find the cause, fix it, and push. When CI should pass,
    reply READY <url>."
  - **Send N threads…** (open PR, unresolved threads): the same, filled with each unresolved thread
    (file:line, outdated, every comment's author and text, its link) and "For each one: fix it, or
    explain why not. Push, then reply READY <url>."
  - Cancel and Send; Send pastes with `hc send` and Enter, then a toast says who got it.
- **Notifications**: a card that moves to Ready posts "Ready to merge: repo #n"; one that moves to
  Needs you because CI failed posts "CI failed: repo #n". Clicking either shows the kanban. Herdr
  already notifies when an agent asks, so the board doesn't. The Dock badge counts cards in Needs you.
- **What it costs**: a terminal is read (`hc read`) only when its turn or status changed and it
  isn't working: the whole history the first time, the last 400 lines after. GitHub is one GraphQL
  request with an alias per PR and branch, every 30 s while CI runs or an agent works on a PR,
  every 5 min otherwise, never with nothing open, never while the window is hidden. Merged and closed PRs are saved and
  not asked again; a link GitHub has no PR for is dropped. `git remote get-url origin` runs once per
  work-branch folder. The token comes from `gh auth token` once and stays in memory.
  ↻'s tooltip counts processes, requests and reads since start.

## Built from

- `layouts/orchestrator.json`: `main`'s tree with `work-stack` (`main`: `{ "tab": "active" }`,
  `kanban`: `orchestrator-board` with `{ "view": "kanban" }`) and the `board` block
  (`orchestrator-board`, no props). No theme or fonts: it follows the person's settings.
- `mods/orchestrator-board/`:
  - `main.js`: both views; `props().view` picks one. Each copy ticks the engine every 5 s and listens
    for `kanban` and `refresh` commands.
  - `engine.js`: one engine shared by both copies (module scope is shared). It bumps shared key
    `orchestrator-board.rev` when its data changes so both redraw. Uses `spaces()`, `panes()`,
    `terminals()` (labels `herdr.space`, `parent`, `turn`, `status`), `hc read`, `exec` for
    `git -C <cwd> remote get-url origin` (once per folder) and `gh auth token` (once), `fetch` to
    `https://api.github.com/graphql`, `notify`, `setBadge`, and `layout.select`, `layout.show`,
    `space.select`, `pane.focus`. Opens links with `open`.
  - `actions.js`: what the buttons do (GitHub queries on click, `hc read`, `hc send`, `hc keys`).
  - `model.js` (cards and columns), `github.js` (the query, values as GraphQL variables), `urls.js`
    (links in terminal text) and `rounds.js` (log excerpts, messages, an agent's choices and the keys
    that pick one): pure, tested under node.
- State: `<app home>/orchestrator-board.state.json` (found PRs per space, hidden ones, merged and
  closed PRs, git remotes per folder, the turn each terminal was read at, folded spaces, counters).
  Settings: `<app home>/orchestrator-board.json`, optional: `{ "githubUser": "<login>" }` picks
  which `gh` account's token to use.
- `keys.json`: `cmd-k` → `orchestrator-board.kanban`, `cmd-shift-k` → `orchestrator-board.answer`.

## Watch out

- The side list and the kanban have different props, so they don't share `localStorage`: state lives
  in the engine and its file, not in `localStorage`.
- `<mod>.<command>` reaches every shown copy: with both views shown, both get `kanban`. The engine acts
  on the first one in 300 ms.
- `hc read --json` says how much it got: `"how": "stitched"` is the whole history, `"screen"` only
  the screen. Claude Code is always screen-only (its history can't be read back), and so is any agent
  while it's blocked; peek at screen-only agents once a minute while they work, and don't count a
  blocked read as screen-only.
- The turn|status each terminal was read at carries a version: raise it when reading learns to find
  more, or terminals read before the change are never read again until their turn moves.
- Agents write PRs as short references ("billing-api#467") as often as links. A wrong guess (an
  issue, a word) is remembered as rejected for a week, so it isn't asked about every read.
- Agents' TUIs wrap long lines themselves (Claude Code, Copilot): a link that runs to the end of a
  full-width line continues at the start of the next. `hc read` already joins lines the terminal
  wrapped.
- `gh auth token` runs with `GITHUB_TOKEN` and `GH_TOKEN` unset, so a token in the environment
  doesn't pick the identity.
- Only GitHub: GitLab and other hosts' links are ignored. PRs are found for spaces on this computer
  only; remote spaces show their agents.
- Someone else's PR shows only when a terminal printed its link or a pane is on its branch.
- GitHub's search `checks:failure` also matches PRs whose older runs failed; the board goes by the
  latest commit's status (`statusCheckRollup`).
- Review needs Corgi's `pr-review` (github.com/saefty/herdr-corgi) as a block in the layout.
- GitHub answers a job log with a redirect to signed storage on another host. Herdr's `fetch` refuses
  that redirect while the request carries the token and names the target in its error; fetch that
  link again without the token. Logs older than GitHub keeps answer 410.
- `hc send` refuses to type into an agent that shows a dialog (`{"error": {...}}` on stdout, with a
  hint); only a typed answer passes `--force`.
- A hot reload of `main.js` can leave the old build's `nextCommand()` loop waiting; it swallows the
  next command unless the loop touches `cx` right after a command arrives (which ends it).
- Agents draw dialogs in boxes, and a small pane may not show the whole question; strip the frames,
  and offer to go to the agent.

## Done when

- `node --test` passes.
- `herdr-app check mods/orchestrator-board` passes, and `herdr-app status` shows no mod errors.
- A pane that prints PR links from two repos puts both PRs under its space within a few seconds of
  its turn ending, in the right columns; a link to a PR that doesn't exist shows nothing.
- A pane on a new branch is a Building card; a pane on a PR's branch shows on that PR's card.
- `cmd-k` swaps terminals and kanban; clicking a card focuses its agent and shows the terminals.
- With no agent working and CI settled, ↻'s tooltip shows no new processes and one request per
  five minutes.
- An agent that prints a PR link and exits leaves that PR on its space's board.
- On a Copilot asking for permission, Answer shows its question and choices; picking "No" sends
  down, down, Enter and the agent goes back to idle.
- Send CI failure on a PR with a failed Actions job shows the failing test and its error, and Send
  threads lists every unresolved thread with its link.
- Restarting the board with nothing in Needs you clears the Dock badge.
