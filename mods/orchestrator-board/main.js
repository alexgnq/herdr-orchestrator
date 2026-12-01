// Orchestrator board: every space is one session; its cards are the changes its agents make, from
// first commit to merge, in any repo. Two views of one engine (engine.js): the side list
// (no props) and the kanban (props { view: "kanban" }). Read-only: clicks focus an agent, open a PR,
// or hand it to Corgi's PR review when the layout has it.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, run, exec, props, shared, nextCommand, checking } from "herdr";
import { engine, tick, board, toggleKanban, kanbanShown, kanbanTarget, reviewAvailable, review, hide, unhide, toggleFold } from "./engine.js";
import { COLUMNS, LIST_ORDER, checksOf, openThreads } from "./model.js";

const ASSET = "mods/orchestrator-board";

// Drops an agent's status glyph or spinner before its title ("⠋ Fixing", "[ ! ] Codex").
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[^\p{L}\p{N}\p{Ps}\p{Pi}~/])+/u, "").trim();
// A pane's name: the one it was given, else its title, else (a shell whose title is just its address) its folder.
const agentName = (p) => {
  const title = clean(p.title);
  return p.name || (title && title !== p.terminal ? title : null) || p.cwd?.split("/").filter(Boolean).pop() || p.program?.name || p.terminal;
};
const ago = (ms) => {
  const m = Math.floor(ms / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`;
};

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class OrchestratorBoard extends View {
  init(_props, cx) {
    this.kanban = props()?.view === "kanban";
    this.hovered = null;
    if (checking()) return;
    cx.timer.every(5000, (cx) => tick(cx));
    tick(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "kanban") toggleKanban();
        else if (c === "refresh") tick(cx, true);
      }
    });
  }

  status(t, s) {
    if (s === "working") return svg(`${ASSET}/spinner.svg`).size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (s === "blocked") return div().size(8).mx(2).flex_none().rounded(4).bg(t.blocked);
    if (s === "done") return div().size(7).mx(3).flex_none().rounded(4).bg(t.done);
    if (s === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none();
  }

  open(space, c) {
    if (c.agent) {
      if (kanbanShown()) toggleKanban(false);
      if (!space.active) run("space.select", { id: space.id });
      run("pane.focus", { pane: c.agent.pane });
    } else if (c.url) exec("open", [c.url]);
  }

  // One change: its PR (repo, number, CI, threads, review, state) and the agent on its branch.
  card(t, space, c) {
    const { pr, agent } = c;
    const id = `${space.id}|${c.id}`;
    const hovered = this.hovered === id;
    const done = pr && pr.state !== "OPEN";
    const chip = (text, color) => div().flex_none().text_color(color).child(text);
    const checks = { SUCCESS: ["✓", t.ansi2], FAILURE: ["✗", t.ansi1], ERROR: ["✗", t.ansi1], PENDING: ["●", t.ansi3], EXPECTED: ["●", t.ansi3] }[checksOf(pr)];
    const threads = pr && !done ? openThreads(pr) : 0;
    const state = !pr ? null : pr.state === "MERGED" ? ["Merged", t.ansi5] : pr.state === "CLOSED" ? ["Closed", t.dim] : pr.isDraft ? ["Draft", t.dim] : null;
    const decision = !pr || done ? null
      : { APPROVED: ["Approved", t.ansi2], CHANGES_REQUESTED: ["Changes", t.ansi1], REVIEW_REQUIRED: ["Needs approval", t.dim] }[pr.reviewDecision] ?? null;
    const action = (key, label, tip, fn) => div().id(`${key}-${id}`).flex_none().px(5).rounded(4).text_color(t.dim)
      .hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); this.hovered = null; fn(); cx.notify(); })
      .child(label);
    const pic = agent ? icon(agent.program, 13, t.foreground) : null;

    return v_flex()
      .id(`card-${id}`)
      .flex_none()
      .px(9)
      .py(7)
      .gap(3)
      .rounded(8)
      .bg(t.surface)
      .border(1)
      .border_color(c.column === "needs" ? t.blocked : agent?.focused ? t.accent : t.border)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(pr ? `${c.url}${c.by ? `\nSeen in terminal ${c.by}` : ""}` : "Focus this agent")
      .on_hover((on, cx) => {
        if (on) this.hovered = id;
        else if (this.hovered === id) this.hovered = null;
        cx.notify();
      })
      .on_click(() => this.open(space, c))
      .child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
        .when(Boolean(pr), (el) => el.child(div().id(`num-${id}`).min_w(0).truncate().hover((s) => s.text_color(t.accent))
          .on_click((_e, cx) => { cx.stop_propagation(); exec("open", [c.url]); })
          .child(`${c.url.split("/")[4]} #${pr.number}`)))
        .when(!pr, (el) => el.child(div().min_w(0).truncate().child("No PR yet")))
        .child(div().flex_1())
        .when(Boolean(c.reason), (el) => el.child(chip(c.reason, t.blocked)))
        .when(Boolean(checks), (el) => el.child(chip(checks[0], checks[1])))
        .when(threads > 0, (el) => el.child(chip(`${threads} open`, t.blocked)))
        .when(Boolean(decision), (el) => el.child(chip(decision[0], decision[1])))
        .when(Boolean(state), (el) => el.child(chip(state[0], state[1])))
        .when(hovered && Boolean(pr) && !done && reviewAvailable(), (el) => el.child(action("review", "Review", "Open in PR review", () => review(c.url))))
        .when(hovered && Boolean(pr), (el) => el.child(action("hide", "×", "Hide this PR from the board", () => hide(space.id, c.url)))))
      .child(div().min_w(0).truncate().text_size(12.5).text_color(done ? t.dim : t.foreground).child(pr?.title ?? agentName(agent)))
      .when(Boolean(agent), (el) => el.child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
        .when(Boolean(pic), (el) => el.child(pic))
        .when(Boolean(pr), (el) => el.child(div().min_w(0).max_w(110).truncate().text_color(t.muted).child(agentName(agent))))
        .when(Boolean(agent.branch), (el) => el
          .child(svg(`${ASSET}/git-branch.svg`).size(10).flex_none())
          .child(div().min_w(0).flex_1().truncate().child(agent.branch)))
        .when(!agent.branch, (el) => el.child(div().flex_1()))
        .child(this.status(t, agent.status))));
  }

  // An agent that isn't a card (an orchestrator on main): a small chip in its space's header.
  other(t, space, p) {
    const pic = icon(p.program, 12, t.foreground);
    return h_flex().id(`other-${p.pane}`).flex_none().gap(4).px(5).h(20).items_center().rounded(5)
      .hover((s) => s.bg(t.hover)).tooltip(agentName(p))
      .on_click((_e, cx) => { cx.stop_propagation(); this.open(space, { agent: p }); })
      .when(Boolean(pic), (el) => el.child(pic))
      .child(this.status(t, p.status));
  }

  spaceHeader(t, s, folded, extra) {
    const { space, cards, others } = s;
    const open = cards.filter((c) => c.pr?.state === "OPEN").length;
    return h_flex().id(`sp-${space.id}`).flex_none().h(28).px(4).gap(6).items_center().text_size(11.5).font_medium()
      .cursor_pointer().hover((st) => st.text_color(t.foreground))
      .on_click(() => toggleFold(space.id))
      .child(svg(`${ASSET}/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim))
      .child(div().min_w(0).truncate().text_color(space.active ? t.foreground : t.muted).child(space.name))
      .when(Boolean(space.machine), (el) => el.child(div().text_size(10).text_color(t.dim).child(space.machine)))
      .children(others.map((p) => this.other(t, space, p)))
      .child(div().flex_1())
      .when(open > 0, (el) => el.child(div().text_size(10.5).text_color(t.dim).child(`${open} open PR${open === 1 ? "" : "s"}`)))
      .when(Boolean(extra), (el) => el.child(extra));
  }

  notes(t, s) {
    const out = [];
    const note = (text) => div().px(6).text_size(11).text_color(t.dim).child(text);
    if (s.space.machine) out.push(note("PRs are only found for spaces on this computer."));
    if (s.older) out.push(note(`${s.older} merged or closed before today`));
    if (s.hiddenCount) out.push(div().id(`unhide-${s.space.id}`).px(6).text_size(11).text_color(t.dim).cursor_pointer()
      .hover((st) => st.text_color(t.foreground)).on_click(() => unhide(s.space.id)).child(`${s.hiddenCount} hidden · show`));
    return out;
  }

  refreshButton(t) {
    const E = engine();
    const tip = E.error ? `GitHub: ${E.error}`
      : `${E.lastGithub ? `Checked ${ago(Date.now() - E.lastGithub)}` : "Not checked yet"}. Click to check now.\n`
        + `Since ${new Date(E.stats.since).toLocaleTimeString()}: ${E.stats.processes} processes, ${E.stats.requests} GitHub requests, ${E.stats.reads} terminal reads.`;
    return div().id("refresh").flex_none().px(4).text_size(11).text_color(E.error ? t.blocked : t.dim).cursor_pointer()
      .hover((s) => s.text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => tick(cx, true))
      .child(E.busySince ? "checking…" : E.error ? "GitHub ✗ ↻" : "↻");
  }

  sessions() {
    const folded = new Set(engine().state.folded);
    return board().filter((s) => s.cards.length || s.others.length || s.space.active).map((s) => ({ ...s, folded: folded.has(s.space.id) }));
  }

  renderList(t) {
    const all = this.sessions();
    const needs = all.reduce((n, s) => n + s.cards.filter((c) => c.column === "needs").length, 0);
    const rank = (c) => LIST_ORDER.indexOf(c.column);
    const items = [];
    for (const s of all) {
      items.push(this.spaceHeader(t, s, s.folded));
      if (s.folded) continue;
      items.push(...[...s.cards].sort((a, b) => rank(a) - rank(b)).map((c) => this.card(t, s.space, c)));
      if (!s.cards.length && !s.others.length) items.push(div().px(6).text_size(11.5).text_color(t.dim).child("No agents or PRs yet."));
      items.push(...this.notes(t, s));
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).rounded(10).border(1).border_color(t.border).text_size(13)
      .child(h_flex().px(12).h(40).flex_none().items_center().gap(8)
        .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Board"))
        .when(needs > 0, (el) => el.child(div().text_size(11).text_color(t.blocked).child(`${needs} need${needs === 1 ? "s" : ""} you`)))
        .child(div().flex_1())
        .when(Boolean(kanbanTarget()), (el) => el.child(div().id("to-kanban").flex_none().p(3).rounded(4).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Kanban (⌘K)")
          .on_click(() => toggleKanban())
          .child(svg(`${ASSET}/kanban.svg`).size(13))))
        .child(this.refreshButton(t)))
      .child(v_flex().id("board-list").flex_1().min_h(0).px(8).pb(8).gap(6).overflow_y_scrollbar().children(items));
  }

  renderKanban(t) {
    const all = this.sessions();
    const count = (col) => all.reduce((n, s) => n + s.cards.filter((c) => c.column === col).length, 0);
    const GAP = 10;
    const head = h_flex().flex_none().gap(GAP).children(COLUMNS.map((col) =>
      h_flex().flex_1().min_w(0).gap(6).items_center().px(2).text_size(11.5).font_medium()
        .child(div().text_color(col.id === "needs" && count(col.id) ? t.blocked : t.muted).child(col.label))
        .child(div().text_color(t.dim).child(String(count(col.id))))));
    const lanes = all.map((s) => v_flex().id(`lane-${s.space.id}`).flex_none().gap(6).pb(8).border_b(1).border_color(t.border)
      .child(this.spaceHeader(t, s, s.folded))
      .when(!s.folded, (el) => el.child(h_flex().gap(GAP).items_start().children(COLUMNS.map((col) =>
        v_flex().flex_1().min_w(0).gap(6).children(s.cards.filter((c) => c.column === col.id).map((c) => this.card(t, s.space, c)))))))
      .when(!s.folded, (el) => el.children(this.notes(t, s))));
    return v_flex().size_full().min_h(0).bg(t.chrome).rounded(10).border(1).border_color(t.border).text_size(13).px(14).pb(10).gap(8)
      .child(h_flex().h(40).flex_none().items_center().gap(10)
        .child(div().text_size(13).font_medium().text_color(t.foreground).child("Board"))
        .child(div().text_size(11.5).text_color(t.dim).child(`${all.length} session${all.length === 1 ? "" : "s"}`))
        .child(div().flex_1())
        .child(this.refreshButton(t))
        .child(div().id("to-terminals").flex_none().px(8).h(24).rounded(6).flex().items_center().text_size(11.5).text_color(t.muted)
          .border(1).border_color(t.border).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Back to the terminals (⌘K)")
          .on_click(() => toggleKanban(false)).child("Terminals")))
      .child(head)
      .child(v_flex().id("lanes").flex_1().min_h(0).gap(10).overflow_y_scrollbar().children(lanes)
        .when(!all.length, (el) => el.child(div().text_size(12).text_color(t.dim).child("No sessions yet. Start agents in a space and their changes show up here."))));
  }

  render() {
    shared("orchestrator-board.rev"); // the engine bumps it when its data changes
    const t = theme();
    return this.kanban ? this.renderKanban(t) : this.renderList(t);
  }
}
