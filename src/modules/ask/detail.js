/* Side-question detail and its action bar, rendered inside the switcher card. */

import React from "react";
import * as primitives from "@deepseek-ai/dsh-client-ui-primitives";
import { ASK_DETAIL_STYLE } from "./detail-styles.js";
import {
  canCopy,
  canFollowUp,
  canFork,
  canRegenerate,
  canReset,
  displayReasoning,
  isRunning,
  reasoningSummary,
  statusLabelKey,
} from "./logic.js";

const h = React.createElement;

/** Stable think icon shared by every rendered block, like the chat row's. */
const THINK_ICON = h(primitives.IconThinkOutlineRegular, { size: 14 });

/** Stable no-op used while the mount surface is missing a subscription. */
function noopSubscribe() {
  return () => {};
}

/**
 * Format one usage object for the detail status row.
 *
 * Providers disagree about which counters they report, so each field is summed
 * with a zero fallback. An empty object renders nothing at all: the row must
 * not claim "0 0" for a provider that simply omits usage.
 */
function formatUsage(usage, t) {
  if (usage === null || typeof usage !== "object") return "";
  const input =
    Number(usage.inputTokens ?? 0) +
    Number(usage.cacheReadTokens ?? 0) +
    Number(usage.cacheWriteTokens ?? 0);
  const output = Number(usage.outputTokens ?? 0);
  if (!Number.isFinite(input) || !Number.isFinite(output)) return "";
  if (input === 0 && output === 0) return "";
  return `${t("usageInput")} ${input} · ${t("usageOutput")} ${output}`;
}

/**
 * The attempt cap one retry row prints.
 *
 * Always mode has no finite budget, so it prints the same infinite sign the
 * official chat row prints instead of inventing a number.
 */
function retryMaximumOf(retry) {
  return retry.mode === "always" || typeof retry.maxRetries !== "number"
    ? "∞"
    : String(retry.maxRetries);
}

/** Whole seconds a delay prints, rounded up the way official retry rows count. */
function retrySeconds(milliseconds) {
  return Math.max(1, Math.ceil(milliseconds / 1000));
}

/** Seconds left in a scheduled retry, never below one while the wait is open. */
function retrySecondsLeft(retry, at) {
  const scheduledAt = retry.scheduledAt > 0 ? retry.scheduledAt : at;
  return retrySeconds(scheduledAt + retry.delayMs - at);
}

/**
 * The failure reason the expanded retry row prints.
 *
 * The official retry row replaces the provider text for a handful of account,
 * quota, and authentication codes with localized copy while transport and rate
 * limit failures keep their raw message. Keeping the same mapping means one
 * failure reads the same way in the chat panel and in a side question.
 */
function retryFailureReason(failure, t) {
  const code = typeof failure?.code === "string" ? failure.code : "";
  const message = typeof failure?.message === "string" ? failure.message : "";
  if (code === "ACCOUNT_SIGNED_OUT") return t("askRetryFailureAccountSignedOut");
  if (code === "INTERRUPTED") return t("askRetryFailureInterrupted");
  if (code === "ACCOUNT_SIGN_IN_REQUIRED") return t("askRetryFailureAccountSignInRequired");
  if (code === "QUOTA" || code === "ACCOUNT_QUOTA") return t("askRetryFailureQuota");
  return code === "AUTH" ? t("askRetryFailureAuth") : message;
}

/**
 * The leading glyph the official retry row shows.
 *
 * An empty model reply is a warning whatever the retry state says; otherwise a
 * retry that finally failed switches from WiFi to offline. A DSH without the
 * icon primitives still gets a text-only row instead of a missing component
 * throwing inside the detail.
 */
function retryGlyph(retry, failed) {
  const code = typeof retry.failure?.code === "string" ? retry.failure.code : "";
  const glyph =
    code === "EMPTY_RESPONSE"
      ? primitives.IconWarningOutlineRegular
      : failed
        ? primitives.IconWifiOffOutlineRegular
        : primitives.IconWifiOutlineRegular;
  return glyph === undefined || glyph === null ? null : h(glyph);
}

/**
 * The retry chain for one turn, rendered like the 0.3.0-rc.2 chat retry row.
 *
 * The row uses the official DisclosureRow primitive: a leading WiFi, WiFi-off,
 * or warning glyph, the attempt title, a decorated dot, and the countdown in
 * its own span. While the retry waits out its backoff or the next attempt is in
 * flight, the row reads as retrying and shimmers; once the record settles it
 * keeps the started or cancelled wording so the transcript still explains the
 * delay. The expanded block prints the retry delay in milliseconds and the
 * failure that admitted the retry, the pair a reader needs to tell a rate limit
 * from a transport error. It never carries the official Inspect button because
 * a side question keeps no request inspector record to open.
 *
 * The timestamp comes from the host record, so the countdown survives a page
 * reconnect in the middle of a backoff instead of restarting from the full
 * delay. The timer only runs while the retry is scheduled; a started or
 * cancelled row keeps the scheduled delay in its progress span like the
 * official row. `running` and `status` are the owning record's state: the
 * former turns a started retry into the in-flight state, the latter decides
 * whether a started retry ended in failure and shows the offline glyph.
 */
export function AskRetryRow({ retry, running = false, status = "", t }) {
  const [open, setOpen] = React.useState(false);
  const toggle = React.useCallback(() => {
    setOpen((value) => !value);
  }, []);
  const [now, setNow] = React.useState(Date.now());
  const scheduled = retry.state === "scheduled";
  React.useEffect(() => {
    if (!scheduled) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [scheduled, retry.scheduledAt, retry.delayMs]);

  const maximum = retryMaximumOf(retry);
  const inFlight = retry.state === "started" && running === true;
  const retrying = scheduled || inFlight;
  const label = retrying
    ? t("askRetryActive")
    : retry.state === "cancelled"
      ? t("askRetryCancelled")
      : retry.state === "started"
        ? t("askRetryStarted")
        : t("askRetryScheduled");
  const seconds = scheduled ? retrySecondsLeft(retry, now) : retrySeconds(retry.delayMs);
  const statusText = t("askRetryStatus", {
    label,
    retry: retry.retry,
    maximum,
    seconds,
  });
  const title = t("askRetryTitle", { label, retry: retry.retry, maximum });
  const remaining = t("askRetryCountdown", { seconds });
  const failed = retry.state === "started" && status === "error";
  const failure = retryFailureReason(retry.failure, t);

  return h(
    "div",
    {
      className: "dqs-ask-retry",
      "data-retry-row": "",
      "data-active": retrying || undefined,
      "data-failed": failed || undefined,
    },
    h(
      "span",
      { className: "dqs-sr-only", role: "status", "aria-atomic": "true" },
      statusText,
    ),
    h(
      primitives.DisclosureRow,
      {
        icon: retryGlyph(retry, failed),
        title,
        rowClassName: "dqs-ask-retry-row",
        leadingClassName: "dqs-ask-retry-leading",
        titleClassName: "dqs-ask-retry-title",
        running: retrying,
        open,
        expandable: true,
        expandOnRowClick: true,
        keepContentWhenOpen: true,
        onToggle: toggle,
        collapsedContent: [
          h("span", {
            key: "separator",
            className: "dqs-ask-retry-separator",
            "data-shimmer-decoration": true,
            "aria-hidden": "true",
          }),
          h("span", { key: "progress", className: "dqs-ask-retry-progress" }, remaining),
        ],
      },
      h(
        "div",
        { className: "dqs-ask-retry-details" },
        h(
          "div",
          null,
          h("span", { className: "dqs-ask-retry-label" }, t("askRetryDelay")),
          t("askRetryDelayValue", { milliseconds: Math.round(retry.delayMs) }),
        ),
        h(
          "div",
          null,
          h("span", { className: "dqs-ask-retry-label" }, t("askRetryFailure")),
          failure,
        ),
      ),
    ),
  );
}

/**
 * Read one record from the mount's store.
 *
 * The store replaces a record object on every patch, so the snapshot is stable
 * between notifications and React can tear-free re-read it while an answer
 * streams. A missing store (a mount that never published one) resolves null
 * instead of throwing, which keeps one broken surface from taking the panel
 * down; the shell still renders what the view returned.
 */
function useAskRecord(instance, id) {
  const store = instance !== null && typeof instance === "object" ? instance.store : null;
  const subscribe = React.useCallback(
    (listener) =>
      typeof store?.subscribe === "function" ? store.subscribe(listener) : noopSubscribe(),
    [store],
  );
  const getSnapshot = React.useCallback(
    () => (typeof store?.find === "function" ? store.find(id) : null),
    [store, id],
  );
  return React.useSyncExternalStore(subscribe, getSnapshot);
}

/** Read the mount's copy and fork feedback snapshot. */
function useAskUi(instance) {
  const ui = instance !== null && typeof instance === "object" ? instance.ui : null;
  const subscribe = React.useCallback(
    (listener) =>
      typeof ui?.subscribe === "function" ? ui.subscribe(listener) : noopSubscribe(),
    [ui],
  );
  const getSnapshot = React.useCallback(
    () => (typeof ui?.getSnapshot === "function" ? ui.getSnapshot() : NO_UI),
    [ui],
  );
  return React.useSyncExternalStore(subscribe, getSnapshot);
}

/** What the footer reads before or without a mount ui store. */
const NO_UI = Object.freeze({ copied: false, copyFailed: false, forking: false });

/**
 * Copy the shared Markdown renderer needs for code blocks and footnotes.
 *
 * The primitive only reads these labels when the answer actually contains a
 * fenced block or a footnote, but a missing code object throws in those cases,
 * so the full shape is always supplied. The identity of the returned object is
 * part of the contract: the streaming parser is keyed on the labels reference,
 * so a fresh object per streamed chunk would rebuild the parser and re-parse
 * the whole answer. The cache below is keyed by the translated strings, which
 * gives one object per language and keeps a language switch cheap.
 */
let labelCache = null;

function markdownLabels(t) {
  const values = [
    t("askCodeCopy"),
    t("askCodeCopied"),
    t("askCodeTitle"),
    t("askCodeWrap"),
    t("askCodeUnwrap"),
    t("askFootnotes"),
  ];
  if (
    labelCache !== null &&
    labelCache.values.every((value, index) => value === values[index])
  ) {
    return labelCache.labels;
  }
  const [copyLabel, copiedLabel, codeLabel, wrapLabel, unwrapLabel, footnotes] = values;
  const labels = {
    code: {
      copyLabel,
      copiedLabel,
      toolbarLabels: { codeLabel, wrapLabel, unwrapLabel },
    },
    footnotes,
  };
  labelCache = { values, labels };
  return labels;
}

/**
 * One action in the detail bar: the panel's keycap plus a clickable label.
 *
 * The key reuses the keycap class the list footer already uses, so both bars
 * share one hint language and the panel font instead of the monospace `kbd`
 * default.
 */
function ActionButton({ key, label, keyLabel, shortcut, onClick, disabled }) {
  return h(
    "button",
    {
      key,
      type: "button",
      className: "dqs-ask-btn",
      disabled: disabled === true,
      "aria-keyshortcuts": shortcut,
      onClick,
    },
    keyLabel === null || keyLabel === undefined
      ? null
      : h("kbd", { className: "dqs-keycap" }, keyLabel),
    h("span", null, label),
  );
}

/**
 * One settled exchange shown above the live turn.
 *
 * Prior answers render as plain Markdown, not a live region: only the current
 * answer streams. A stopped or failed turn keeps its badge and error so the
 * transcript does not read as if every earlier question was answered fully.
 *
 * This is a plain element builder rather than a component because the detail
 * already owns the transcript's state and the test harness renders the tree
 * synchronously.
 */
function askTurnElement(turn, t, labels, key, thinking) {
  const labelKey = statusLabelKey(turn);
  const answer = typeof turn.answer === "string" ? turn.answer : "";
  // A settled turn keeps the reasoning it streamed with, so the reader can
  // reopen the thinking that led to an earlier answer. The block is collapsed
  // like the live one; its open flag belongs to the detail, which is why it is
  // passed in instead of living here.
  const reasoning = displayReasoning(turn.reasoning);
  return h(
    "div",
    { key, className: "dqs-ask-turn" },
    h(
      "div",
      { className: "dqs-ask-turn-head" },
      h(
        "span",
        { className: "dqs-ask-turn-question" },
        t("askTurnQuestion", { question: turn.question }),
      ),
      labelKey === null ? null : h("span", { className: "dqs-ask-badge" }, t(labelKey)),
    ),
    turn.retry === null || turn.retry === undefined
      ? null
      : h(AskRetryRow, {
          key: "retry",
          retry: turn.retry,
          status: turn.status,
          t,
        }),
    reasoning === ""
      ? null
      : AskThinkingBlock({
          text: reasoning,
          running: false,
          open: thinking.open,
          onToggle: thinking.onToggle,
          t,
          labels,
        }),
    answer === ""
      ? h("span", { className: "dqs-ask-meta" }, t("askEmptyAnswer"))
      : h(primitives.MarkdownText, {
          text: answer,
          streaming: false,
          labels,
        }),
    turn.error === null || turn.error === undefined
      ? null
      : h("div", { className: "dqs-ask-turn-error" }, turn.error),
  );
}

/**
 * A stable key for one settled turn's expansion state.
 *
 * History only grows and is cleared by a reset, so the index is stable for the
 * lifetime of a turn. The start time and question distinguish turns; the detail
 * also clears the open set when a reset empties the transcript, because the
 * host keeps the record's start time across that reset.
 */
function historyTurnKey(turn, index) {
  const startedAt =
    typeof turn.startedAt === "number" ? String(turn.startedAt) : `index-${String(index)}`;
  return `${String(index)}:${startedAt}:${String(turn.question ?? "")}`;
}

/**
 * The model's own reasoning for one record, collapsed until the reader opens it.
 *
 * The collapsed row mirrors the chat panel's reasoning row: a think icon, a
 * fixed title, the latest completed paragraph's first line while streaming, and
 * the opening line once settled. The body renders Markdown through the same
 * primitive as the answer, so code blocks and math look the same in both
 * places. The block sits outside the answer's live region: announcing every
 * reasoning token would bury the answer a screen reader is waiting for.
 *
 * The expansion flag is a parameter rather than local state so the detail owns
 * it for both the live turn and every settled turn in the transcript. A new
 * attempt starts collapsed instead of carrying the previous turn's choice.
 */
export function AskThinkingBlock({ text, running, open, onToggle, t, labels }) {
  const summary = reasoningSummary(text, running);

  const collapsedContent = h(
    React.Fragment,
    null,
    h("span", {
      className: "dqs-ask-think-separator",
      "data-shimmer-decoration": true,
      "aria-hidden": "true",
    }),
    h(
      "span",
      { className: "dqs-ask-think-summary", "data-streaming": running || undefined },
      h(
        "span",
        { className: "dqs-ask-think-summaryText" },
        h(primitives.TextShimmer, null, summary),
      ),
    ),
  );

  return h(
    "div",
    {
      className: "dqs-ask-think",
      "data-expanded": open || undefined,
      "data-preview": summary !== "" || undefined,
    },
    h(
      primitives.DisclosureRow,
      {
        rowClassName: "dqs-ask-think-row",
        leadingClassName: "dqs-ask-think-leading",
        titleClassName: "dqs-ask-think-title",
        icon: THINK_ICON,
        title: t("askThinkingTitle"),
        running,
        open,
        expandable: true,
        expandOnRowClick: true,
        onToggle,
        collapsedContent,
      },
      open
        ? h(
            "div",
            { className: "dqs-ask-think-body" },
            h(primitives.MarkdownText, {
              text,
              streaming: running,
              labels,
              variant: "compact",
            }),
          )
        : null,
    ),
  );
}

/**
 * Move keyboard focus off the shared input and onto the answer area.
 *
 * The answer container is scrollable and focusable, so focusing it lets the
 * browser's own arrow, page, home, and end keys scroll the answer, while the
 * locked question input is left without a caret. `preventScroll` keeps the
 * reader's current position; old engines without the options object still get
 * a plain focus call.
 */
function focusAnswer(node) {
  if (node === null) return;
  try {
    node.focus({ preventScroll: true });
  } catch {
    node.focus();
  }
}

/**
 * The answer for one record.
 *
 * The scroll container itself is focusable: after the panel sends a question
 * the caret lands here, so the browser's own arrow, page, home, and end keys
 * scroll the answer instead of the list behind it. The answer area is a
 * polite live region, so a screen reader hears the stream settle rather than
 * every token.
 *
 * Auto-follow only runs while the reader is already at the bottom. Scrolling up
 * to reread an earlier paragraph must not be undone by the next chunk.
 *
 * The component renders the ask module's own stylesheet beside the detail: the
 * panel shell styles only its generic card chrome, while the detail body, retry
 * row, thinking disclosure, and the footer that shares this open view all
 * belong to this module.
 */
export function AskDetail({ descriptor, instance, t }) {
  const id = descriptor?.props?.id ?? null;
  const followUpMode = descriptor?.props?.followUp === true;
  const record = useAskRecord(instance, id);
  const answer = record === null ? "" : record.answer;
  const status = record === null ? "" : record.status;
  // Reasoning arrives before, between, and after answer chunks; only the
  // display form matters here, so a signature-only prefix counts as empty.
  const reasoning = record === null ? "" : displayReasoning(record.reasoning);
  const history =
    record === null || !Array.isArray(record.history) ? [] : record.history;
  // A retry state change can replace the answer with an empty one, so the
  // follow-at-bottom rule needs this as a dependency of its own.
  const retryState =
    record === null || record.retry === null || record.retry === undefined
      ? ""
      : `${record.retry.state}:${String(record.retry.retry)}`;

  const scrollRef = React.useRef(null);
  const followRef = React.useRef(true);
  // The live turn changes when a follow-up starts, even though the detail
  // stays mounted on the same record id. Keying the open flag by the turn, not
  // the record, makes the new reasoning start collapsed like a freshly opened
  // record instead of inheriting the previous turn's choice.
  const turnKey =
    record === null
      ? ""
      : `${record.id}:${String(record.startedAt ?? "")}:${String(record.question ?? "")}`;
  const [thinking, setThinking] = React.useState({ key: "", open: false });
  const [openHistory, setOpenHistory] = React.useState(new Set());
  const thinkingOpen = thinking.key === turnKey ? thinking.open : false;
  const running = isRunning(record);
  const labels = markdownLabels(t);

  // A regenerate or reset keeps the same record and question but starts a new
  // attempt. Collapse the live reasoning then, so the new stream does not open
  // a block the reader expanded for the previous answer. The state key above
  // covers a follow-up, which changes the question without a status edge.
  React.useEffect(() => {
    if (running) setThinking({ key: turnKey, open: false });
  }, [running, turnKey]);

  // A reset drops every settled turn; the next thread may reuse a key from the
  // old one because the host keeps the record's start time. Clear the open set
  // when the transcript empties so an old expansion cannot leak into it.
  React.useEffect(() => {
    if (history.length === 0) setOpenHistory(new Set());
  }, [history.length]);

  React.useEffect(() => {
    focusAnswer(scrollRef.current);
  }, []);

  // Confirming or cancelling a follow-up locks the shared input again without
  // remounting this detail, so the mount effect above never runs a second time
  // and the read-only textarea would keep focus and its caret. Returning focus
  // to the answer area on the way out restores keyboard scrolling and the
  // action letters. The ref remembers the previous mode so only a real
  // follow-up exit moves focus; an unrelated re-render does not.
  const wasFollowUp = React.useRef(followUpMode);
  React.useEffect(() => {
    const previous = wasFollowUp.current;
    wasFollowUp.current = followUpMode;
    if (!previous || followUpMode) return;
    focusAnswer(scrollRef.current);
  }, [followUpMode]);

  React.useEffect(() => {
    const node = scrollRef.current;
    if (node === null || !followRef.current) return;
    node.scrollTop = node.scrollHeight;
  }, [answer, reasoning, status, history.length, retryState]);

  if (record === null) return null;

  const onScroll = () => {
    const node = scrollRef.current;
    if (node === null) return;
    followRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
  };

  const toggleThinking = () => {
    setThinking({ key: turnKey, open: !thinkingOpen });
  };
  const toggleHistoryThinking = (key) => {
    setOpenHistory((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const usage = formatUsage(record.usage, t);
  const labelKey = statusLabelKey(record);

  const badges = [];
  if (record.model !== "") {
    badges.push(h("span", { key: "model", className: "dqs-ask-meta" }, record.model));
  }
  // The host names the level it actually ran, so a floored request shows the
  // level behind the answer instead of the one the user picked.
  if (typeof record.effort === "string" && record.effort !== "") {
    const effort =
      typeof record.effortName === "string" && record.effortName !== ""
        ? record.effortName
        : record.effort;
    badges.push(h("span", { key: "effort", className: "dqs-ask-meta" }, effort));
  }
  if (usage !== "") {
    badges.push(h("span", { key: "usage", className: "dqs-ask-meta" }, usage));
  }
  if (labelKey !== null) {
    badges.push(
      h("span", { key: "badge", className: "dqs-ask-badge" }, t(labelKey)),
    );
  }

  let body = null;
  if (
    running &&
    answer === "" &&
    reasoning === "" &&
    record.retry?.state !== "scheduled"
  ) {
    // No content has arrived yet, so this must not claim the model is thinking:
    // the wait may be the network, the host, or the provider's queue. The chat
    // panel's own pre-first-token label is "analyzing the request", so the two
    // surfaces name the same state the same way. A scheduled retry already
    // explains the wait above the answer, so the two lines are not stacked.
    body = h(
      "span",
      { className: "dqs-ask-waiting" },
      h(
        "span",
        { className: "dqs-ask-waiting-icon" },
        h("span", { className: "dqs-ask-dot", "aria-hidden": "true" }),
      ),
      t("askWaiting"),
    );
  } else if (answer !== "") {
    // The session panel and a side question render answers with the same
    // primitive, so links, tables, math, and code blocks look the same and only
    // the card around them belongs to this plugin. Streaming has to be passed
    // through: the settled pass is the one that finishes math and file mentions.
    body = h(primitives.MarkdownText, {
      text: answer,
      streaming: running,
      labels,
    });
  } else if (record.status === "done") {
    body = h("span", { className: "dqs-ask-meta" }, t("askEmptyAnswer"));
  }

  return h(
    React.Fragment,
    null,
    h("style", { key: "ask-detail-style" }, ASK_DETAIL_STYLE),
    h(
      "div",
      {
        className: "dqs-ask-detail",
        ref: scrollRef,
        tabIndex: 0,
        role: "group",
        "aria-label": t("askAnswerLabel"),
        onScroll,
      },
      history.length === 0
        ? null
        : h(
            "div",
            { className: "dqs-ask-history" },
            history.map((turn, index) => {
              const key = historyTurnKey(turn, index);
              return askTurnElement(turn, t, labels, `turn-${String(index)}`, {
                open: openHistory.has(key),
                onToggle: () => toggleHistoryThinking(key),
              });
            }),
          ),
      badges.length === 0
        ? null
        : h("div", { className: "dqs-ask-status" }, badges),
      record.retry === null || record.retry === undefined
        ? null
        : h(AskRetryRow, {
            key: "retry",
            retry: record.retry,
            running,
            status: record.status,
            t,
          }),
      reasoning === ""
        ? null
        : AskThinkingBlock({
            text: reasoning,
            running,
            open: thinkingOpen,
            onToggle: toggleThinking,
            t,
            labels,
          }),
      h(
        "div",
        {
          className: "dqs-ask-answer",
          "aria-live": "polite",
          "aria-busy": running ? "true" : "false",
        },
        body,
      ),
      record.error === null
        ? null
        : h(
            "div",
            { className: "dqs-ask-error", role: "alert" },
            h("div", { className: "dqs-ask-error-title" }, t("askFailed")),
            h("div", null, record.error),
          ),
    ),
  );
}

/**
 * The detail's action bar.
 *
 * It replaces the panel's default hints and count. A settled record keeps the
 * fixed A, C, X, R, F order; Follow up and Copy stay in place as disabled
 * actions when they do not apply, so X stays third even without an answer.
 * Fork is still omitted when it cannot act because it follows X and R. Running
 * keeps only the stop action. Every action is also reachable by letter, so a
 * keyboard user never has to tab here. The bar reuses the list footer's keycap
 * hints: actions on the left, the Esc exit on the right, and no button frame
 * of its own.
 *
 * The follow-up bar is the one state that still names Enter: the input above it
 * is editable and Enter sends the typed question. The settled bar has no Enter
 * action to name, so it only shows the way out.
 *
 * Copy feedback comes from the mount ui store, and a record id or status change
 * clears it: a new answer makes an earlier "Copied" a lie.
 */
export function AskFooter({ descriptor, instance, t }) {
  const id = descriptor?.props?.id ?? null;
  const followUpMode = descriptor?.props?.followUp === true;
  const record = useAskRecord(instance, id);
  const ui = useAskUi(instance);
  const actions =
    instance !== null && typeof instance === "object" ? instance.actions : null;

  const recordId = record === null ? null : record.id;
  const recordStatus = record === null ? null : record.status;
  React.useEffect(() => {
    if (instance !== null && typeof instance === "object") {
      instance.ui?.clearCopy?.();
    }
  }, [instance, recordId, recordStatus]);

  if (record === null || actions === null || actions === undefined) return null;

  // The follow-up input is the panel's own input, so Enter is the send key the
  // panel already handles; the bar still names it, like every other mode's
  // footer names its primary key. Esc is the single cancel path because every
  // letter belongs to the question. The typed text lives in the shell, not
  // here.
  if (followUpMode) {
    return h(
      "div",
      { className: "dqs-ask-footer" },
      h(
        "div",
        { className: "dqs-ask-actions" },
        h(
          "span",
          { className: "dqs-ask-hint" },
          h("kbd", { className: "dqs-keycap" }, "Enter"),
          t("hintAskConfirm"),
        ),
      ),
      h(
        "span",
        { className: "dqs-ask-hint" },
        h("kbd", { className: "dqs-keycap" }, "Esc"),
        t("askFollowUpCancel"),
      ),
    );
  }

  const running = isRunning(record);
  const buttons = [];
  if (running) {
    buttons.push(
      ActionButton({
        key: "stop",
        label: t("askStop"),
        keyLabel: "S",
        shortcut: "s",
        onClick: () => actions.stop(record),
      }),
    );
  } else {
    // The first two slots stay in place so X is always the third hint. A
    // record without an answer cannot follow up or copy, and disabling the
    // actions says why instead of letting the bar reflow around the gap.
    buttons.push(
      ActionButton({
        key: "followUp",
        label: t("askFollowUp"),
        keyLabel: "A",
        shortcut: "a",
        onClick: () => actions.followUp(record),
        disabled: !canFollowUp(record),
      }),
    );
    const copyLabel = ui.copied
      ? t("askCopied")
      : ui.copyFailed
        ? t("askCopyFailed")
        : t("askCopy");
    buttons.push(
      ActionButton({
        key: "copy",
        label: copyLabel,
        keyLabel: "C",
        shortcut: "c",
        onClick: () => {
          void actions.copy(record);
        },
        disabled: !canCopy(record),
      }),
    );
    buttons.push(
      ActionButton({
        key: "regenerate",
        label: t("askRegenerate"),
        keyLabel: "X",
        shortcut: "x",
        onClick: () => actions.regenerate(record),
        disabled: !canRegenerate(record),
      }),
    );
    buttons.push(
      ActionButton({
        key: "reset",
        label: t("askReset"),
        keyLabel: "R",
        shortcut: "r",
        onClick: () => {
          void actions.reset(record);
        },
        disabled: !canReset(record),
      }),
    );
    if (canFork(record)) {
      buttons.push(
        ActionButton({
          key: "fork",
          label: ui.forking ? t("askForking") : t("askFork"),
          keyLabel: "F",
          shortcut: "f",
          onClick: () => {
            void actions.fork(record);
          },
          disabled: ui.forking,
        }),
      );
    }
  }
  // The actions sit side by side like the list footer's hints: the keycap and
  // the label inside each action, one gap between actions. The exit is not an
  // action: Esc is the only way out and the hint on the right names it.
  return h(
    "div",
    { className: "dqs-ask-footer" },
    h("div", { className: "dqs-ask-actions" }, buttons),
    h(
      "span",
      { className: "dqs-ask-hint" },
      h("kbd", { className: "dqs-keycap" }, "Esc"),
      t("askBack"),
    ),
  );
}
