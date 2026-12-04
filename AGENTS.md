# AGENTS.md

The maintainer's guide to this repo: a Herdr layout (`layouts/orchestrator.json`) and its mod
(`mods/orchestrator-board/`). [RECIPE.md](RECIPE.md) is the spec: what the board shows and every
rule it follows. Keep it true with each change. [README.md](README.md) is for people installing it.

For any Herdr API you touch, read `~/.config/herdr-app/AGENTS.md`, `herdr.d.ts` and
`gpui-kit.d.ts`. Herdr rewrites them for each release, so they're the truth, not memory.

## Change loop

1. **Spec first.** Read the RECIPE sections about the behaviour you're changing. Done when you can
   name which of its lines change.
2. **Logic in the pure modules.** Anything that needs no Herdr call goes in `model.js` (groups,
   owners, columns), `github.js` (queries), `urls.js` (text to PR links) or `rounds.js` (messages,
   log excerpts, an agent's choices), with a test in `tests/`. Done when `node --test` is green.
3. **Install into Herdr.**
   ```sh
   rsync -a --delete --exclude gpui-kit.d.ts --exclude jsconfig.json \
     mods/orchestrator-board/ ~/.config/herdr-app/mods/orchestrator-board/
   cp layouts/orchestrator.json layouts/orchestrator.svg ~/.config/herdr-app/layouts/
   herdr-app check ~/.config/herdr-app/mods/orchestrator-board
   herdr-app do orchestrator-board.refresh   # twice: see "Hot reload" below
   herdr-app do orchestrator-board.refresh
   ```
   Done when the check passes and `herdr-app status` lists no error for the mod or the layout.
   A rejected layout keeps the last good one running and says why there.
4. **See it work.** Check the change on screen (see "Working beside the person") or in the board's
   state file. Done when you have seen the new behaviour itself, not only a passing check.
5. **Docs in the same commit.** Update RECIPE.md, and README.md when people see the change.
6. **Ship.** Run the private-name scan, commit, and push (see "Rules").

## Working beside the person

The person works in this Herdr window while you test, so everything you open lands in front of them.

- **Look read-only:** `herdr-app shot <file>`, crop to the board, and delete captures that show
  their terminals.
- **Open test panes off a pane you own:** `herdr-app do pane.split '{"pane":"<your pane>",...}'`.
  `terminal.open` and `space.new` open in the space that has focus, which is theirs.
- **Ask before you take over the screen:** switching layout, space or the kanban, opening a
  dialog, or typing into a terminal.
- **Use public material:** public PRs (for example in `cli/cli`) and throwaway worktrees and
  branches.
- **Clean up afterwards:** remove test panes, then their terminals (`hc rm`), worktrees and
  branches. Remove test PRs from `~/.config/herdr-app/orchestrator-board.state.json` and reload
  the mod. Done when `hc ls`, `git worktree list` and the state file are as you found them.

## Reference

- **State:** `~/.config/herdr-app/orchestrator-board.state.json` holds found PRs per space (`seen`,
  `creator`, `branch`), hidden ones, merged and closed PRs, rejected references, git remotes per
  folder, agents' last names, read bookmarks, folds, the kanban's scope and counters (`stats`:
  processes, requests, reads). The settings file `orchestrator-board.json` is optional:
  `{ "githubUser": "<login>" }`.
- **Hot reload:** saving `main.js` reloads every copy of the mod. The previous build's
  `nextCommand()` loop ends on the next command it gets. Send `refresh` twice after installing, so
  that command isn't one you need.
- **Read bookmarks:** each terminal is re-read only when its `READ_VERSION|turn|status` changes.
  Raise `READ_VERSION` in `engine.js` whenever reading learns to find more (a new kind of
  reference, a wider window). Otherwise terminals read before the change aren't read again until
  their agents' turns move.
- **Terminal text:** `viewText` reads Herdr's own view (`terminalRows`, in-process). It joins
  wrapped rows exactly and keeps Claude Code's history. `hc read` is only the fallback for a
  terminal Herdr has no view of.
- **GitHub:** the token comes from `gh auth token` once and lives only in memory; errors and the UI
  name the problem, never the token. The board reads GitHub. It sends text and keys to agents only
  after the person presses Send or picks a choice.

## Rules

- **Public repo, made-up names.** Tests and docs use names like `acme`, `octo`, `billing-api` and
  `example-corp`. Before every push, run the private-name scan in the maintainer's
  `~/.config/herdr-app/AGENTS.local.md`. Done when it finds nothing.
- **Commits:** conventional subjects (`feat:`, `fix:`), the same author as the earlier commits
  (`git log -1 --format='%an <%ae>'`, passed with `git -c user.name=… -c user.email=…`), and no
  tool or AI attribution.
- **Push** as the repo owner's GitHub account (`gh auth token --user <owner>` as `GH_TOKEN`). The
  active `gh` account may be a different one. Pushing to `main` is the release: herdr.dev lists the
  repo through its `herdr-layout` topic.

## Decisions

Each one was the person's call; keep them unless they change it.

- **A session is a space.** Its PRs are the ones its terminals printed or named, and those on its
  agents' branches. Searching every PR the person authored (`author:@me`) was tried and rejected:
  it lists their whole GitHub, not the session.
- **A PR belongs to the agent that created it:** the terminal where `gh pr create` printed it, else
  the one agent alone in its worktree on the PR's branch, else the first terminal to name it.
  Grouping under the orchestrator that relays links was tried and rejected: everything lands under
  one agent, which says nothing the space doesn't.
- **No reading agents' transcripts** (`~/.claude/projects` and the like). The person chose terminal
  output and short references instead.
- **The side list shows what's in play:** open PRs, agents first when they ask. Merged and closed
  PRs are on the kanban.
- **Corgi's PR review** (github.com/saefty/herdr-corgi) is an optional integration and is never
  bundled.

## Open items

- `preview.png` still shows the board from before Herdr 0.1.19. Recapture it, plus the Answer and
  Send CI failure dialogs, from a demo space with public PRs only, while the person lends the
  window.
- Not yet tried by a real click: the Send button, Review (needs Corgi), notifications when a PR
  changes column, and the palette entries.
- Proposed, not built: "Show in terminal" (jump to and select where an agent named a PR); a
  Shipping step after merge (runs and release bots); starting a change from the board.
