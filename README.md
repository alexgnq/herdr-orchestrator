# Orchestrator for Herdr

A [Herdr](https://herdr.dev) layout for running several coding agents at once. Each space is one
session, and a board beside the terminals shows every change its agents make, in any repo, from
first commit to merge. Cards move by themselves; you never drag one.

![The kanban: Building, Needs you, In review, Ready and Merged](preview.png)

<sub>The picture is the real app with public pull requests.</sub>

| Column | A card is here when |
|---|---|
| **Building** | an agent works on a branch that has no PR yet |
| **Needs you** | its agent asks you something, or CI failed (not on a draft) and no agent is fixing it |
| **In review** | the PR is a draft, CI runs, review threads are open, it waits for approval or changes were requested, or its agent is working on it |
| **Ready** | CI is green, nothing is unresolved, and it's approved (or needs no approval): it can be merged |
| **Merged** | merged or closed today |

## Install

You need the Herdr desktop app and the GitHub CLI (`gh`), logged in.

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

- The **side board** lists each space's cards, the ones that need you first.
- **⌘K** swaps the terminals for the full-width **kanban**, one lane per space, and back. Its
  **All sessions / This space** switch shows every session or only the one you're in.
- Two kinds of card. A **PR card** is filled and starts with a pull-request mark in its state's
  color (green open, gray draft, purple merged, red closed), then `repo #n`, the title, its branch,
  and a row for every agent on that branch. A **session card** is an agent without a PR yet: no fill,
  led by the agent's own icon and name.
- Click a card or an agent row to go to the agent. Click `repo #n` to open the PR. Hover a PR card
  to hide it (×).

### Act from a card

Cards that need something get a button. Each opens a preview you can edit, and nothing is sent
until you press **Send**.

- **Answer…** when an agent asks you something. You see its question (the end of its screen, without
  the boxes) and its choices as buttons; click one, or type an answer. **⌘⇧K** opens it for the
  first agent that asks, in the shown space first.
- **Send CI failure…** when a PR's CI failed. It fetches the failed checks of the latest commit and
  the failing part of each job's log, and sends it to the PR's agent, or another agent you pick.
- **Send N threads…** when review threads are open. It sends every unresolved comment with its file,
  line and link, and asks the agent to fix each one or say why not, push, and reply READY.

A round never types into an agent that shows a dialog; an answer you typed does.
- You get a notification when a PR becomes ready to merge or its CI fails. Herdr itself already
  tells you when an agent asks something. The Dock badge counts the cards that need you.
- With [Corgi's PR review](https://github.com/saefty/herdr-corgi) in your layout, cards get a
  **Review** button that opens the PR there.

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
- **Which agent:** a PR's agent is the pane on its branch, not whoever printed the link. An
  orchestrator that prints every link doesn't take over its implementers' cards.

## What it costs

The board polls nothing it doesn't have to:

- **Terminals:** it reads a terminal only when its agent finishes a turn or changes status, which is
  when a new link can appear.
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
