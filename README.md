# Orchestrator for Herdr

A [Herdr](https://herdr.dev) layout for running several coding agents at once. Each space is one
session. A board beside the terminals shows every agent in it, and under each agent the pull requests
it coordinates, in any repo, from opened to merged. PRs move between stages by themselves; you never
drag one.

![The kanban: a lane per agent, its PRs in Needs you, In review, Ready and Merged](preview.png)

<sub>The picture is the real app with public pull requests.</sub>

| Column | A PR is here when |
|---|---|
| **Needs you** | CI failed (not on a draft) and no agent is working on it |
| **In review** | it's a draft, CI runs, review threads are open, it waits for approval or changes were requested, or an agent is working on its branch |
| **Ready** | CI is green, nothing is unresolved, and it's approved (or needs no approval): it can be merged |
| **Merged** | merged or closed today |

An agent that asks you something is marked on its own header, with an **Answer…** button.

## Install

You need the Herdr desktop app, 0.1.19 or newer, and the GitHub CLI (`gh`), logged in.

1. Clone this repo.
2. Copy `layouts/orchestrator.json`, `layouts/orchestrator.svg` and `mods/orchestrator-board/` into
   `~/.config/herdr-app/`, at the same paths.
3. Add the two keys from this repo's `keys.json` to the `global` section of
   `~/.config/herdr-app/keys.json`: `cmd-k` for the kanban and `cmd-shift-k` to answer the agent
   that waits on you (or pick other keys).
4. Switch to it: `herdr-app do layout.switch '{"name":"orchestrator"}'`.

Or ask an agent running in Herdr to "add the layout from github.com/alexgnq/herdr-orchestrator":
Herdr's own instructions tell it how.

To use a `gh` account other than the active one, create `~/.config/herdr-app/orchestrator-board.json`:

```json
{ "githubUser": "your-login" }
```

## Use

- It's Herdr's own look (0.1.19): the board is a rounded card beside the terminals. Settings ›
  Look has the layout's options: **Board** (show or hide), **Board width**, and Herdr's own pane
  gaps, sidebar button, space marks (color dots or letters) and helpers.
- The **side board** lists each space, each agent in it, and that agent's open PRs under it, the
  ones that need you first. An agent that asks you something comes first, with how long it has
  waited ("asks · 6m"); others show how long they've worked or sat idle. Merged and closed PRs are
  left out there (a line says how many merged today); the kanban shows them.
- **⌘K** swaps the terminals for the full-width **kanban**, and back: per space, a lane per agent
  with its PRs in the columns. Its **All sessions / This space** switch shows every session or only
  the one you're in.
- A PR card starts with a pull-request mark in its state's color (green open, gray draft, purple
  merged, red closed), then `repo #n`, the title and its branch. When an agent works on that branch
  (a fix round), its icon and status show at the end.
- Click an agent to go to it. Click a PR to open it. Hover a PR to hide it (×).
- An agent that has exited keeps its PRs under its last name, marked *ended*.
- The command palette (⌘⇧P) has **Board: kanban or terminals**, **Board: answer the agent that
  waited longest** and **Board: check PRs now**.

### Act from the board

PRs and agents that need something get a button. Each opens a preview you can edit, and nothing is sent
until you press **Send**.

- **Answer…** when an agent asks you something. You see its question (the end of its screen, without
  the boxes) and its choices as buttons; click one, or type an answer. **⌘⇧K** opens it for the
  agent that has waited longest.
- **Send CI failure…** when a PR's CI failed. It fetches the failed checks of the latest commit and
  the failing part of each job's log, and sends it to the agent the PR is under, or another you pick.
- **Send N threads…** when review threads are open. It sends every unresolved comment with its file,
  line and link, and asks the agent to fix each one or say why not, push, and reply READY.

A round never types into an agent that shows a dialog; an answer you typed does.

You get a notification when a PR becomes ready to merge or its CI fails. Herdr itself already tells
you when an agent asks something. The Dock badge counts the agents that ask and the PRs that need
you. With [Corgi's PR review](https://github.com/saefty/herdr-corgi) in your layout, PRs get a
**Review** button that opens them there.

### How it finds the PRs

- **Links and references:** it looks for links like `github.com/owner/repo/pull/123` that any
  terminal in the space printed, for example when an agent says `READY <url>`, and for the short
  references agents write, like `billing-api#467` or `octo/tools#12`. A short `repo#123` counts for
  the owners of the repos the space's agents work in. GitHub confirms each one; an issue or a word
  that only looks like a repo is dropped. A bare `#467` doesn't count: it doesn't say which repo.
- **When it reads:** when an agent finishes a turn, changes status or exits. Claude Code keeps no
  history that can be read back, only its screen, so while one works the board also reads its screen
  once a minute; otherwise a link could scroll away before the turn ends.
- **Branches:** it also asks GitHub for the PR of every pane's branch, so give each agent its own
  worktree.
- **Which agent:** a PR goes under the agent that created it. That's the terminal where
  `gh pr create` printed its link; else the agent in its own worktree on the PR's branch; else the
  agent that printed or named it first. So an implementer keeps its PR even when the
  orchestrator relays the link. A helper an agent started (`hc run`) counts as that agent. A PR
  found only by a branch in a folder several agents share goes under *Other PRs*.

## What it costs

The board polls nothing it doesn't have to:

- **Terminals:** it reads a terminal only when its agent finishes a turn or changes status, which is
  when a new link can appear. It reads from Herdr's own view of the terminal, inside the app, so
  no process starts; only a terminal Herdr shows nowhere is read with `hc`.
- **GitHub:** one request covers every PR and branch. It refreshes every 30 seconds while CI runs
  or an agent works on a PR, every 5 minutes once things settle, and not at all with nothing open
  or while the window is hidden. ↻ refreshes now.
- **Merged and closed PRs:** saved and never asked about again. A link to a PR that doesn't exist is
  dropped.
- **Token:** read from `gh` once and kept in memory only. It's never written anywhere.
- **Buttons:** they ask GitHub only when you click one.

Hover ↻ to see how many processes and requests it has used since it started.

## Limits

- GitHub only, for spaces on this computer. Spaces on other machines show their agents, not their PRs.
- A PR shows only when a terminal in the space printed its link or a pane is on its branch. PRs you
  made outside Herdr, or in a terminal closed before the board saw it, don't show.
- The board never comments on, merges or changes a PR. It only sends text and keys to your agents,
  after you press Send or pick a choice.

## Develop

`node --test` runs the tests of the parts that don't need Herdr: finding links, the GitHub query and
the column rules. After changing the mod, `herdr-app check ~/.config/herdr-app/mods/orchestrator-board`.
[RECIPE.md](RECIPE.md) describes the whole thing for an agent that builds it from scratch.

## License

MIT
