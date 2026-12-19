/* Side-question list, detail, keys, and actions. The store lives in client-store.js. */

export {
  ASK_DELTA_EMIT_MS,
  ASK_PERSIST_MS,
  createAskStore,
} from "./client-store.js";

import { relativeTime } from "../../core/lib/format.js";
import { buildPendingContext } from "./context.js";
import { askRecordAtSeq, askRecordTitle } from "./record.js";

/** How long the footer shows "Copied" before the label settles back. */
export const ASK_COPY_FEEDBACK_MS = 1600;

/**
 * Every code point whose NFKC form is "?".
 *
 * A Chinese, Japanese or Korean IME types the fullwidth mark by default, so
 * requiring a halfwidth `?` would force a punctuation switch before every side
 * question. The vertical and small forms are compatibility variants that paste
 * in from other tools; NFKC is the rule that groups them, and no other code
 * point normalizes to a bare "?".
 */
export const ASK_TRIGGERS = Object.freeze([
  "?", // U+003F, the ASCII mark
  "\uFF1F", // U+FF1F, fullwidth, what a CJK IME types
  "\uFE56", // U+FE56, small form
  "\uFE16", // U+FE16, vertical presentation form
]);

/**
 * The trigger a query starts with, or null when it starts with anything else.
 * Only the first character is considered here; the trailing spelling is a
 * separate mode entry, see askSuffixOf.
 */
export function askTriggerOf(query) {
  if (typeof query !== "string" || query === "") return null;
  return ASK_TRIGGERS.find((trigger) => query.startsWith(trigger)) ?? null;
}

/**
 * The trigger a query ends with, or null when it ends with anything else.
 *
 * The suffix form lets a question be typed the way it is written, with its own
 * mark at the end. Only the last character counts: a trailing space closes the
 * mode again, and the caller still has to decide whether a prefix already
 * claimed the query. Exactly one mark is consumed; repeating it keeps the
 * previous one as question text.
 */
export function askSuffixOf(query) {
  if (typeof query !== "string" || query === "") return null;
  return ASK_TRIGGERS.find((trigger) => query.endsWith(trigger)) ?? null;
}

/**
 * Put one stored question back into a query that still resolves to ask.
 *
 * A prefix query normally carries the mark directly before the question.
 * When the question itself starts with a compatibility mark, that would make
 * two adjacent leading marks and change the mode to the side-question records
 * list. One separator space keeps the leading mark part of the question; the
 * input trimming in questionOf removes it when the follow-up is sent.
 */
function queryWithMark(question, shape) {
  const text = typeof question === "string" ? question : "";
  if (shape.isSuffix && askTriggerOf(text) === null) return `${text}${shape.mark}`;
  return askTriggerOf(text) === null ? `${shape.mark}${text}` : `${shape.mark} ${text}`;
}

/**
 * Statuses that earn a badge in the list.
 *
 * A finished answer is the normal case and needs no label; running, stopped,
 * and failed are the three states a reader has to distinguish at a glance.
 */
const STATUS_LABEL_KEYS = {
  running: "askStatusRunning",
  aborted: "askStatusAborted",
  error: "askStatusError",
};

/** Whether a record is still receiving an answer. */
export function isRunning(record) {
  return record?.status === "running";
}

/** Whether the answer can be copied: any non-empty text, finished or not. */
export function canCopy(record) {
  return typeof record?.answer === "string" && record.answer !== "";
}

/**
 * Whether the thread can take another question.
 *
 * A follow-up builds on the answer the reader is looking at, so a running turn
 * (there is nothing to build on yet) and an empty answer are excluded. A
 * stopped or failed turn with a partial answer still qualifies: the continuation
 * starts from what the user actually read.
 */
export function canFollowUp(record) {
  if (record === null || record === undefined) return false;
  if (record.status === "running") return false;
  return typeof record.answer === "string" && record.answer.trim() !== "";
}

/**
 * Whether the same question can be asked again.
 *
 * Stopped and failed records qualify: their question is still the one the user
 * wants to retry, and both the preferences and the pending card are read again
 * when the retry is sent. The running record does not, because the store allows
 * one request per session.
 */
export function canRegenerate(record) {
  return record !== null && record !== undefined && record.status !== "running";
}

/**
 * Whether the whole thread can be reset to its first question.
 *
 * A settled record always can: a threaded record drops every earlier turn,
 * while a single-turn record re-asks its only question with a fresh snapshot.
 * This is why the footer keeps R visible on the first turn instead of hiding
 * the action until a follow-up exists. A running record cannot reset because
 * the new request would race the stream already writing its answer.
 */
export function canReset(record) {
  if (record === null || record === undefined) return false;
  return record.status !== "running";
}

/**
 * Whether the exchange can be forked into a new session.
 *
 * A partial answer is enough: the fork replays the question-time prefix and
 * appends what the user actually saw, and stopping does not make that record
 * less true. A record without a prefix (no `start` event yet) or without any
 * answer has nothing to continue from.
 */
export function canFork(record) {
  if (record === null || record === undefined) return false;
  if (record.status === "running") return false;
  if (typeof record.answer !== "string" || record.answer.trim() === "") return false;
  return askRecordAtSeq(record) !== null;
}

/** i18n key for a record's list badge, or null when it needs none. */
export function statusLabelKey(record) {
  return STATUS_LABEL_KEYS[record?.status] ?? null;
}

/**
 * Prepare complete or streaming reasoning for display.
 *
 * Some providers prefix reasoning with an encrypted `<signature>` block. It is
 * protocol material, not text a reader can use, so it never reaches the block.
 * While the opening tag is still streaming in there is nothing to show yet;
 * once the closing tag arrives, the visible text starts after it and its
 * leading line breaks. Plain reasoning passes through untouched.
 */
export function displayReasoning(text) {
  if (typeof text !== "string" || text === "") return "";
  if (text[0] !== "<") return text;
  const opening = "<signature>";
  const closing = "</signature>";
  if (opening.startsWith(text)) return "";
  if (!text.startsWith(opening)) return text;
  const end = text.indexOf(closing, opening.length);
  if (end === -1) return "";
  let start = end + closing.length;
  while (start < text.length) {
    if (text[start] === "\n") start += 1;
    else if (text[start] === "\r" && text[start + 1] === "\n") start += 2;
    else break;
  }
  return text.slice(start);
}

/** The first line of a finished reasoning text, which is its best summary. */
function firstLine(text) {
  const newline = text.indexOf("\n");
  return newline === -1 ? text : text.slice(0, newline);
}

/**
 * The first line of the latest completed paragraph while reasoning streams.
 *
 * A fresh line has not finished arriving yet, so showing it would make the
 * summary flicker with every token. Walking paragraph by paragraph keeps the
 * last settled opener on screen until the next paragraph breaks.
 */
function latestCompletedParagraphFirstLine(text) {
  let summary = "";
  let paragraphStart = 0;
  const separator = /\r?\n(?:[\t ]*\r?\n)+/g;
  for (;;) {
    const nextParagraph = separator.exec(text);
    const paragraphEnd =
      nextParagraph === null ? text.length : nextParagraph.index + nextParagraph[0].indexOf("\n");
    const newline = text.indexOf("\n", paragraphStart);
    if (newline !== -1 && newline <= paragraphEnd) {
      const candidate = text.slice(paragraphStart, newline).trim();
      if (candidate !== "") summary = candidate;
    }
    if (nextParagraph === null) return summary;
    paragraphStart = nextParagraph.index + nextParagraph[0].length;
  }
}

/**
 * One line of reasoning for the collapsed row: the latest completed paragraph
 * while streaming, the opening line once settled. Bold markers are dropped
 * because the row renders plain text, not Markdown, and would show them raw.
 */
export function reasoningSummary(text, running) {
  if (typeof text !== "string" || text === "") return "";
  const summary = running
    ? latestCompletedParagraphFirstLine(text)
    : firstLine(text);
  return summary.replaceAll("**", "");
}

/**
 * Whether focus sits in a control that consumes plain letters.
 *
 * A locked side-question input matches too: it is read-only, but the user can
 * still select and copy the question there, so C, R, F, and S must stay
 * letters rather than shortcuts while it has focus.
 */
export function isEditableTarget(target) {
  if (target === null || typeof target !== "object") return false;
  if (target.isContentEditable === true) return true;
  if (typeof target.closest !== "function") return false;
  return (
    target.closest(
      'input, textarea, select, [contenteditable=""], [contenteditable="true"]',
    ) !== null
  );
}

/**
 * Map one keydown inside the side-question detail to the action it triggers.
 *
 * The detail has exactly one exit, Esc, and the view handles it before this
 * function runs, so the map below only covers the record's own actions. The
 * locked question field matches the editable rule: the user may be selecting
 * the question to copy, so C, R, F, S, X, and A stay letters while it has
 * focus. Backspace is deliberately absent: one action gets one key, and
 * inside a locked field Backspace shows no effect that could explain itself
 * to the user.
 *
 * A held key is dropped: leaving the detail focuses the input, and a repeat
 * must not fire an action twice. Composing keys and modifier chords belong to
 * the browser and the input method.
 *
 * @param event - a keydown event shape (`key`, `repeat`, `isComposing`,
 *   `keyCode`, and the three modifier flags).
 * @param state - what the current view and record allow. Every flag is read
 *   here so the caller keeps the store and the record as the single source of
 *   truth.
 * @returns {"stop"|"copy"|"regenerate"|"fork"|"followUp"|"reset"|null}
 */
export function detailKeyAction(event, state) {
  if (event === null || typeof event !== "object") return null;
  if (state === null || typeof state !== "object") return null;
  if (event.isComposing === true || event.keyCode === 229) return null;
  if (event.repeat === true) return null;
  if (event.metaKey === true || event.ctrlKey === true || event.altKey === true) {
    return null;
  }
  if (typeof event.key !== "string") return null;
  const key = event.key.toLowerCase();
  // The locked question field is a text surface for every action key.
  if (state.isEditable === true) return null;
  if (key === "s") return state.isRunning === true ? "stop" : null;
  if (key === "c") return state.canCopy === true ? "copy" : null;
  // R re-asks from the first question and drops the thread back to it; X
  // re-asks only the latest question and keeps the settled turns.
  if (key === "r") return state.canReset === true ? "reset" : null;
  if (key === "x") return state.canRegenerate === true ? "regenerate" : null;
  if (key === "f") {
    return state.canFork === true && state.isForking !== true ? "fork" : null;
  }
  if (key === "a") return state.canFollowUp === true ? "followUp" : null;
  return null;
}

/** Feedback the detail footer shows next to its copy and fork actions. */
const EMPTY_UI = Object.freeze({ copied: false, copyFailed: false, forking: false });

/**
 * Create the tiny subscribable feedback store owned by one panel mount.
 *
 * The footer reads it through `useSyncExternalStore` and the shell's keydown
 * handler reads the same snapshot, so a copied label and a running fork cannot
 * disagree, and a fork key cannot start twice. The store lives on the mount
 * instance because it belongs to one panel, unlike the records themselves.
 */
export function createAskUi({ setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let snapshot = EMPTY_UI;
  const listeners = new Set();
  let timer = 0;

  function emit() {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("[dsh-quick-switcher] side question ui listener failed", error);
      }
    }
  }

  function set(patch) {
    const next = { ...snapshot, ...patch };
    if (
      next.copied === snapshot.copied &&
      next.copyFailed === snapshot.copyFailed &&
      next.forking === snapshot.forking
    ) {
      return;
    }
    snapshot = next;
    emit();
  }

  function cancelTimer() {
    if (timer === 0) return;
    clearTimer(timer);
    timer = 0;
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    markCopied() {
      cancelTimer();
      set({ copied: true, copyFailed: false });
      timer = setTimer(() => {
        timer = 0;
        set({ copied: false });
      }, ASK_COPY_FEEDBACK_MS);
    },
    markCopyFailed() {
      cancelTimer();
      set({ copied: false, copyFailed: true });
    },
    clearCopy() {
      cancelTimer();
      set({ copied: false, copyFailed: false });
    },
    setForking(value) {
      set({ forking: value === true });
    },
    dispose() {
      cancelTimer();
      listeners.clear();
    },
  };
}

/**
 * Build the detail's actions for one mount.
 *
 * Every action takes the record the caller is looking at; the detail's exit is
 * the view's own Esc handler, so no action closes it. Copy feedback goes
 * through the mount ui store, so the button label and the key handler see one
 * state. A fork failure keeps the panel open and is reported in place: the
 * store failure names the fork, while a refused navigation keeps the same
 * "could not open that session" text the session list uses.
 */
export function createAskActions({
  api,
  store,
  ui,
  panel,
  followUp = () => {},
  reseed = () => {},
}) {
  function openSession(sessionId) {
    try {
      const result = api.services.uiWorkspace.openSession(sessionId);
      if (result !== null && typeof result === "object" && typeof result.catch === "function") {
        result.catch(() => panel.setError(api.t("openFailed")));
      }
      return true;
    } catch {
      panel.setError(api.t("openFailed"));
      return false;
    }
  }

  async function copy(record) {
    const answer = typeof record?.answer === "string" ? record.answer : "";
    if (answer === "") return;
    try {
      await globalThis.navigator.clipboard.writeText(answer);
      ui.markCopied();
    } catch (failure) {
      console.error("[dsh-quick-switcher] clipboard write failed", failure);
      ui.markCopyFailed();
    }
  }

  function stop(record) {
    if (record === null || record === undefined) return;
    void store.stop(record.sessionId, record.id);
  }

  /**
   * Regenerate with the card the user is looking at now.
   *
   * `panel.pending` is a live getter over the latest session status, so the
   * same call works for a record restored from storage: it has no saved
   * background, and this is where a fresh one comes from. The host may refuse
   * (the concurrency cap, a pinned model that went away), and its text is the
   * only explanation the user can act on.
   */
  async function regenerate(record) {
    if (record === null || record === undefined) return;
    panel.setError(null);
    try {
      await store.regenerate(
        record.sessionId,
        record.id,
        buildPendingContext(panel.pending, record.sessionId),
      );
      // A regenerate keeps the current question, but the host may have
      // normalized the record; reseeding keeps the locked input in step.
      const latest = store.find(record.id);
      if (latest !== null && latest !== undefined) reseed(latest, panel);
    } catch (failure) {
      panel.setError(
        failure instanceof Error && failure.message !== "" ? failure.message : api.t("askFailed"),
      );
    }
  }

  async function fork(record) {
    if (record === null || record === undefined) return;
    if (ui.getSnapshot().forking) return;
    ui.setForking(true);
    panel.setError(null);
    try {
      const childId = await store.fork(record.sessionId, record.id);
      if (childId === null) return;
      if (!openSession(childId)) return;
      // The main area now shows a different conversation, so the caret must
      // not return to the control that existed before the panel opened.
      panel.close({ restoreFocus: false });
    } catch (failure) {
      console.error("[dsh-quick-switcher] side question fork failed", failure);
      panel.setError(api.t("askForkFailed"));
    } finally {
      ui.setForking(false);
    }
  }

  /**
   * Re-ask from the first question.
   *
   * The host drops every settled turn and the input is reseeded after it
   * returns, because the current question changes back to the thread title. A
   * single-turn record still qualifies: its only question is the first one.
   */
  async function reset(record) {
    if (record === null || record === undefined) return;
    panel.setError(null);
    try {
      await store.reset(
        record.sessionId,
        record.id,
        buildPendingContext(panel.pending, record.sessionId),
      );
      const latest = store.find(record.id);
      if (latest !== null && latest !== undefined) reseed(latest, panel);
    } catch (failure) {
      panel.setError(
        failure instanceof Error && failure.message !== "" ? failure.message : api.t("askFailed"),
      );
    }
  }

  /**
   * Enter the follow-up input or refuse before the input unlocks.
   *
   * The cap is checked here so the user reads the same text the ask row shows
   * instead of typing a question the store would refuse. The view owns the
   * mode because it owns the panel's query and detail id.
   */
  function startFollowUp(record) {
    if (!canFollowUp(record)) return;
    panel.setError(null);
    if (!store.canAsk(record.sessionId)) {
      const limits = store.caps();
      panel.setError(
        api.t("askAtCap", {
          global: limits.maxConcurrent,
          session: limits.maxPerSession,
        }),
      );
      return;
    }
    followUp(record);
  }

  return { copy, stop, regenerate, fork, followUp: startFollowUp, reset };
}

/**
 * Build the "?" view for one panel mount.
 *
 * The text after a leading trigger, or before a trailing one, is the question,
 * never a filter: a side question is one sentence the user wants answered, and
 * matching history against it would only ever hide the row they need. A bare
 * trigger lists the current session's records, which is also where a
 * half-finished answer can be reopened.
 *
 * The view owns one piece of navigation state, `detailId`. It survives a query
 * change so a stream that lands while the detail is open keeps updating in
 * place, and it is cleared by `back` rather than by the panel: the shell only
 * renders what the view returns. A record can disappear only through the
 * session cap, so a detail id that no longer resolves is dropped here instead
 * of rendering a header that points at nothing.
 *
 * The store and ui are passed in so the view stays free of React and can be
 * unit tested with plain Node.
 */
export function createAskView({ api, store, ui, actions }) {
  let detailId = null;
  /** The detail waiting for a follow-up question, or null in normal mode. */
  let followUpId = null;
  /** The trigger form the follow-up started from, kept for Esc. */
  let followUpMark = null;

  function entriesOf(sessionId) {
    if (sessionId === null) return [];
    return store.entriesOf(sessionId) ?? [];
  }

  /**
   * Leave the detail, or cancel the follow-up that is being typed.
   *
   * The detail is left through Esc only. The record keeps the question, so the
   * input goes back to the trigger the user typed: leaving the old text behind
   * would put an ask row for a question that was already sent above the list.
   * The row of the record just left stays selected so Enter reopens it. A
   * follow-up is a mode of the same detail: leaving it restores the locked
   * question rather than dropping the reader back into the list, so the answer
   * they were reading stays on screen.
   */
  function back(panel) {
    if (followUpId !== null) {
      const record = store.find(followUpId);
      const shape = followUpMark ?? markOf(panel);
      followUpId = null;
      followUpMark = null;
      if (record !== null) {
        panel.setQuery(queryWithMark(record.question, shape));
      }
      panel.notify();
      return;
    }
    const id = detailId;
    detailId = null;
    if (id === null) {
      panel.notify();
      return;
    }
    panel.setQuery(queryFor("", panel), { selectedKey: `a:h:${id}` });
    panel.notify();
  }

  /**
   * The trigger the input currently carries and the end it sits on.
   *
   * The locked input is re-seeded from the row's own text, so it keeps the mark
   * the user actually typed and its position: a question typed after `？` was
   * never halfwidth, and a question ended with `?` was never a prefix. The
   * fallback covers tests and a query that has not resolved to ask yet.
   */
  function markOf(panel) {
    const prefix = askTriggerOf(panel.query);
    if (prefix !== null) return { mark: prefix, isSuffix: false };
    const suffix = askSuffixOf(panel.query);
    if (suffix !== null) return { mark: suffix, isSuffix: true };
    return { mark: "?", isSuffix: false };
  }

  /**
   * Rebuild the query from a question, keeping the mark where the user put it.
   *
   * A suffix mark stays at the end, so returning from the detail shows the same
   * form that was typed; a prefix mark stays in front, as before.
   */
  function queryFor(text, panel) {
    return queryWithMark(text, markOf(panel));
  }

  /**
   * The question inside the panel query, with one trigger mark removed.
   *
   * The follow-up input is the same input the panel always has, so the typed
   * question still arrives through `panel.query`. The prefix wins when both ends
   * carry a mark, matching how the matcher stripped one character before it
   * handed the text to the view.
   */
  function questionOf(panel) {
    const query = typeof panel.query === "string" ? panel.query : "";
    const prefix = askTriggerOf(query);
    if (prefix !== null) return query.slice(prefix.length).trim();
    const suffix = askSuffixOf(query);
    if (suffix !== null) return query.slice(0, -suffix.length).trim();
    return query.trim();
  }

  /**
   * One history row. The badge only appears for states that need a word:
   * a finished answer is the normal case.
   *
   * A thread is titled by its first question; the row time and badge follow the
   * current turn, so an active follow-up moves the thread to the top without
   * renaming it.
   */
  function historyRow(record, panel) {
    const time = relativeTime(record.startedAt, api.t, panel.now);
    const labelKey = statusLabelKey(record);
    return {
      key: `a:h:${record.id}`,
      title: askRecordTitle(record),
      meta: time === "" ? [] : [{ text: time, className: "dqs-time" }],
      badge: labelKey === null ? null : api.t(labelKey),
      run() {
        followUpId = null;
        followUpMark = null;
        detailId = record.id;
        // The store already announced the new record; this second request
        // makes the detail render even if that announcement is ever flushed
        // before `detailId` was assigned.
        panel.notify();
        panel.setQuery(queryFor(record.question, panel));
      },
    };
  }

  /**
   * Enter the follow-up mode for one record.
   *
   * The query is reseeded with the trigger and one trailing space, which keeps
   * the same mode and detail on screen while giving the user a blank question.
   * The space stops a typed leading mark from forming the records trigger.
   * The caret is requested explicitly because the shell must not infer what an
   * editable content view means.
   */
  function followUp(record, panel) {
    if (!canFollowUp(record)) return;
    followUpId = record.id;
    detailId = record.id;
    followUpMark = markOf(panel);
    // The trailing space separates the unlocked trigger from the next typed
    // character, so a follow-up that starts with a mark cannot form "??".
    panel.setQuery(`${followUpMark.mark} `, { caret: "end" });
    panel.notify();
  }

  /**
   * Open one existing record in the detail view.
   *
   * The records mode calls this after switching to the owning session. The
   * query lands on the single-prefix ask view so the existing detail renderer
   * and actions take over, and Esc returns to that session's local list.
   */
  function openRecord(record, panel) {
    if (record === null || record === undefined || typeof record.id !== "string") return false;
    if (store.find(record.id) === null) return false;
    followUpId = null;
    followUpMark = null;
    detailId = record.id;
    panel.setError(null);
    panel.setQuery(queryWithMark(record.question, { mark: "?", isSuffix: false }));
    panel.notify();
    return true;
  }

  /**
   * Reseed the locked input after the record's current question changed.
   *
   * Regenerating a thread resets it to the first question; the detail stays on
   * screen, so only the input text needs to follow the record.
   */
  function reseed(record, panel) {
    if (detailId !== record.id) return;
    panel.setQuery(queryFor(record.question, panel));
  }

  /** Refuse a follow-up at the concurrency cap, with the ask row's text. */
  function refuseFollowUp(panel) {
    const limits = store.caps();
    panel.setError(
      api.t("askAtCap", {
        global: limits.maxConcurrent,
        session: limits.maxPerSession,
      }),
    );
  }

  function detailView(record, panel) {
    const id = record.id;
    const isFollowUp = followUpId === id;
    return {
      placeholder: isFollowUp ? api.t("placeholderFollowUp") : api.t("placeholderAsk"),
      searchAria: api.t("searchAriaAsk"),
      listLabel: api.t("listLabelAsk"),
      rows: [],
      // A detail view is not an empty list: the panel renders the component
      // instead of the listbox, and an empty `rows` array keeps every other
      // consumer of the view shape honest.
      content: { kind: "ask", props: { id, followUp: isFollowUp } },
      footer: { kind: "ask", props: { id, followUp: isFollowUp } },
      inputLocked: !isFollowUp,
      hints: [],
      count: "",
      // No `back` field on purpose: the shell offers a click on a locked input
      // to content views that declare one, and this detail has exactly one
      // exit, Esc.
      keydown(event, context) {
        // Read the record again instead of trusting the render: a late chunk
        // may have changed what the record allows since the view was built.
        const live = store.find(id) ?? record;
        const native = event.nativeEvent ?? event;
        // Escape goes up one level: a follow-up returns to the locked
        // question, a detail clears back to the trigger and returns to the
        // list, and the list closes the panel through the shell's unhandled
        // path.
        if (native.key === "Escape") {
          back(context);
          return true;
        }
        // While the follow-up input is editable every letter belongs to the
        // question, including `a`; only Enter submits. The mode is read from
        // the mutable field so a stale render cannot append twice.
        if (followUpId === id) {
          if (native.key !== "Enter") return false;
          if (native.isComposing === true || native.keyCode === 229) return false;
          if (native.repeat === true) return false;
          if (native.metaKey === true || native.ctrlKey === true || native.altKey === true) {
            return false;
          }
          const question = questionOf(panel);
          if (question === "") return true;
          if (!store.canAsk(live.sessionId)) {
            refuseFollowUp(panel);
            return true;
          }
          const created = store.append(
            live.sessionId,
            id,
            question,
            buildPendingContext(panel.pending, live.sessionId),
          );
          if (created === null || created === undefined) {
            panel.setError(api.t("askFailed"));
            return true;
          }
          followUpId = null;
          followUpMark = null;
          panel.setQuery(queryFor(question, panel));
          panel.notify();
          return true;
        }
        const action = detailKeyAction(native, {
          isEditable: isEditableTarget(event.target),
          isRunning: isRunning(live),
          canCopy: canCopy(live),
          canRegenerate: canRegenerate(live),
          canFork: canFork(live),
          canFollowUp: canFollowUp(live),
          canReset: canReset(live),
          isForking: ui.getSnapshot().forking,
        });
        if (action === null) return false;
        if (action === "stop") actions.stop(live);
        else if (action === "copy") void actions.copy(live);
        else if (action === "regenerate") actions.regenerate(live);
        else if (action === "reset") void actions.reset(live);
        else if (action === "fork") void actions.fork(live);
        else if (action === "followUp") actions.followUp(live);
        return true;
      },
    };
  }

  function view(state, panel) {
    const currentId = panel.currentSessionId ?? null;
    if (typeof currentId === "string" && currentId !== "") store.ensureSession(currentId);

    const detail = detailId === null ? null : store.find(detailId);
    if (detailId !== null && detail === null) detailId = null;
    if (followUpId !== null && store.find(followUpId) === null) {
      followUpId = null;
      followUpMark = null;
    }
    if (detail !== null) return detailView(detail, panel);

    const entries = entriesOf(currentId);
    const running = store.runningCount(currentId);
    const atCap = !store.canAsk(currentId);
    const limits = store.caps();
    const text = typeof state?.text === "string" ? state.text.trim() : "";
    const rows = [];

    // The ask row is only honest when there is a session to ask in and a
    // question to send. It carries no `action` flag so typing keeps it as the
    // default row. The cap disables the row instead of failing after Enter.
    if (text !== "" && currentId !== null) {
      rows.push({
        key: "a:q",
        title: api.t("askRow", { question: text }),
        meta: atCap
          ? [
              {
                text: api.t("askAtCap", {
                  global: limits.maxConcurrent,
                  session: limits.maxPerSession,
                }),
              },
            ]
          : running > 0
            ? [{ text: api.t("askBusy") }]
            : [],
        run:
          atCap === true
            ? undefined
            : () => {
                const record = store.ask(
                  currentId,
                  text,
                  buildPendingContext(panel.pending, currentId),
                );
                if (record === null || record === undefined) return;
                followUpId = null;
                followUpMark = null;
                detailId = record.id;
                // The store already announced the new record; this second
                // request makes the detail render even if that announcement is
                // ever flushed before `detailId` was assigned.
                panel.notify();
                panel.setQuery(queryFor(text, panel));
              },
      });
    }
    for (const record of entries) rows.push(historyRow(record, panel));

    let emptyText = null;
    if (currentId === null) emptyText = api.t("askNoSession");
    else if (rows.length === 0) emptyText = api.t("emptyAsk");

    // With no text typed the running requests are invisible otherwise: the
    // list just looks like it has no way to ask anything.
    const note =
      running > 0 && text === "" ? api.t("askRunningNote", { count: running }) : null;

    const hints = [];
    // One word for Enter in every side-question state: it sends the ask row,
    // opens a history row, or sends the follow-up. The hint only appears when
    // a row can actually run, so a query typed without a session or one
    // blocked by the cap promises nothing.
    if (rows.some((row) => typeof row.run === "function")) {
      hints.push({ keys: ["Enter"], label: api.t("hintAskConfirm") });
    }
    hints.push({ keys: ["Esc"], label: api.t("hintClose") });

    return {
      placeholder: api.t("placeholderAsk"),
      searchAria: api.t("searchAriaAsk"),
      listLabel: api.t("listLabelAsk"),
      rows,
      emptyText,
      note,
      hints,
      count: api.t("countAsk", { count: entries.length }),
    };
  }

  return {
    view,
    followUp,
    openRecord,
    reseed,
    getDetailId: () => detailId,
  };
}
