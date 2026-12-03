// Orchestrator board: every space is one session; in it, every agent is a group with the PRs it
// coordinates, from opened to merged, in any repo. Views of one engine (engine.js): the side list
// (no props), the kanban (props { view: "kanban" }) and the send dialog (props { view: "send", ... }).
// Clicks go to an agent, open a PR, or hand it to Corgi's PR review when the layout has it. Buttons
// answer an agent or send it a round (a CI failure, review threads) after a preview you confirm.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea } from "gpui-base";
import { theme, run, exec, props, shared, settings, terminals, window, nextCommand, checking, openOverlay, closeOverlay, notify } from "herdr";
import { engine, tick, board, agentsBySpace, firstToHear, setScope, toggleKanban, kanbanShown, kanbanTarget, reviewAvailable, review, hide, unhide, toggleFold } from "./engine.js";
import { COLUMNS, LIST_ORDER, checksOf, openThreads, failing, agentName, waited } from "./model.js";
import { ciRound, threadsRound, readQuestion, sendText, pressKeys } from "./actions.js";
import { optionKeys } from "./rounds.js";

const ASSET = "mods/orchestrator-board";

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
    if (props()?.view === "send") return this.initSend(cx);
    this.kanban = props()?.view === "kanban";
    this.hovered = null;
    if (checking()) return;
    cx.timer.every(5000, (cx) => tick(cx));
    // Waiting times ("asks · 6m") move on by the minute, while the window shows.
    cx.timer.every(60000, (cx) => { if (window()?.visible !== false) cx.notify(); });
    tick(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        // Touching cx first ends a loop left over from an earlier build of this file (a hot reload),
        // instead of letting it swallow the command.
        cx.notify();
        if (c === "kanban") toggleKanban();
        else if (c === "refresh") tick(cx, true);
        else if (firstToHear(c)) this.command(c);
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

  // A PR: the pull-request mark in its state's color, repo #n, chips, title, branch, the agent working
  // on its branch if one is, and the buttons that send something. g: the agent group it's under.
  card(t, space, c, g) {
    const { pr } = c;
    const id = `${space.id}|${c.url}`;
    const hovered = this.hovered === id;
    const done = pr.state !== "OPEN";
    const chip = (text, color) => div().flex_none().text_color(color).child(text);
    const checks = { SUCCESS: ["✓", t.ansi2], FAILURE: ["✗", t.ansi1], ERROR: ["✗", t.ansi1], PENDING: ["●", t.ansi3], EXPECTED: ["●", t.ansi3] }[checksOf(pr)];
    const threads = done ? 0 : openThreads(pr);
    const state = pr.state === "MERGED" ? ["Merged", t.ansi5] : pr.state === "CLOSED" ? ["Closed", t.dim] : pr.isDraft ? ["Draft", t.dim] : null;
    const decision = done ? null
      : { APPROVED: ["Approved", t.ansi2], CHANGES_REQUESTED: ["Changes", t.ansi1], REVIEW_REQUIRED: ["Needs approval", t.dim] }[pr.reviewDecision] ?? null;
    const mark = pr.state === "MERGED" ? t.ansi5 : pr.state === "CLOSED" ? t.ansi1 : pr.isDraft ? t.dim : t.ansi2;
    const target = { url: c.url, pr, agent: g.agent };
    const action = (key, label, tip, fn) => div().id(`${key}-${id}`).flex_none().px(5).rounded(4).text_color(t.dim)
      .hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); this.hovered = null; fn(); cx.notify(); })
      .child(label);
    const sends = [];
    if (!done && failing(pr)) sends.push(["ci", "Send CI failure…", "The failing part of the CI log, to send to an agent"]);
    if (threads > 0) sends.push(["threads", `Send ${threads} thread${threads === 1 ? "" : "s"}…`, "The unresolved review comments, to send to an agent"]);
    return v_flex()
      .id(`card-${id}`)
      .flex_none()
      .px(9)
      .py(7)
      .gap(4)
      .rounded(8)
      .bg(t.surface)
      .border(1)
      .border_color(c.column === "needs" ? t.blocked : t.border)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(c.url)
      .on_hover((on, cx) => {
        if (on) this.hovered = id;
        else if (this.hovered === id) this.hovered = null;
        cx.notify();
      })
      .on_click(() => exec("open", [c.url]))
      .child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
        .child(svg(`${ASSET}/pull-request.svg`).size(12).flex_none().text_color(mark))
        .child(div().min_w(0).truncate().text_color(t.muted).child(`${c.url.split("/")[4]} #${pr.number}`))
        .child(div().flex_1())
        .when(Boolean(c.reason), (el) => el.child(chip(c.reason, t.blocked)))
        .when(Boolean(checks), (el) => el.child(chip(checks[0], checks[1])))
        .when(threads > 0, (el) => el.child(chip(`${threads} open`, t.blocked)))
        .when(Boolean(decision), (el) => el.child(chip(decision[0], decision[1])))
        .when(Boolean(state), (el) => el.child(chip(state[0], state[1])))
        .when(hovered && !done && reviewAvailable(), (el) => el.child(action("review", "Review", "Open in PR review", () => review(c.url))))
        .when(hovered, (el) => el.child(action("hide", "×", "Hide this PR from the board", () => hide(space.id, c.url)))))
      .child(div().min_w(0).truncate().text_size(12.5).text_color(done ? t.dim : t.foreground).child(pr.title))
      .child(h_flex().gap(5).items_center().text_size(11).text_color(t.dim)
        .when(Boolean(pr.headRefName), (el) => el
          .child(svg(`${ASSET}/git-branch.svg`).size(10).flex_none())
          .child(div().min_w(0).flex_1().truncate().child(pr.headRefName)))
        .when(!pr.headRefName, (el) => el.child(div().flex_1()))
        // An agent working on its branch (a fix round): who, and a click goes there.
        .when(Boolean(c.fixer), (el) => el.child(h_flex().id(`fixer-${id}`).flex_none().gap(4).items_center().px(4).rounded(4)
          .hover((s) => s.bg(t.raised)).tooltip(`${agentName(c.fixer)} is working on it`)
          .on_click((_e, cx) => { cx.stop_propagation(); this.open(space, { agent: c.fixer }); })
          .when(Boolean(icon(c.fixer.program, 11, t.foreground)), (e2) => e2.child(icon(c.fixer.program, 11, t.foreground)))
          .child(this.status(t, c.fixer.status)))))
      .when(sends.length > 0, (el) => el.child(h_flex().pt(2).gap(6).flex_wrap().children(sends.map(([kind, label, tip]) =>
        div().id(`${kind}-${id}`).flex_none().px(7).h(22).flex().items_center().rounded(5).border(1).border_color(t.input)
          .text_size(11).text_color(t.foreground).hover((s) => s.bg(t.raised)).tooltip(tip)
          .on_click((_e, cx) => { cx.stop_propagation(); this.openSend(kind, space, target); })
          .child(label)))));
  }

  // An agent's group header: its icon, name, status, Answer when it asks, how many PRs it has open.
  groupHeader(t, space, g) {
    const open = g.prs.filter((c) => c.pr.state === "OPEN").length;
    const pic = icon(g.program, 14, t.foreground);
    const asks = g.agent?.status === "blocked";
    return h_flex().id(`group-${space.id}-${g.id}`).flex_none().h(30).px(6).gap(7).items_center().rounded(7)
      .border(1).border_color(asks ? t.blocked : t.chrome + "00")
      .when(Boolean(g.agent?.focused), (el) => el.bg(t.selected))
      .when(Boolean(g.agent), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(`Go to ${g.name}`)
        .on_click(() => this.open(space, { agent: g.agent })))
      .when(Boolean(pic), (el) => el.child(pic))
      .when(g.id === "other", (el) => el.child(svg(`${ASSET}/pull-request.svg`).size(13).flex_none().text_color(t.dim)))
      .child(div().min_w(0).flex_1().truncate().text_size(12.5).font_medium()
        .text_color(g.ended || g.id === "other" ? t.muted : t.foreground).child(g.name))
      .when(g.ended, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child("ended")))
      .when(open > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(`${open} open`)))
      .when(!open, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(g.prs.length ? "no open PRs" : "no PRs")))
      // How long it has asked, worked or sat idle (when its state last changed).
      .when(Boolean(g.agent?.since), (el) => el.child(div().flex_none().text_size(10.5)
        .text_color(asks ? t.blocked : t.dim).tooltip(asks ? "Waiting for you" : g.agent.status === "working" ? "Working" : "Since its last change")
        .child(`${asks ? "asks · " : ""}${waited(g.agent.since)}`)))
      .when(asks, (el) => el.child(div().id(`ask-${space.id}-${g.id}`).flex_none().px(7).h(22).flex().items_center().rounded(5)
        .border(1).border_color(t.blocked).text_size(11).text_color(t.foreground).hover((s) => s.bg(t.raised))
        .tooltip("See what it asks and answer it")
        .on_click((_e, cx) => { cx.stop_propagation(); this.openSend("ask", space, { agent: g.agent }); })
        .child("Answer…")))
      .when(Boolean(g.agent), (el) => el.child(this.status(t, g.agent.status)));
  }

  // answer: the Answer dialog for the most urgent agent that asks something (the shown space first).
  // send:<ask|ci|threads>:<PR url>: that dialog for the PR's card.
  command(c) {
    const lanes = board().sort((a, b) => Number(b.space.active) - Number(a.space.active));
    if (c === "answer") {
      // The agent that has waited longest, anywhere.
      const asking = lanes.flatMap((l) => l.groups.filter((x) => x.agent?.status === "blocked").map((g) => ({ space: l.space, g })))
        .sort((a, b) => (a.g.agent.since ?? Infinity) - (b.g.agent.since ?? Infinity));
      if (asking.length) return this.openSend("ask", asking[0].space, { agent: asking[0].g.agent });
      notify({ title: "No agent is asking you anything", level: "info", timeout: 3000 });
      return;
    }
    const m = /^send:(ask|ci|threads):(https:\/\/github\.com\/.+)$/.exec(c);
    if (!m) return;
    for (const l of lanes) for (const g of l.groups) {
      const c = g.prs.find((x) => x.url === m[2]);
      if (c) return this.openSend(m[1], l.space, { url: c.url, pr: c.pr, agent: g.agent });
    }
    notify({ title: "That PR isn't on the board", body: m[2], level: "warning", timeout: 4000 });
  }

  // The send dialog: another copy of this mod, as an overlay.
  openSend(kind, space, c) {
    openOverlay({
      mod: "orchestrator-board", kind: "dialog", width: 780, height: kind === "ask" ? 640 : 600,
      props: { view: "send", kind, space: space.id, url: c.url, title: c.pr?.title ?? null, number: c.pr?.number ?? null, terminal: c.agent?.terminal ?? null },
    });
  }

  // --- The send dialog: gathers what to send, shows it editable, sends on Send. ---

  initSend(cx) {
    const p = props();
    this.s = { phase: "loading", error: null, tail: "", options: [], target: p.terminal ?? this.agents()[0]?.terminal ?? null };
    this.area = TextareaState.new({ value: "", placeholder: p.kind === "ask" ? "Type an answer" : "", rows: p.kind === "ask" ? 3 : 14 });
    this.area.on("change", (_e, cx) => cx.notify());
    if (checking()) return;
    this.load(cx);
  }

  // The agents of the dialog's space, the card's own first.
  agents() {
    const p = props();
    const list = (agentsBySpace().get(p.space) ?? []).filter((a) => a.status);
    return [...list.filter((a) => a.terminal === p.terminal), ...list.filter((a) => a.terminal !== p.terminal)];
  }

  load(cx) {
    const p = props();
    this.s.phase = "loading";
    this.s.error = null;
    cx.spawn(async (cx) => {
      try {
        if (p.kind === "ask") Object.assign(this.s, await readQuestion(this.s.target));
        else this.area.set_value(await (p.kind === "ci" ? ciRound(p.url) : threadsRound(p.url)));
        this.s.phase = "ready";
        this.area.focus();
      } catch (e) {
        this.s.phase = "error";
        this.s.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  done(text) {
    const target = this.agents().find((a) => a.terminal === this.s.target);
    notify({ title: `Sent to ${target ? agentName(target) : this.s.target}`, body: text, level: "success", timeout: 4000 });
    closeOverlay(props().overlay);
  }

  send(cx) {
    const text = this.area.value().trim();
    if (!text || !this.s.target || this.s.phase === "sending") return;
    this.s.phase = "sending";
    cx.spawn(async (cx) => {
      try {
        await sendText(this.s.target, text, props().kind === "ask");
        this.done(text.split("\n")[0].slice(0, 120));
      } catch (e) {
        this.s.phase = "error";
        this.s.error = String(e?.message ?? e);
        cx.notify();
      }
    });
    cx.notify();
  }

  pick(n, label, cx) {
    const keys = optionKeys(this.s.options, n);
    if (!keys || this.s.phase === "sending") return;
    this.s.phase = "sending";
    cx.spawn(async (cx) => {
      try {
        await pressKeys(this.s.target, keys);
        this.done(`${n}. ${label}`);
      } catch (e) {
        this.s.phase = "error";
        this.s.error = String(e?.message ?? e);
        cx.notify();
      }
    });
    cx.notify();
  }

  renderSend(t) {
    const p = props();
    const s = this.s;
    const mono = settings().font_family ?? "JetBrains Mono";
    const agents = this.agents();
    const target = agents.find((a) => a.terminal === s.target);
    const title = { ask: `Answer ${target ? agentName(target) : "the agent"}`, ci: "Send the CI failure", threads: "Send the review threads" }[p.kind];
    // What kind of ask it reported (permission, question, ...), and whether its screen shows the question.
    const kind = terminals().find((x) => x.address === s.target)?.report?.kind;
    const asks = kind ? `Asks for ${String(kind).replace(/_/g, " ")}` : "Asks you";
    const subject = p.number ? `${p.url.split("/")[4]} #${p.number}${p.title ? ` · ${p.title}` : ""}` : p.kind === "ask" ? asks : null;
    const cutOff = p.kind === "ask" && s.phase === "ready" && !s.options.length && s.tail.split("\n").length < 6;
    const btn = (id, text, primary, enabled, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium()
      .when(enabled, (el) => el.cursor_pointer().hover((st) => st.opacity(0.88)).on_click(action))
      .when(!enabled, (el) => el.opacity(0.45))
      .child(text);
    const canSend = s.phase === "ready" && Boolean(s.target) && Boolean(this.area.value().trim());
    return v_flex().id("send").size_full().min_h(0).p(18).gap(10).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(title))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .when(Boolean(subject), (el) => el.child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(subject)))
      // Who gets it: the card's agent, or another agent of the space for a round.
      .when(p.kind !== "ask", (el) => el.child(h_flex().gap(6).items_center().flex_wrap()
        .child(div().text_size(11.5).text_color(t.dim).child("To"))
        .children(agents.map((a) => h_flex().id(`to-${a.terminal}`).h(24).px(8).gap(5).items_center().rounded(6)
          .border(1).border_color(a.terminal === s.target ? t.accent : t.input).cursor_pointer()
          .hover((st) => st.bg(t.raised))
          .on_click((_e, cx) => { this.s.target = a.terminal; cx.notify(); })
          .when(Boolean(icon(a.program, 12, t.foreground)), (b) => b.child(icon(a.program, 12, t.foreground)))
          .child(div().text_size(11.5).child(agentName(a)))
          .child(this.status(t, a.status))))
        .when(!agents.length, (r) => r.child(div().text_size(11.5).text_color(t.blocked).child("No agent in this space to send it to.")))))
      // What it asks: the end of its screen, and its choices as buttons.
      .when(p.kind === "ask", (el) => el
        .child(v_flex().id("screen").flex_1().min_h(0).p(10).rounded(8).bg(t.background).border(1).border_color(t.border)
          .overflow_y_scrollbar().font_family(mono).text_size(11.5).text_color(t.muted)
          .children((s.tail || (s.phase === "loading" ? "Reading its screen…" : "")).split("\n").map((l) => div().child(l || " "))))
        .when(s.options.length > 0, (e2) => e2.child(h_flex().gap(6).flex_wrap()
          .children(s.options.map((o) => h_flex().id(`opt-${o.n}`).h(28).px(10).items_center().rounded(7)
            .border(1).border_color(o.selected ? t.accent : t.input).cursor_pointer().text_size(12)
            .hover((st) => st.bg(t.raised))
            .on_click((_e, cx) => this.pick(o.n, o.label, cx))
            .child(`${o.n}. ${o.label}`)))))
        .when(cutOff, (e2) => e2.child(div().text_size(11.5).text_color(t.muted)
          .child("Its pane may be too small to show the whole question. Go to the agent, or make its pane bigger and read again.")))
        .child(h_flex().gap(12)
          .child(div().id("reread").text_size(11).text_color(t.dim).cursor_pointer().hover((st) => st.text_color(t.foreground))
            .on_click((_e, cx) => this.load(cx)).child("Read the screen again"))
          .when(Boolean(target), (r) => r.child(div().id("goto").text_size(11).text_color(t.dim).cursor_pointer().hover((st) => st.text_color(t.foreground))
            .on_click(() => {
              closeOverlay(p.overlay);
              if (kanbanShown()) toggleKanban(false);
              run("space.select", { id: p.space });
              run("pane.focus", { pane: target.pane });
            }).child("Go to the agent")))))
      .child(Textarea.new(this.area).when(p.kind !== "ask", (e2) => e2.flex_1().min_h(0)).when(p.kind === "ask", (e2) => e2.h(76))
        .p(10).rounded(8).border_1().border_color(t.input).bg(t.background).font_family(mono).text_size(12).text_color(t.foreground))
      .when(s.phase === "loading" && p.kind !== "ask", (el) => el.child(div().text_size(11.5).text_color(t.dim).child(p.kind === "ci" ? "Fetching the failed checks and their logs…" : "Fetching the review threads…")))
      .when(Boolean(s.error), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(s.error)))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
          .child(target ? `Pasted into ${agentName(target)} and sent with Enter. Edit it first if you like.` : ""))
        .child(btn("send-cancel", "Cancel", false, true, () => closeOverlay(p.overlay)))
        .child(btn("send-go", s.phase === "sending" ? "Sending…" : "Send", true, canSend, (_e, cx) => this.send(cx))));
  }

  spaceHeader(t, s, folded) {
    const { space, groups } = s;
    const open = groups.reduce((n, g) => n + g.prs.filter((c) => c.pr.state === "OPEN").length, 0);
    return h_flex().id(`sp-${space.id}`).flex_none().h(28).px(4).gap(6).items_center().text_size(11.5).font_medium()
      .cursor_pointer().hover((st) => st.text_color(t.foreground))
      .on_click(() => toggleFold(space.id))
      .child(svg(`${ASSET}/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim))
      .child(div().min_w(0).truncate().text_color(space.active ? t.foreground : t.muted).child(space.name))
      .when(Boolean(space.machine), (el) => el.child(div().text_size(10).text_color(t.dim).child(space.machine)))
      .child(div().flex_1())
      .when(folded && groups.some((g) => g.agent?.status === "blocked"), (el) => el.child(div().text_size(10.5).text_color(t.blocked).child("asks you")))
      .when(open > 0, (el) => el.child(div().text_size(10.5).text_color(t.dim).child(`${open} open PR${open === 1 ? "" : "s"}`)));
  }

  // merged: how many merged or closed today to mention (the side list leaves them out; the kanban
  // shows them). The side list (list) leaves out the older ones too.
  notes(t, s, merged = 0, list = false) {
    const out = [];
    const note = (text) => div().px(6).text_size(11).text_color(t.dim).child(text);
    if (s.space.machine) out.push(note("PRs are only found for spaces on this computer."));
    if (merged) out.push(note(`${merged} merged or closed today`));
    if (s.older && !list) out.push(note(`${s.older} merged or closed before today`));
    if (s.hiddenCount) out.push(div().id(`unhide-${s.space.id}`).px(6).text_size(11).text_color(t.dim).cursor_pointer()
      .hover((st) => st.text_color(t.foreground)).on_click(() => unhide(s.space.id)).child(`${s.hiddenCount} hidden · show`));
    return out;
  }

  refreshButton(t) {
    const E = engine();
    const tip = E.error ? `GitHub: ${E.error}`
      : `${E.lastGithub ? `Checked ${ago(Date.now() - E.lastGithub)}` : "Not checked yet"}. Click to check now.\n`
        + `Since ${new Date(E.stats.since).toLocaleTimeString()}: ${E.stats.processes} processes, ${E.stats.requests} GitHub requests, ${E.stats.reads} terminal reads (${E.stats.viewReads} in Herdr's own view).`;
    return div().id("refresh").flex_none().px(4).text_size(11).text_color(E.error ? t.blocked : t.dim).cursor_pointer()
      .hover((s) => s.text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => tick(cx, true))
      .child(E.busySince ? "checking…" : E.error ? "GitHub ✗ ↻" : "↻");
  }

  sessions() {
    const folded = new Set(engine().state.folded);
    return board().filter((s) => s.groups.length || s.space.active).map((s) => ({ ...s, folded: folded.has(s.space.id) }));
  }

  // What needs you: agents that ask, and PRs in Needs you.
  needs(all) {
    return all.reduce((n, s) => n + s.groups.reduce((m, g) => m + (g.agent?.status === "blocked" ? 1 : 0) + g.prs.filter((c) => c.column === "needs").length, 0), 0);
  }

  renderList(t) {
    const all = this.sessions();
    const needs = this.needs(all);
    const rank = (c) => LIST_ORDER.indexOf(c.column);
    const items = [];
    for (const s of all) {
      items.push(this.spaceHeader(t, s, s.folded));
      if (s.folded) continue;
      // Only what's still in play: merged and closed PRs are on the kanban.
      let merged = 0;
      for (const g of s.groups) {
        const open = g.prs.filter((c) => c.column !== "done");
        merged += g.prs.length - open.length;
        // An ended agent, or Other PRs, with nothing open left: only on the kanban.
        if ((g.ended || g.id === "other") && !open.length) continue;
        items.push(this.groupHeader(t, s.space, g));
        // Its PRs, indented under it on a guide line.
        if (open.length) items.push(v_flex().flex_none().ml(13).pl(9).gap(6).border_l(1).border_color(t.border)
          .children(open.sort((a, b) => rank(a) - rank(b)).map((c) => this.card(t, s.space, c, g))));
      }
      if (!s.groups.length) items.push(div().px(6).text_size(11.5).text_color(t.dim).child("No agents or PRs yet."));
      items.push(...this.notes(t, s, merged, true));
    }
    // Bare: the layout's block gives the background and rounded corners (Herdr 0.1.19's sheet look).
    return v_flex().size_full().min_h(0).bg(t.background).text_size(13)
      .child(h_flex().px(12).h(40).flex_none().items_center().gap(8)
        .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Board"))
        .when(needs > 0, (el) => el.child(div().text_size(11).text_color(t.blocked).child(`${needs} need${needs === 1 ? "s" : ""} you`)))
        .child(div().flex_1())
        .when(Boolean(kanbanTarget()), (el) => el.child(div().id("to-kanban").flex_none().p(3).rounded(4).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Kanban (⌘K)")
          .on_click(() => toggleKanban())
          .child(svg(`${ASSET}/kanban.svg`).size(13))))
        .child(this.refreshButton(t)))
      .child(v_flex().id("board-list").flex_1().min_h(0).px(8).pb(8).gap(5).overflow_y_scrollbar().children(items));
  }

  // Spaces, each with a lane per agent: its header across, its PRs in the columns.
  renderKanban(t) {
    const scope = engine().state.scope;
    const all = this.sessions().filter((s) => scope !== "space" || s.space.active);
    const tab = (id, label) => div().id(`scope-${id}`).px(9).h(22).flex().items_center().rounded(5).text_size(11.5).cursor_pointer()
      .text_color(scope === id ? t.foreground : t.dim).when(scope === id, (el) => el.bg(t.selected))
      .hover((s) => s.text_color(t.foreground)).on_click(() => setScope(id)).child(label);
    const count = (col) => all.reduce((n, s) => n + s.groups.reduce((m, g) => m + g.prs.filter((c) => c.column === col).length, 0), 0);
    const GAP = 10;
    const head = h_flex().flex_none().gap(GAP).children(COLUMNS.map((col) =>
      h_flex().flex_1().min_w(0).gap(6).items_center().px(2).text_size(11.5).font_medium()
        .child(div().text_color(col.id === "needs" && count(col.id) ? t.blocked : t.muted).child(col.label))
        .child(div().text_color(t.dim).child(String(count(col.id))))));
    const lane = (s, g) => v_flex().id(`lane-${s.space.id}-${g.id}`).flex_none().gap(6)
      .child(this.groupHeader(t, s.space, g))
      .when(g.prs.length > 0, (el) => el.child(h_flex().gap(GAP).items_start().children(COLUMNS.map((col) =>
        v_flex().flex_1().min_w(0).gap(6).children(g.prs.filter((c) => c.column === col.id).map((c) => this.card(t, s.space, c, g)))))));
    const spacesEls = all.map((s) => v_flex().id(`space-${s.space.id}`).flex_none().gap(8).pb(10).border_b(1).border_color(t.border)
      .child(this.spaceHeader(t, s, s.folded))
      .when(!s.folded, (el) => el.children(s.groups.map((g) => lane(s, g))).children(this.notes(t, s))));
    return v_flex().size_full().min_h(0).bg(t.background).text_size(13).px(14).pb(10).gap(8)
      .child(h_flex().h(40).flex_none().items_center().gap(10)
        .child(div().text_size(13).font_medium().text_color(t.foreground).child("Board"))
        .child(h_flex().p(2).gap(2).rounded(7).border(1).border_color(t.border)
          .child(tab("all", "All sessions")).child(tab("space", "This space")))
        .when(scope === "all", (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`${all.length} session${all.length === 1 ? "" : "s"}`)))
        .child(div().flex_1())
        .child(this.refreshButton(t))
        .child(div().id("to-terminals").flex_none().px(8).h(24).rounded(6).flex().items_center().text_size(11.5).text_color(t.muted)
          .border(1).border_color(t.border).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Back to the terminals (⌘K)")
          .on_click(() => toggleKanban(false)).child("Terminals")))
      .child(head)
      .child(v_flex().id("lanes").flex_1().min_h(0).gap(10).overflow_y_scrollbar().children(spacesEls)
        .when(!all.length, (el) => el.child(div().text_size(12).text_color(t.dim).child("No sessions yet. Start agents in a space and their PRs show up here."))));
  }

  render() {
    shared("orchestrator-board.rev"); // the engine bumps it when its data changes
    const t = theme();
    if (props()?.view === "send") return this.renderSend(t);
    return this.kanban ? this.renderKanban(t) : this.renderList(t);
  }
}
