import assert from "node:assert/strict";
import test from "node:test";
import { buildPendingContext } from "../src/modules/ask/context.js";
import {
  ASK_COPY_FEEDBACK_MS,
  ASK_TRIGGERS,
  askSuffixOf,
  askTriggerOf,
  canFollowUp,
  createAskActions,
  createAskUi,
  createAskView,
  detailKeyAction,
  displayReasoning,
  isEditableTarget,
  reasoningSummary,
  statusLabelKey,
} from "../src/modules/ask/logic.js";

const t = (key, vars) => {
  if (vars === undefined) return key;
  if (typeof vars.question === "string") return `${key}:${vars.question}`;
  if (typeof vars.count === "number") return `${key}:${vars.count}`;
  return key;
};

/** A keydown shape carrying only the fields the helper reads. */
function press(overrides = {}) {
  return {
    key: "q",
    repeat: false,
    isComposing: false,
    keyCode: 81,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...overrides,
  };
}

/** Everything a finished record allows; individual tests take one away. */
function keyState(overrides = {}) {
  return {
    isEditable: false,
    isRunning: false,
    canCopy: true,
    canRegenerate: true,
    canFork: true,
    canFollowUp: true,
    canReset: true,
    isForking: false,
    ...overrides,
  };
}

function record(id, overrides = {}) {
  return {
    id,
    sessionId: "s1",
    question: "question",
    answer: "",
    reasoning: "",
    model: "",
    usage: null,
    status: "done",
    error: null,
    atSeq: 0,
    startedAt: 0,
    includeAttachments: true,
    ...overrides,
  };
}

/** Minimal store double: the view only reads records and calls a few actions. */
function fakeStore(initial = [], options = {}) {
  const records = new Map(initial.map((item) => [item.id, item]));
  const store = {
    calls: [],
    appended: [],
    aborted: [],
    stopped: [],
    regenerated: [],
    resets: [],
    asked: [],
    records,
    subscribe() {
      return () => {};
    },
    ensureSession(sessionId) {
      store.asked.push(sessionId);
    },
    runningCount(sessionId) {
      return [...records.values()].filter(
        (item) => item.sessionId === sessionId && item.status === "running",
      ).length;
    },
    canAsk() {
      return options.canAsk !== false;
    },
    caps() {
      return options.caps ?? { maxConcurrent: 10, maxPerSession: 3 };
    },
    entriesOf(sessionId) {
      return [...records.values()].filter((item) => item.sessionId === sessionId);
    },
    find(id) {
      return records.get(id) ?? null;
    },
    ask(sessionId, question, context) {
      const created = record(`r${records.size + 1}`, {
        sessionId,
        question,
        status: "running",
      });
      records.set(created.id, created);
      store.calls.push({ sessionId, question, context });
      return created;
    },
    append(sessionId, id, question, context) {
      const current = records.get(id);
      if (current === null || current === undefined) return null;
      const previous = {
        ...current,
        // The settled turn keeps the fields the transcript renders.
        history: [],
      };
      const created = {
        ...current,
        question,
        answer: "",
        reasoning: "",
        status: "running",
        startedAt: 1,
        finishedAt: null,
        history: [...(current.history ?? []), previous],
      };
      records.set(id, created);
      store.appended.push({ sessionId, id, question, context });
      return created;
    },
    abortSession(sessionId) {
      store.aborted.push(sessionId);
    },
    stop(sessionId, id) {
      store.stopped.push({ sessionId, id });
      return true;
    },
    regenerate(sessionId, id) {
      store.regenerated.push({ sessionId, id });
      return true;
    },
    reset(sessionId, id) {
      store.resets.push({ sessionId, id });
      const current = records.get(id);
      if (current !== null && current !== undefined) {
        const first =
          Array.isArray(current.history) && current.history[0]?.question
            ? current.history[0].question
            : current.question;
        records.set(id, { ...current, question: first, history: [] });
      }
      return true;
    },
  };
  return store;
}

function panelOf(overrides = {}) {
  return {
    currentSessionId: "s1",
    pending: null,
    now: 0,
    query: "",
    notifications: 0,
    queries: [],
    queryOptions: [],
    errors: [],
    closed: [],
    notify() {
      this.notifications += 1;
    },
    setQuery(query, options) {
      this.queries.push(query);
      this.queryOptions.push(options ?? null);
    },
    setError(text) {
      this.errors.push(text);
    },
    close(options) {
      this.closed.push(options ?? true);
    },
    ...overrides,
  };
}

function actionSpy() {
  const calls = [];
  return {
    calls,
    copy: (item) => calls.push(`copy:${item.id}`),
    stop: (item) => calls.push(`stop:${item.id}`),
    regenerate: (item) => calls.push(`regenerate:${item.id}`),
    fork: (item) => calls.push(`fork:${item.id}`),
    followUp: (item) => calls.push(`followUp:${item.id}`),
    reset: (item) => calls.push(`reset:${item.id}`),
  };
}

function fakeTimer() {
  let callback = null;
  return {
    setTimer(fn) {
      callback = fn;
      return 1;
    },
    clearTimer() {
      callback = null;
    },
    fire() {
      const next = callback;
      callback = null;
      next?.();
    },
    pending() {
      return callback !== null;
    },
  };
}

function askViewOf({ store = fakeStore(), ui = createAskUi(fakeTimer()), actions = actionSpy() } = {}) {
  return { store, ui, actions, view: createAskView({ api: { t }, store, ui, actions }) };
}

/**
 * The letter actions keep their eligibility rules. Esc is the only exit and
 * never reaches this map, and `i` is no longer an action.
 */

test("i is no longer a detail action", () => {
  assert.equal(detailKeyAction(press({ key: "i" }), keyState()), null);
  assert.equal(detailKeyAction(press({ key: "I" }), keyState()), null);
  // The locked question field is a text surface too, but there is no action
  // to suppress there for this key.
  assert.equal(detailKeyAction(press({ key: "i" }), keyState({ isEditable: true })), null);
});

test("Backspace is no longer a back key", () => {
  assert.equal(detailKeyAction(press({ key: "Backspace", keyCode: 8 }), keyState()), null);
});

test("the letter actions keep their eligibility rules", () => {
  assert.equal(detailKeyAction(press({ key: "s" }), keyState({ isRunning: true })), "stop");
  assert.equal(detailKeyAction(press({ key: "s" }), keyState()), null);
  assert.equal(detailKeyAction(press({ key: "c" }), keyState()), "copy");
  assert.equal(detailKeyAction(press({ key: "c" }), keyState({ canCopy: false })), null);
  assert.equal(detailKeyAction(press({ key: "x" }), keyState()), "regenerate");
  assert.equal(detailKeyAction(press({ key: "x" }), keyState({ canRegenerate: false })), null);
  assert.equal(detailKeyAction(press({ key: "r" }), keyState()), "reset");
  assert.equal(detailKeyAction(press({ key: "r" }), keyState({ canReset: false })), null);
  assert.equal(detailKeyAction(press({ key: "f" }), keyState()), "fork");
  assert.equal(detailKeyAction(press({ key: "f" }), keyState({ canFork: false })), null);
  assert.equal(detailKeyAction(press({ key: "f" }), keyState({ isForking: true })), null);
  assert.equal(detailKeyAction(press({ key: "a" }), keyState()), "followUp");
  assert.equal(detailKeyAction(press({ key: "a" }), keyState({ canFollowUp: false })), null);
});

test("the locked input keeps the action letters as letters", () => {
  const locked = keyState({ isEditable: true, isRunning: true });
  for (const key of ["c", "r", "f", "s", "a", "x", "i"]) {
    assert.equal(detailKeyAction(press({ key }), locked), null);
  }
});

test("a held, composing, or chorded key belongs to the browser", () => {
  assert.equal(detailKeyAction(press({ repeat: true }), keyState()), null);
  assert.equal(detailKeyAction(press({ isComposing: true }), keyState()), null);
  assert.equal(detailKeyAction(press({ keyCode: 229 }), keyState()), null);
  assert.equal(detailKeyAction(press({ ctrlKey: true }), keyState()), null);
  assert.equal(detailKeyAction(press({ metaKey: true }), keyState()), null);
  assert.equal(detailKeyAction(press({ altKey: true }), keyState()), null);
});

test("unknown keys and malformed input are ignored", () => {
  assert.equal(detailKeyAction(press({ key: "z" }), keyState()), null);
  assert.equal(detailKeyAction(press({ key: "Enter" }), keyState()), null);
  assert.equal(detailKeyAction(null, keyState()), null);
  assert.equal(detailKeyAction(press(), null), null);
});

test("an editable target is the input, a contenteditable, or a select", () => {
  assert.equal(isEditableTarget(null), false);
  assert.equal(isEditableTarget("input"), false);
  assert.equal(isEditableTarget({ isContentEditable: true }), true);
  assert.equal(isEditableTarget({ closest: () => ({}) }), true);
  assert.equal(isEditableTarget({ closest: () => null }), false);
  assert.equal(isEditableTarget({ closest: 3 }), false);
});

// The list view.

test("the record helpers name the three states that need a badge", () => {
  assert.equal(statusLabelKey(record("r1", { status: "running" })), "askStatusRunning");
  assert.equal(statusLabelKey(record("r2", { status: "aborted" })), "askStatusAborted");
  assert.equal(statusLabelKey(record("r3", { status: "error" })), "askStatusError");
  assert.equal(statusLabelKey(record("r4", { status: "done" })), null);
});

test("without a current session there is nothing to ask", () => {
  const { view } = askViewOf();
  const panel = panelOf({ currentSessionId: null });

  const list = view.view({ text: "" }, panel);
  assert.equal(list.rows.length, 0);
  assert.equal(list.emptyText, "askNoSession");
  assert.equal(list.count, "countAsk:0");

  const typed = view.view({ text: "hello" }, panel);
  assert.equal(typed.rows.length, 0);
  assert.equal(typed.emptyText, "askNoSession");
  // With no row there is no Enter target, so only the close hint remains.
  assert.deepEqual(typed.hints, [{ keys: ["Esc"], label: "hintClose" }]);
});

test("an empty list explains itself and counts the records", () => {
  const { view } = askViewOf();
  const result = view.view({ text: "" }, panelOf());
  assert.equal(result.emptyText, "emptyAsk");
  assert.equal(result.count, "countAsk:0");
  assert.equal(result.placeholder, "placeholderAsk");
  assert.equal(result.searchAria, "searchAriaAsk");
  assert.equal(result.listLabel, "listLabelAsk");
  assert.equal(result.note, null);
});

test("the trigger set is every spelling whose NFKC form is a question mark", () => {
  assert.deepEqual(ASK_TRIGGERS, ["?", "？", "﹖", "︖"]);
  for (const trigger of ASK_TRIGGERS) {
    assert.equal(trigger.normalize("NFKC"), "?");
  }
  assert.equal(askTriggerOf("？why"), "？");
  assert.equal(askTriggerOf("︖why"), "︖");
  // The leading mark is a prefix; the trailing spelling has its own helper.
  assert.equal(askTriggerOf("why？"), null);
  assert.equal(askTriggerOf(""), null);
  assert.equal(askTriggerOf(null), null);

  assert.equal(askSuffixOf("why？"), "？");
  assert.equal(askSuffixOf("why﹖"), "﹖");
  // Only the last character counts, and a suffix is not an infix.
  assert.equal(askSuffixOf("why? "), null);
  assert.equal(askSuffixOf("?why"), null);
  assert.equal(askSuffixOf(""), null);
  assert.equal(askSuffixOf(null), null);
});

test("?text puts the ask row first and sends the whole text", () => {
  const store = fakeStore();
  const { view } = askViewOf({ store });
  const panel = panelOf();
  const result = view.view({ text: "  hello world  " }, panel);

  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].key, "a:q");
  assert.equal(result.rows[0].title, "askRow:hello world");
  assert.equal(result.rows[0].action, undefined);
  assert.deepEqual(result.hints, [
    { keys: ["Enter"], label: "hintAskConfirm" },
    { keys: ["Esc"], label: "hintClose" },
  ]);

  result.rows[0].run();
  assert.equal(store.calls.length, 1);
  assert.equal(store.calls[0].sessionId, "s1");
  assert.equal(store.calls[0].question, "hello world");
  assert.equal(store.calls[0].context, "");
  assert.deepEqual(panel.queries, ["?hello world"]);
  assert.ok(panel.notifications > 0);

  const detail = view.view({ text: "hello world" }, panel);
  assert.deepEqual(detail.content, { kind: "ask", props: { id: "r1", followUp: false } });
});

test("a question asked with a compatibility mark keeps that mark", () => {
  const store = fakeStore();
  const { view } = askViewOf({ store });
  const panel = panelOf({ query: "？hello" });
  const result = view.view({ text: "hello" }, panel);

  result.rows[0].run();
  assert.deepEqual(panel.queries, ["？hello"]);
  // The stored question never carries the mode prefix; the query keeps the mark.
  assert.equal(store.calls[0].question, "hello");
});

test("a question asked with a trailing mark keeps it at the end", () => {
  const store = fakeStore();
  const { view } = askViewOf({ store });
  const panel = panelOf({ query: "hello？" });
  const result = view.view({ text: "hello" }, panel);

  result.rows[0].run();
  assert.deepEqual(panel.queries, ["hello？"]);
  // The stored question never carries the mode mark; the suffix stays where
  // the user typed it, not rewritten into a leading halfwidth mark.
  assert.equal(store.calls[0].question, "hello");

  const detail = view.view({ text: "hello" }, panel);
  assert.deepEqual(detail.content, { kind: "ask", props: { id: "r1", followUp: false } });
});

test("opening a history row from a suffix query keeps the mark at the end", () => {
  const store = fakeStore([record("r1", { question: "why?" })]);
  const { view } = askViewOf({ store });
  const panel = panelOf({ query: "hello?" });
  const list = view.view({ text: "hello" }, panel);

  list.rows[1].run();
  // The last question mark is the mode mark; the one in the record stays text.
  assert.deepEqual(panel.queries, ["why??"]);
});

test("a leading mark wins over a trailing one when rebuilding the query", () => {
  const store = fakeStore([record("r1", { question: "why?" })]);
  const { view } = askViewOf({ store });
  const panel = panelOf({ query: "?hello?" });
  const list = view.view({ text: "hello?" }, panel);

  list.rows[1].run();
  assert.deepEqual(panel.queries, ["?why?"]);
});

test("the ask row carries the pending interaction as read-only background", () => {
  const store = fakeStore();
  const { view } = askViewOf({ store });
  const panel = panelOf({ pending: { kind: "approval", toolName: "Bash", reason: "needs it" } });
  const result = view.view({ text: "why" }, panel);
  result.rows[0].run();

  assert.match(store.calls[0].context, /^Pending interaction: approval/u);
  assert.match(store.calls[0].context, /Tool: Bash/u);
  assert.match(store.calls[0].context, /Reason: needs it/u);
});

test("records list newest first, each with its state", () => {
  const store = fakeStore([
    record("r2", { question: "newer", status: "running", startedAt: 5000 }),
    record("r1", { question: "older", status: "aborted", startedAt: 0 }),
  ]);
  const { view } = askViewOf({ store });
  const result = view.view({ text: "" }, panelOf({ now: 10_000 }));

  assert.deepEqual(
    result.rows.map((row) => row.key),
    ["a:h:r2", "a:h:r1"],
  );
  assert.equal(result.rows[0].badge, "askStatusRunning");
  assert.equal(result.rows[0].meta[0].text, "time.justNow");
  assert.equal(result.rows[1].badge, "askStatusAborted");
  assert.equal(result.count, "countAsk:2");
  assert.deepEqual(result.hints, [
    { keys: ["Enter"], label: "hintAskConfirm" },
    { keys: ["Esc"], label: "hintClose" },
  ]);

  // A finished answer is the normal case and earns no badge.
  const doneStore = fakeStore([record("r9", { status: "done" })]);
  const done = askViewOf({ store: doneStore }).view.view({ text: "" }, panelOf());
  assert.equal(done.rows[0].badge, null);
});

test("a running record keeps the ask row available below the cap", () => {
  const store = fakeStore([record("r1", { question: "old", status: "running" })]);
  const { view } = askViewOf({ store });
  const panel = panelOf();

  const typed = view.view({ text: "new" }, panel);
  assert.equal(typed.rows[0].key, "a:q");
  assert.equal(typeof typed.rows[0].run, "function");
  assert.equal(typed.rows[0].meta[0].text, "askBusy");

  const empty = view.view({ text: "" }, panel);
  assert.equal(empty.note, "askRunningNote:1");
});

test("the ask row is disabled and names the limit at the concurrency cap", () => {
  const store = fakeStore([record("r1", { question: "old", status: "running" })], {
    canAsk: false,
  });
  const { view } = askViewOf({ store });
  const typed = view.view({ text: "new" }, panelOf());
  assert.equal(typed.rows[0].key, "a:q");
  assert.equal(typed.rows[0].run, undefined);
  assert.equal(typed.rows[0].meta[0].text, "askAtCap");

  // Without a history row the cap row is the only one, and Enter has nothing
  // to confirm, so the hint does not promise an action.
  const cappedEmpty = askViewOf({ store: fakeStore([], { canAsk: false }) }).view;
  assert.deepEqual(cappedEmpty.view({ text: "new" }, panelOf()).hints, [
    { keys: ["Esc"], label: "hintClose" },
  ]);
});

test("a history row opens the detail, and Esc returns to the record", () => {
  const store = fakeStore([record("r1", { question: "why?" })]);
  const { view } = askViewOf({ store });
  const panel = panelOf();
  const list = view.view({ text: "why?" }, panel);

  // The ask row comes first; the history row below it opens the detail.
  list.rows[1].run();
  assert.deepEqual(panel.queries, ["?why?"]);
  assert.equal(panel.notifications, 1);

  const detail = view.view({ text: "why?" }, panel);
  assert.deepEqual(detail.content, { kind: "ask", props: { id: "r1", followUp: false } });
  assert.deepEqual(detail.footer, { kind: "ask", props: { id: "r1", followUp: false } });
  assert.equal(detail.inputLocked, true);
  // Esc is the only exit; the detail no longer declares the click hook.
  assert.equal(detail.back, undefined);
  assert.deepEqual(detail.rows, []);
  assert.deepEqual(detail.hints, []);
  assert.equal(detail.count, "");
  assert.equal(detail.placeholder, "placeholderAsk");

  assert.equal(detail.keydown(press({ key: "Escape", keyCode: 27 }), panel), true);
  // The question is already in the record, so the input drops back to the
  // trigger alone and the record stays selected for the next Enter.
  assert.deepEqual(panel.queries.at(-1), "?");
  assert.deepEqual(panel.queryOptions.at(-1), { selectedKey: "a:h:r1" });
  const back = view.view({ text: "" }, panel);
  assert.equal(back.content, undefined);
  assert.equal(back.footer, undefined);
  // The view only sets the lock on the detail; the shell's validator fills the
  // list default.
  assert.equal(back.inputLocked, undefined);
  assert.equal(back.rows[0].key, "a:h:r1");
});

test("the detail offers no click-to-leave hook", () => {
  const store = fakeStore([record("r1", { question: "why?" })]);
  const { view } = askViewOf({ store });
  const panel = panelOf();
  const list = view.view({ text: "why?" }, panel);
  // A plain list has nothing to leave, and the detail leaves only through Esc,
  // so neither declares the shell's back hook.
  assert.equal(list.back, undefined);

  list.rows[1].run();
  const detail = view.view({ text: "why?" }, panel);
  assert.equal(detail.back, undefined);
});

test("opening a history row keeps the trigger the input carries", () => {
  const store = fakeStore([record("r1", { question: "why?" })]);
  const { view } = askViewOf({ store });
  const panel = panelOf({ query: "︖current" });
  const list = view.view({ text: "current" }, panel);

  list.rows[1].run();
  assert.deepEqual(panel.queries, ["︖why?"]);
});

test("a detail whose record disappeared falls back to the list", () => {
  const store = fakeStore([record("r1", { question: "why?" })]);
  const { view } = askViewOf({ store });
  const panel = panelOf();
  view.view({ text: "why?" }, panel);
  view.view({ text: "why?" }, panel).rows[1].run();
  assert.equal(typeof view.view({ text: "why?" }, panel).content, "object");

  store.records.delete("r1");
  const result = view.view({ text: "why?" }, panel);
  assert.equal(result.content, undefined);
  assert.equal(result.footer, undefined);
  assert.equal(result.rows[0].key, "a:q");
});

test("the detail keydown routes letters and reads the live record", () => {
  const running = fakeStore([record("r1", { question: "q", status: "running", answer: "part" })]);
  const stopSpy = actionSpy();
  const stopView = askViewOf({ store: running, actions: stopSpy }).view;
  const panel = panelOf();
  stopView.view({ text: "" }, panel).rows[0].run();
  let detail = stopView.view({ text: "" }, panel);
  assert.equal(detail.keydown(press({ key: "s" }), panel), true);
  assert.deepEqual(stopSpy.calls, ["stop:r1"]);

  const done = fakeStore([record("r2", { question: "q", answer: "answer" })]);
  const doneSpy = actionSpy();
  const ui = createAskUi(fakeTimer());
  const doneView = askViewOf({ store: done, ui, actions: doneSpy }).view;
  doneView.view({ text: "" }, panelOf()).rows[0].run();
  detail = doneView.view({ text: "" }, panelOf());
  assert.equal(detail.keydown(press({ key: "c" }), panelOf()), true);
  assert.deepEqual(doneSpy.calls, ["copy:r2"]);
  detail = doneView.view({ text: "" }, panelOf());
  assert.equal(detail.keydown(press({ key: "x" }), panelOf()), true);
  detail = doneView.view({ text: "" }, panelOf());
  assert.equal(detail.keydown(press({ key: "f" }), panelOf()), true);
  assert.deepEqual(doneSpy.calls, ["copy:r2", "regenerate:r2", "fork:r2"]);

  // A fork already in flight refuses the second press.
  ui.setForking(true);
  detail = doneView.view({ text: "" }, panelOf());
  assert.equal(detail.keydown(press({ key: "f" }), panelOf()), false);

  // The locked input keeps C/R/F/S/I as letters.
  const editable = { isContentEditable: false, closest: () => ({}) };
  detail = doneView.view({ text: "" }, panelOf());
  for (const key of ["c", "r", "f", "s", "i"]) {
    assert.equal(detail.keydown(press({ key, target: editable }), panelOf()), false);
  }
});

test("a settled answer offers the follow-up key", () => {
  const store = fakeStore([
    record("r1", { question: "why?", answer: "because", status: "done" }),
  ]);
  const actions = actionSpy();
  const { view } = askViewOf({ store, actions });
  const panel = panelOf({ query: "?why?" });
  view.view({ text: "" }, panel).rows[0].run();
  const detail = view.view({ text: "" }, panel);
  assert.equal(detail.keydown(press({ key: "a" }), panel), true);
  assert.deepEqual(actions.calls, ["followUp:r1"]);
});

test("the follow-up mode unlocks the input and sends on Enter", () => {
  const store = fakeStore([
    record("r1", { question: "why?", answer: "because", status: "done" }),
  ]);
  const panel = panelOf({ query: "?why?" });
  const { view } = askViewOf({ store });
  view.view({ text: "" }, panel).rows[0].run();
  view.followUp(store.find("r1"), panel);
  assert.deepEqual(panel.queries.at(-1), "? ");
  // The view asks for the caret explicitly; the shell does not infer it from
  // the content view's lock flag.
  assert.deepEqual(panel.queryOptions.at(-1), { caret: "end" });

  const following = view.view({ text: "" }, panel);
  assert.equal(following.inputLocked, false);
  assert.equal(following.placeholder, "placeholderFollowUp");
  assert.deepEqual(following.content, { kind: "ask", props: { id: "r1", followUp: true } });
  assert.deepEqual(following.footer, { kind: "ask", props: { id: "r1", followUp: true } });

  panel.query = "?and then?";
  assert.equal(following.keydown(press({ key: "Enter" }), panel), true);
  assert.deepEqual(store.appended, [
    { sessionId: "s1", id: "r1", question: "and then?", context: "" },
  ]);
  assert.deepEqual(panel.queries.at(-1), "?and then?");

  const sent = view.view({ text: "" }, panel);
  assert.equal(sent.inputLocked, true);
  assert.deepEqual(sent.content, { kind: "ask", props: { id: "r1", followUp: false } });
});

test("a follow-up whose question starts with a mark keeps the ask mode", () => {
  const store = fakeStore([
    record("r1", { question: "why?", answer: "because", status: "done" }),
  ]);
  const panel = panelOf({ query: "?why?" });
  const { view } = askViewOf({ store });
  view.view({ text: "" }, panel).rows[0].run();
  view.followUp(store.find("r1"), panel);
  panel.query = "? ?and then";
  const following = view.view({ text: "" }, panel);
  assert.equal(following.keydown(press({ key: "Enter" }), panel), true);
  assert.equal(store.appended.at(-1).question, "?and then");
  assert.equal(panel.queries.at(-1), "? ?and then");
});

test("opening a stored question that starts with a mark keeps one leading trigger", () => {
  const store = fakeStore([record("r1", { question: "？already", answer: "yes" })]);
  const { view } = askViewOf({ store });
  const panel = panelOf({ query: "？" });
  view.view({ text: "" }, panel).rows[0].run();
  assert.equal(panel.queries.at(-1), "？ ？already");
  const detail = view.view({ text: "" }, panel);
  assert.deepEqual(detail.content, { kind: "ask", props: { id: "r1", followUp: false } });
  detail.keydown(press({ key: "Escape", keyCode: 27 }), panel);
  assert.equal(panel.queries.at(-1), "？");
});

test("a suffix list also keeps a stored leading mark from forming a prefix pair", () => {
  const store = fakeStore([record("r1", { question: "?legacy", answer: "yes" })]);
  const { view } = askViewOf({ store });
  const panel = panelOf({ query: "hello?" });
  view.view({ text: "hello" }, panel).rows[1].run();
  assert.equal(panel.queries.at(-1), "? ?legacy");
  assert.deepEqual(view.view({ text: "hello" }, panel).content, {
    kind: "ask",
    props: { id: "r1", followUp: false },
  });
});

test("openRecord hands a global handoff to the existing detail view", () => {
  const store = fakeStore([record("r1", { question: "?leading", answer: "yes" })]);
  const { view } = askViewOf({ store });
  const panel = panelOf({ query: "??anything" });
  assert.equal(view.openRecord(store.find("missing"), panel), false);
  assert.equal(panel.queries.length, 0);
  assert.equal(view.openRecord(store.find("r1"), panel), true);
  assert.equal(panel.queries.at(-1), "? ?leading");
  assert.equal(panel.errors.at(-1), null);
  const detail = view.view({ text: "" }, panel);
  assert.deepEqual(detail.content, { kind: "ask", props: { id: "r1", followUp: false } });
});

test("a bare trigger in follow-up mode sends nothing", () => {
  const store = fakeStore([
    record("r1", { question: "why?", answer: "because", status: "done" }),
  ]);
  const panel = panelOf({ query: "?why?" });
  const { view } = askViewOf({ store });
  view.view({ text: "" }, panel).rows[0].run();
  view.followUp(store.find("r1"), panel);

  panel.query = "?";
  const following = view.view({ text: "" }, panel);
  assert.equal(following.keydown(press({ key: "Enter" }), panel), true);
  assert.deepEqual(store.appended, []);
});

test("a thread is titled by its first question and timed by its current turn", () => {
  const store = fakeStore([
    record("r1", {
      question: "latest?",
      answer: "x",
      status: "done",
      startedAt: 5000,
      history: [
        { question: "first?", answer: "a", status: "done", startedAt: 0, atSeq: 2 },
      ],
    }),
  ]);
  const { view } = askViewOf({ store });
  const result = view.view({ text: "" }, panelOf({ now: 6000 }));
  assert.equal(result.rows[0].title, "first?");
  assert.equal(result.rows[0].meta[0].text, "time.justNow");
});

test("Escape leaves the detail with the bare trigger and the record selected", () => {
  const store = fakeStore([
    record("r1", { question: "why?", answer: "because", status: "done" }),
  ]);
  const panel = panelOf({ query: "?why?" });
  const { view } = askViewOf({ store });
  view.view({ text: "" }, panel).rows[0].run();

  const detail = view.view({ text: "" }, panel);
  assert.equal(detail.keydown(press({ key: "Escape", keyCode: 27 }), panel), true);

  // The question stays in the record; the input only keeps the mode trigger,
  // and the row the reader just left stays selected.
  assert.deepEqual(panel.queries.at(-1), "?");
  assert.deepEqual(panel.queryOptions.at(-1), { selectedKey: "a:h:r1" });
  const list = view.view({ text: "" }, panel);
  assert.equal(list.content, undefined);
  assert.equal(list.rows[0].key, "a:h:r1");
});

test("leaving the detail keeps the trigger spelling the user typed", () => {
  const store = fakeStore([record("r1", { question: "why" })]);
  const { view } = askViewOf({ store });
  const panel = panelOf({ query: "？hello" });
  view.view({ text: "hello" }, panel).rows[1].run();
  assert.deepEqual(panel.queries.at(-1), "？why");

  const detail = view.view({ text: "why" }, panel);
  assert.equal(detail.keydown(press({ key: "Escape", keyCode: 27 }), panel), true);
  assert.deepEqual(panel.queries.at(-1), "？");
  assert.deepEqual(panel.queryOptions.at(-1), { selectedKey: "a:h:r1" });
});

test("Escape cancels a follow-up and stays in the detail", () => {
  const store = fakeStore([
    record("r1", { question: "why?", answer: "because", status: "done" }),
  ]);
  const panel = panelOf({ query: "?why?" });
  const { view } = askViewOf({ store });
  view.view({ text: "" }, panel).rows[0].run();
  view.followUp(store.find("r1"), panel);

  panel.query = "?typing";
  const following = view.view({ text: "" }, panel);
  // Letters belong to the editable question, not to the detail shortcuts.
  assert.equal(following.keydown(press({ key: "i" }), panel), false);
  assert.equal(following.keydown(press({ key: "Escape", keyCode: 27 }), panel), true);

  assert.deepEqual(panel.queries.at(-1), "?why?");
  const detail = view.view({ text: "" }, panel);
  assert.equal(detail.inputLocked, true);
  assert.deepEqual(detail.content, { kind: "ask", props: { id: "r1", followUp: false } });
});

test("follow-up is offered only after a settled answer", () => {
  assert.equal(canFollowUp(record("r1", { status: "done", answer: "x" })), true);
  assert.equal(canFollowUp(record("r2", { status: "aborted", answer: "x" })), true);
  assert.equal(canFollowUp(record("r3", { status: "error", answer: "x" })), true);
  assert.equal(canFollowUp(record("r4", { status: "running", answer: "x" })), false);
  assert.equal(canFollowUp(record("r5", { status: "done", answer: "  " })), false);
  assert.equal(canFollowUp(null), false);
});

test("the reset key acts on a threaded record", () => {
  const store = fakeStore([
    record("r1", {
      question: "latest",
      answer: "a",
      status: "done",
      history: [{ question: "first", answer: "b", status: "done", startedAt: 0 }],
    }),
  ]);
  const actions = actionSpy();
  const { view } = askViewOf({ store, actions });
  const panel = panelOf();
  view.view({ text: "" }, panel).rows[0].run();

  const detail = view.view({ text: "" }, panel);
  assert.equal(detail.keydown(press({ key: "r" }), panel), true);
  assert.deepEqual(actions.calls, ["reset:r1"]);
});

test("the reset key acts on a single-turn record", () => {
  const store = fakeStore([
    record("r1", {
      question: "only?",
      answer: "a",
      status: "done",
    }),
  ]);
  const actions = actionSpy();
  const { view } = askViewOf({ store, actions });
  const panel = panelOf();
  view.view({ text: "" }, panel).rows[0].run();

  const detail = view.view({ text: "" }, panel);
  assert.equal(detail.keydown(press({ key: "r" }), panel), true);
  assert.deepEqual(actions.calls, ["reset:r1"]);
});

test("the view asks the store for the session it shows", () => {
  const store = fakeStore();
  const { view } = askViewOf({ store });
  view.view({ text: "" }, panelOf({ currentSessionId: "s9" }));
  assert.deepEqual(store.asked, ["s9"]);
  // A panel without a session must not ask for an empty one.
  view.view({ text: "" }, panelOf({ currentSessionId: null }));
  assert.deepEqual(store.asked, ["s9"]);
});

// Copy and fork feedback.

test("the ui store keeps copied feedback for one window only", () => {
  const timer = fakeTimer();
  const ui = createAskUi(timer);
  let notifications = 0;
  ui.subscribe(() => {
    notifications += 1;
  });

  assert.deepEqual(ui.getSnapshot(), { copied: false, copyFailed: false, forking: false });
  ui.markCopied();
  assert.equal(ui.getSnapshot().copied, true);
  assert.equal(timer.pending(), true);
  assert.equal(notifications, 1);

  // The same value twice is not a change, though it restarts the window.
  ui.markCopied();
  assert.equal(notifications, 1);
  timer.fire();
  assert.equal(ui.getSnapshot().copied, false);
  assert.equal(notifications, 2);
});

test("a failed copy replaces the copied label and a clear drops both", () => {
  const timer = fakeTimer();
  const ui = createAskUi(timer);
  ui.markCopied();
  ui.markCopyFailed();
  assert.deepEqual(ui.getSnapshot(), { copied: false, copyFailed: true, forking: false });
  assert.equal(timer.pending(), false);

  ui.clearCopy();
  assert.deepEqual(ui.getSnapshot(), { copied: false, copyFailed: false, forking: false });
});

test("the fork flag is subscribable and dispose releases the timer", () => {
  const timer = fakeTimer();
  const ui = createAskUi(timer);
  let notifications = 0;
  ui.subscribe(() => {
    notifications += 1;
  });

  ui.setForking(true);
  assert.equal(ui.getSnapshot().forking, true);
  ui.setForking(true);
  assert.equal(notifications, 1);
  ui.setForking(false);
  assert.equal(notifications, 2);

  ui.markCopied();
  ui.dispose();
  assert.equal(timer.pending(), false);
});

test("copy writes the answer and reports it in the ui store", async () => {
  const original = globalThis.navigator.clipboard;
  const writes = [];
  globalThis.navigator.clipboard = {
    writeText: async (text) => {
      writes.push(text);
    },
  };
  try {
    const ui = createAskUi(fakeTimer());
    const actions = createAskActions({
      api: { t, services: {} },
      store: fakeStore(),
      ui,
      panel: panelOf(),
    });
    await actions.copy(record("r1", { answer: "the answer" }));
    assert.deepEqual(writes, ["the answer"]);
    assert.equal(ui.getSnapshot().copied, true);
    assert.equal(ui.getSnapshot().copyFailed, false);
  } finally {
    if (original === undefined) delete globalThis.navigator.clipboard;
    else globalThis.navigator.clipboard = original;
  }
});

test("a clipboard refusal becomes a visible failure, not a throw", async () => {
  const original = globalThis.navigator.clipboard;
  const originalError = console.error;
  console.error = () => {};
  globalThis.navigator.clipboard = {
    writeText: async () => {
      throw new Error("blocked");
    },
  };
  try {
    const ui = createAskUi(fakeTimer());
    const actions = createAskActions({
      api: { t, services: {} },
      store: fakeStore(),
      ui,
      panel: panelOf(),
    });
    await actions.copy(record("r1", { answer: "text" }));
    assert.deepEqual(ui.getSnapshot(), { copied: false, copyFailed: true, forking: false });
  } finally {
    console.error = originalError;
    if (original === undefined) delete globalThis.navigator.clipboard;
    else globalThis.navigator.clipboard = original;
  }
});

test("copying an empty answer touches neither the clipboard nor the ui", async () => {
  const original = globalThis.navigator.clipboard;
  let writes = 0;
  globalThis.navigator.clipboard = {
    writeText: async () => {
      writes += 1;
    },
  };
  try {
    const ui = createAskUi(fakeTimer());
    const actions = createAskActions({
      api: { t, services: {} },
      store: fakeStore(),
      ui,
      panel: panelOf(),
    });
    await actions.copy(record("r1", { answer: "" }));
    assert.equal(writes, 0);
    assert.equal(ui.getSnapshot().copied, false);
  } finally {
    if (original === undefined) delete globalThis.navigator.clipboard;
    else globalThis.navigator.clipboard = original;
  }
});

test("stop and regenerate name the record they act on", () => {
  const store = fakeStore();
  const actions = createAskActions({
    api: { t, services: {} },
    store,
    ui: createAskUi(fakeTimer()),
    panel: panelOf(),
  });
  actions.stop(record("r1"));
  actions.regenerate(record("r2"));
  assert.deepEqual(store.stopped, [{ sessionId: "s1", id: "r1" }]);
  assert.deepEqual(store.regenerated, [{ sessionId: "s1", id: "r2" }]);
});

test("regenerating reseeds the locked question after a thread reset", async () => {
  const store = fakeStore([
    record("r1", { question: "first?", answer: "a", status: "done" }),
  ]);
  const panel = panelOf();
  const reseeds = [];
  const actions = createAskActions({
    api: { t, services: {} },
    store,
    ui: createAskUi(fakeTimer()),
    panel,
    reseed: (latest, target) => reseeds.push({ question: latest.question, target }),
  });
  await actions.regenerate(record("r1"));
  assert.equal(reseeds.length, 1);
  assert.equal(reseeds[0].question, "first?");
  assert.equal(reseeds[0].target, panel);
});

test("resetting a thread reseeds the first question", async () => {
  const history = [{ question: "first?", answer: "a", status: "done", startedAt: 0 }];
  const store = fakeStore([
    record("r1", { question: "latest?", answer: "b", status: "done", history }),
  ]);
  const panel = panelOf();
  const reseeds = [];
  const actions = createAskActions({
    api: { t, services: {} },
    store,
    ui: createAskUi(fakeTimer()),
    panel,
    reseed: (latest, target) => reseeds.push({ question: latest.question, target }),
  });
  await actions.reset(record("r1", { history }));
  assert.deepEqual(store.resets, [{ sessionId: "s1", id: "r1" }]);
  assert.equal(reseeds.length, 1);
  assert.equal(reseeds[0].question, "first?");
  assert.equal(reseeds[0].target, panel);
});

test("fork opens the child session and closes without restoring focus", async () => {
  const opened = [];
  const panel = panelOf();
  const ui = createAskUi(fakeTimer());
  const actions = createAskActions({
    api: {
      t,
      services: {
        uiWorkspace: {
          openSession: (id) => {
            opened.push(id);
          },
        },
      },
    },
    store: { fork: async () => "child-1" },
    ui,
    panel,
  });

  await actions.fork(record("r1", { answer: "text" }));
  assert.deepEqual(opened, ["child-1"]);
  assert.deepEqual(panel.closed, [{ restoreFocus: false }]);
  assert.deepEqual(panel.errors, [null]);
  assert.equal(ui.getSnapshot().forking, false);
});

test("a failed fork keeps the panel open and reports the fork", async () => {
  const originalError = console.error;
  console.error = () => {};
  const panel = panelOf();
  const ui = createAskUi(fakeTimer());
  const actions = createAskActions({
    api: { t, services: {} },
    store: {
      fork: async () => {
        throw new Error("refused");
      },
    },
    ui,
    panel,
  });

  try {
    await actions.fork(record("r1", { answer: "text" }));
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(panel.closed, []);
  assert.deepEqual(panel.errors, [null, "askForkFailed"]);
  assert.equal(ui.getSnapshot().forking, false);
});

test("a refused navigation keeps the panel open with the open error", async () => {
  const panel = panelOf();
  const actions = createAskActions({
    api: {
      t,
      services: {
        uiWorkspace: {
          openSession: () => {
            throw new Error("no surface");
          },
        },
      },
    },
    store: { fork: async () => "child-1" },
    ui: createAskUi(fakeTimer()),
    panel,
  });

  await actions.fork(record("r1", { answer: "text" }));
  assert.deepEqual(panel.closed, []);
  assert.deepEqual(panel.errors, [null, "openFailed"]);
});

test("a fork already in flight does not ask the host twice", async () => {
  let calls = 0;
  const panel = panelOf();
  const ui = createAskUi(fakeTimer());
  ui.setForking(true);
  const actions = createAskActions({
    api: { t, services: { uiWorkspace: { openSession() {} } } },
    store: {
      fork: async () => {
        calls += 1;
        return "child";
      },
    },
    ui,
    panel,
  });

  await actions.fork(record("r1", { answer: "text" }));
  assert.equal(calls, 0);
  assert.deepEqual(panel.closed, []);
});

// Pending-interaction background.

test("an approval pending card becomes read-only request text", () => {
  const context = buildPendingContext(
    { kind: "approval", toolName: "Bash", reason: "because" },
    "s1",
  );
  assert.match(context, /^Pending interaction: approval/u);
  assert.match(context, /Tool: Bash/u);
  assert.match(context, /Reason: because/u);
  // No visible card in a plain Node process, so only the structured part ships.
  assert.doesNotMatch(context, /Visible content/u);
});

test("a structured question keeps its header, detail, and options", () => {
  const context = buildPendingContext(
    {
      kind: "question",
      questions: [
        {
          header: "Pick",
          question: "Which one?",
          detail: "a detail",
          options: [
            { label: "A", description: "first" },
            { label: "B" },
          ],
        },
      ],
    },
    "s1",
  );
  assert.match(context, /Pending interaction: question/u);
  assert.match(context, /Question 1:/u);
  assert.match(context, /Header: Pick/u);
  assert.match(context, /Question: Which one\?/u);
  assert.match(context, /Detail: a detail/u);
  assert.match(context, /Options:/u);
  assert.match(context, /1\. A: first/u);
  assert.match(context, /2\. B/u);
});

test("a plan review without structured questions still names itself", () => {
  const context = buildPendingContext({ kind: "plan-review" }, "s1");
  assert.equal(context, "Pending interaction: plan review");
});

test("no pending interaction, or an unknown one, sends no background", () => {
  assert.equal(buildPendingContext(null, "s1"), "");
  assert.equal(buildPendingContext(undefined, "s1"), "");
  assert.equal(buildPendingContext({ kind: "other" }, "s1"), "");
});

test("regenerating reads the pending card again", () => {
  const seen = [];
  const store = fakeStore();
  store.regenerate = (sessionId, id, context) => {
    seen.push({ sessionId, id, context });
    return true;
  };
  const actions = createAskActions({
    api: { t, services: {} },
    store,
    ui: createAskUi(fakeTimer()),
    panel: panelOf({ pending: { kind: "approval", toolName: "Bash", reason: "because" } }),
  });

  actions.regenerate(record("r1"));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].id, "r1");
  assert.match(seen[0].context, /Tool: Bash/u);
  assert.match(seen[0].context, /Reason: because/u);
});

test("the copy feedback window is the documented 1600 ms", () => {
  assert.equal(ASK_COPY_FEEDBACK_MS, 1600);
});

test("reasoning hides an encrypted signature and keeps the visible text", () => {
  assert.equal(displayReasoning(""), "");
  assert.equal(displayReasoning("plain reasoning"), "plain reasoning");
  // The opening tag is still arriving, so nothing can be shown yet.
  assert.equal(displayReasoning("<signature>"), "");
  assert.equal(displayReasoning("<signature>opaque"), "");
  assert.equal(displayReasoning("<signature>opaque</signature>"), "");
  assert.equal(
    displayReasoning("<signature>opaque</signature>\n\nVisible thought"),
    "Visible thought",
  );
  // A leading angle bracket that is not a signature is ordinary reasoning.
  assert.equal(displayReasoning("<div>not a signature"), "<div>not a signature");
});

test("the reasoning summary follows the streaming and settled rules", () => {
  assert.equal(reasoningSummary("", true), "");
  // A line still arriving is not complete enough to preview yet.
  assert.equal(reasoningSummary("one line", true), "");
  assert.equal(reasoningSummary("one line", false), "one line");
  assert.equal(reasoningSummary("first\nsecond", true), "first");
  // While streaming, the latest completed paragraph wins.
  assert.equal(
    reasoningSummary("para one\n\npara two\nstill arriving", true),
    "para two",
  );
  // Once settled, the opening line is the summary.
  assert.equal(
    reasoningSummary("para one\n\npara two\nstill", false),
    "para one",
  );
  // Bold markers would show raw in the plain-text row.
  assert.equal(reasoningSummary("**bold** opener\nrest", false), "bold opener");
});
