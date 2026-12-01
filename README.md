# Orchestrator for Herdr

A [Herdr](https://herdr.dev) layout for running several coding agents at once. Each space is one
session, and a board beside the terminals shows every change its agents make, in any repo, from
first commit to merge. Cards move by themselves; you never drag one.

![The kanban: Building, Needs you, In review, Ready and Merged](preview.png)

<sub>The picture is the real app with public pull requests.</sub>

| Column | A card is here when |
|---|---|
| **Building** | an agent works on a branch that has no PR yet |
| **Needs you** | its agent asks you something, or CI failed and no agent is fixing it |
| **In review** | the PR is a draft, CI runs, review threads are open, changes were requested, or its agent is working on it |
| **Ready** | CI is green, nothing is unresolved: your call to merge |
| **Merged** | merged or closed today |

## Install

You need the Herdr desktop app and the GitHub CLI (`gh`), logged in.

1. Clone this repo.
2. Copy `layouts/orchestrator.json`, `layouts/orchestrator.svg` and `mods/orchestrator-board/` into
   `~/.config/herdr-app/`, at the same paths.
3. Add `"cmd-k": "orchestrator-board.kanban"` to the `global` section of
   `~/.config/herdr-app/keys.json` (or pick another key).
4. Switch to it: `herdr-app do layout.switch '{"name":"orchestrator"}'`.

Or ask an agent running in Herdr to "add the layout from github.com/alexgnq/herdr-orchestrator":
Herdr's own instructions tell it how.

To use a `gh` account other than the active one, create `~/.config/herdr-app/orchestrator-board.json`:

```json
{ "githubUser": "your-login" }
```

## Use

- The **side board** lists each space's cards, the ones that need you first.
- **⌘K** swaps the terminals for the full-width **kanban**, one lane per space, and back.
- Click a card to go to its agent. Click `repo #n` to open the PR. Hover a card to hide it (×).
- You get a notification when a PR becomes ready to merge or its CI fails. Herdr itself already
  tells you when an agent asks something. The Dock badge counts the cards that need you.
- With [Corgi's PR review](https://github.com/saefty/herdr-corgi) in your layout, cards get a
  **Review** button that opens the PR there.

### How it finds the PRs

- **Links:** it looks for links like `github.com/owner/repo/pull/123` that any terminal in the space
  printed, for example when an agent says `READY <url>`.
- **Branches:** it also asks GitHub for the PR of every pane's branch, so give each agent its own
  worktree.
- **Which agent:** a PR's agent is the pane on its branch, not whoever printed the link. An
  orchestrator that prints every link doesn't take over its implementers' cards.

## What it costs

The board polls nothing it doesn't have to:

- **Terminals:** it reads a terminal only when its agent finishes a turn or changes status, which is
  when a new link can appear.
- **GitHub:** one request covers every PR and branch. It refreshes every 30 seconds while CI runs or
  an agent works on a PR, every 5 minutes once things settle, and not at all with no open PR or
  while the window is hidden.
- **Merged and closed PRs:** saved and never asked about again.
- **Token:** read from `gh` once and kept in memory only. It's never written anywhere.

Hover ↻ to see how many processes and requests it has used since it started.

## Limits

- GitHub only, for spaces on this computer. Spaces on other machines show their agents, not their PRs.
- A PR that no terminal printed and that isn't on a pane's branch doesn't show.
- The board only reads. It never comments on, merges or changes a PR.

## Develop

`node --test` runs the tests of the parts that don't need Herdr: finding links, the GitHub query and
the column rules. After changing the mod, `herdr-app check ~/.config/herdr-app/mods/orchestrator-board`.
[RECIPE.md](RECIPE.md) describes the whole thing for an agent that builds it from scratch.

## License

MIT
