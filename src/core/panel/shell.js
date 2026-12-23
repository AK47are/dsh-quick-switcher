/* Panel shell: input, selection, keyboard, and the mounted module surfaces. */

import React from "react";
import { modeSeedsOf } from "../lib/mode-seeds.js";
import { createPointerGate, getPointerBaseline } from "./pointer.js";
import { digitRowIndex } from "./digit-jump.js";
import { INPUT_MIN_HEIGHT, inputBoxMetrics, normalizeQueryInput } from "./input.js";
import { CloseGlyph, RowView, SearchGlyph } from "./rows.js";
import { resolveSelection } from "./selection.js";
import { Hints } from "./hints.js";
import { STYLE } from "./styles.js";
import { viewTranslator } from "./view-translator.js";

const h = React.createElement;

/** First row the caret may land on; action rows such as 新建会话 are skipped. */
function firstContentIndex(rows) {
  const index = rows.findIndex((row) => row.action !== true);
  return index < 0 ? 0 : index;
}

/**
 * The panel itself.
 *
 * The shell owns what every mode shares: the input, selection, hover gating,
 * keyboard, focus restore, and the frame around the list. It never computes a
 * domain projection; the mounted modules resolve the view from the query and
 * the shell only renders what came back. A view that carries `content` replaces
 * the list, and its module owns the letter keys through `keydown`. A list view
 * may claim a key the same way before the shared navigation runs, which is how
 * the "=" path mode turns Tab into a directory drill instead of a focus cycle.
 */
export function SwitcherShell({
  registry,
  controller,
  t,
  translate,
  services,
  get,
  currentSessionId,
  activePanelId,
  pending,
  seed,
  generation,
}) {
  const [query, setQuery] = React.useState(seed);
  const [selected, setSelected] = React.useState(0);
  const [error, setError] = React.useState(null);
  const [notice, setNotice] = React.useState(null);
  const [caretRequest, setCaretRequest] = React.useState(0);
  // A module's store can settle after the synchronous projection; the revision
  // is the shell's answer to `panel.notify()` and the only reason a view is
  // rebuilt without a query or data change.
  const [, bump] = React.useReducer((value) => value + 1, 0);

  const inputRef = React.useRef(null);
  const closeRef = React.useRef(null);
  const cardRef = React.useRef(null);
  const previousFocus = React.useRef(null);
  const skipRestore = React.useRef(false);
  const rowRefs = React.useRef(new Map());
  const mountedRef = React.useRef(null);
  const reportedViewErrors = React.useRef(new Set());

  /**
   * Fit the query box to its soft-wrapped content.
   *
   * The textarea's height must follow the rendered text, not its value's line
   * count: wrapping depends on the card width, so a resize can change the
   * height without the query changing. Writing the one-line height first is
   * what lets `scrollHeight` report the full content after a previous clamp;
   * measuring while the old inline height is still applied would read the
   * clamped box and shrink a five-line input back to five lines forever.
   * Five lines is the cap from `inputBoxMetrics`, and past it the textarea
   * gets its own scrollbar instead of growing the panel header further.
   */
  const fitInput = React.useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = `${INPUT_MIN_HEIGHT}px`;
    const metrics = inputBoxMetrics(input.scrollHeight);
    input.style.height = `${metrics.height}px`;
    input.style.overflowY = metrics.isOverflowing ? "auto" : "hidden";
  }, []);

  React.useLayoutEffect(() => {
    fitInput();
  }, [fitInput, query]);

  React.useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onResize = () => fitInput();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [fitInput]);
  const queryRef = React.useRef(query);
  queryRef.current = query;
  const latest = React.useRef({ currentSessionId, activePanelId, pending });
  latest.current = { currentSessionId, activePanelId, pending };

  // Hover only moves the caret once the pointer really moved. Browsers replay
  // hover events for elements that appear under a stationary pointer, so an
  // unguarded hover would replace the opening row and could also steal the
  // caret when a query reflow puts another row under the same pointer.
  const hoverGate = React.useRef(null);
  if (hoverGate.current === null) {
    hoverGate.current = createPointerGate(getPointerBaseline());
  }

  const titleId = React.useId();
  const listId = React.useId();

  const closePanel = React.useCallback(
    (options = {}) => {
      skipRestore.current = options.restoreFocus === false;
      controller.close();
    },
    [controller],
  );

  /**
   * Replace the query in place, keeping the selection on a named row when the
   * module asks for it. The caret moves to the end when the next view is still a
   * list, or when the caller explicitly asks for it after reseeding an editable
   * input; a content view otherwise focuses its own surface.
   */
  const applyQuery = React.useCallback((nextQuery, options = {}) => {
    setQuery(nextQuery);
    const mounted = mountedRef.current;
    if (mounted === null) return;
    const next = mounted.resolve(nextQuery);
    const rows = next.view.rows;
    if (next.view.content !== null) {
      setSelected(0);
      // A content view normally focuses its own surface. A module that just
      // reseeded an editable input can ask for the caret explicitly, without
      // the shell knowing what the view means by "editable".
      if (options.caret === "end") setCaretRequest((value) => value + 1);
      return;
    }
    const index =
      options.selectedKey === undefined
        ? -1
        : rows.findIndex((row) => String(row.key) === String(options.selectedKey));
    setSelected(index >= 0 ? index : firstContentIndex(rows));
    setCaretRequest((value) => value + 1);
  }, []);

  /**
   * Per-panel context handed to every mounted matcher and provider.
   *
   * The getters read the latest render's props, so a module that captured the
   * context once still sees the displayed session and the now clock change.
   */
  const panel = React.useMemo(
    () => ({
      get currentSessionId() {
        return latest.current.currentSessionId;
      },
      get activePanelId() {
        return latest.current.activePanelId;
      },
      get pending() {
        return latest.current.pending;
      },
      get now() {
        return Date.now();
      },
      get query() {
        return queryRef.current;
      },
      get previousFocus() {
        return previousFocus.current;
      },
      t,
      services,
      get,
      close: closePanel,
      setQuery: applyQuery,
      focusInput: () => inputRef.current?.focus(),
      notify: bump,
      setNotice,
      setError,
    }),
    [t, services, get, closePanel, applyQuery, bump],
  );

  const mounted = React.useMemo(() => registry.mount(panel), [registry, panel]);
  mountedRef.current = mounted;
  React.useEffect(() => () => mounted.dispose(), [mounted]);

  const lastGeneration = React.useRef(generation);
  // A command that reseeds an open panel changes `generation` before `query`
  // catches up. Resolve the new seed on that render so a matcher cannot see the
  // stale query and clear the state the seed just pinned.
  const queryForResolve = lastGeneration.current === generation ? query : seed;
  const resolved = mounted.resolve(queryForResolve);
  const view = resolved.view;
  const rows = view.rows;
  // The default view is also the fallback when every matcher declined. Two
  // cases deserve a specific sentence: no module is switched on at all, and
  // the empty query reaches nothing because the default list is off.
  let emptyText = view.emptyText;
  if (resolved.matcherId === null) {
    const enabledModules = registry.modules().filter((module) => module.isEnabled !== false);
    if (enabledModules.length === 0) emptyText = t("panelAllModulesOff");
    else if (query === "") {
      const modes = modeSeedsOf(enabledModules);
      emptyText =
        modes.length === 0
          ? t("panelNoDefaultListNoModes")
          : t("panelNoDefaultList", { modes });
    }
  }
  const contentShown = view.content !== null;
  const locked = view.inputLocked === true;
  // A content view with an editable input (the follow-up question) is still a
  // plain text field: the listbox is replaced by the view, so neither the role
  // nor aria-controls may point at a list that is not rendered.
  const inputIsCombobox = !locked && !contentShown;
  const contentLookup = contentShown ? mounted.contentFor(view.content.kind) : null;
  const Content = contentLookup?.renderer.content ?? null;
  const footerLookup =
    contentShown && view.footer !== null ? mounted.contentFor(view.footer.kind) : null;
  const Footer = footerLookup?.renderer.footer ?? null;
  // A view kind is registered by one module, so the renderer's copy comes from
  // that module's dictionary and only falls back to the shared one. Handing a
  // content view the core translator would print keys such as `askCopy`.
  const contentT = viewTranslator(translate, t, contentLookup);
  const footerT = viewTranslator(translate, t, footerLookup);

  /** Log a broken view once per matcher and phase, then keep the panel alive. */
  const reportViewError = (phase, error) => {
    const key = `${resolved.matcherId}:${phase}`;
    if (reportedViewErrors.current.has(key)) return;
    reportedViewErrors.current.add(key);
    console.error(
      `[dsh-quick-switcher] matcher "${resolved.matcherId}" failed during ${phase}`,
      error,
    );
  };

  // Commands ask the controller which mode the panel shows; the shell is the
  // only place that knows what the current query resolved to. The published id
  // is the matcher's mode alias, so two spellings of one mode keep the same
  // command behavior.
  React.useEffect(() => {
    controller.setMode(resolved.mode);
  }, [controller, resolved.mode]);

  // The public snapshot carries the edited query; a command can use it to decide
  // whether the panel is already showing the mode it wants.
  React.useEffect(() => {
    controller.setQuery(query);
  }, [controller, query]);

  // A module that cannot answer synchronously returns empty rows plus a `load`
  // to run after render. The module dedupes by query, so a render caused by an
  // unrelated store change costs nothing. A throwing load is contained here so
  // one broken module cannot take the open panel down.
  React.useEffect(() => {
    try {
      view.load?.();
    } catch (error) {
      reportViewError("load", error);
    }
  }, [view]);

  React.useEffect(() => {
    previousFocus.current = document.activeElement;
    const input = inputRef.current;
    if (input) {
      input.focus();
      // An empty seed is a blank search box, so selecting it all costs nothing.
      // A seeded query is a prefix the user continues from, and selecting it
      // would let the first typed character replace the mode.
      if (seed === "") input.select?.();
      else input.setSelectionRange?.(input.value.length, input.value.length);
    }
    // A seeded query can land on a list whose first row is an action row (the
    // workspace scope puts 新建会话 first). The caret must start on the first
    // row the user can open; a caller that wants an action row selects it
    // explicitly through `selectedKey`.
    setSelected((value) => (rows[value]?.action === true ? firstContentIndex(rows) : value));
    return () => {
      if (skipRestore.current) return;
      const previous = previousFocus.current;
      if (previous && previous.isConnected && typeof previous.focus === "function") {
        previous.focus();
      }
    };
    // The panel mounts once per open; a reseed does not remount it.
  }, []);

  // The caret follows a token a row just inserted. React updates the value from
  // state, but only an explicit range keeps the caret at the end.
  React.useEffect(() => {
    if (caretRequest === 0) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    const end = input.value.length;
    input.setSelectionRange?.(end, end);
  }, [caretRequest]);

  // Leaving the detail puts the caret back in the input, which is again the only
  // control that can change the query. Entering the detail focuses the answer
  // itself, so this direction is deliberately one-way.
  const hadContent = React.useRef(false);
  React.useEffect(() => {
    if (hadContent.current && !contentShown) inputRef.current?.focus();
    hadContent.current = contentShown;
  }, [contentShown]);

  // A command fired while the panel is open reseeds the query in place, so
  // switching to history does not close and remount the surface the user is
  // already reading. The caret lands after the seeded prefix.
  React.useEffect(() => {
    if (lastGeneration.current === generation) return;
    lastGeneration.current = generation;
    setQuery(seed);
    setError(null);
    setNotice(null);
    // The new rows are not in this render yet; resolve the seed now so the
    // caret starts where a typed query would place it, skipping action rows.
    const next = mounted.resolve(seed);
    setSelected(next === null || next === undefined ? 0 : firstContentIndex(next.view.rows));
    setCaretRequest((value) => value + 1);
  }, [generation, seed]);

  // A module may settle rows after the first render (a remote listing arrives,
  // or a slot refreshes). Keep the caret on the row it was on when the query
  // did not change, so rows inserted above it never steal the highlight. A
  // query edit already chose its own first row and adopts that selection. When
  // the anchored row disappears, the same decision clamps the caller's choice;
  // resolving both here keeps another effect from overwriting the anchor with
  // a value computed from the previous index.
  const selectionAnchor = React.useRef(null);
  React.useEffect(() => {
    const next = resolveSelection(selectionAnchor.current, rows, query, selected);
    selectionAnchor.current = next.anchor;
    if (next.selected !== selected) setSelected(next.selected);
  }, [query, rows, rows.length, selected]);

  React.useEffect(() => {
    const row = rows[selected];
    if (!row) return;
    const node = rowRefs.current.get(row.key);
    node?.scrollIntoView({ block: "nearest" });
  }, [rows, selected]);

  // Escape is caught at the document level as well: focus can sit in the
  // detail's answer area, outside the card's own key handler. A card handler
  // that already used the key marks it handled, so the document fallback does
  // not close the panel a second time.
  React.useEffect(() => {
    const onDocumentKeyDown = (event) => {
      if (event.key !== "Escape") return;
      if (event.defaultPrevented) return;
      event.preventDefault();
      controller.close();
    };
    document.addEventListener("keydown", onDocumentKeyDown, false);
    return () => document.removeEventListener("keydown", onDocumentKeyDown, false);
  }, [controller]);

  /**
   * Run one row's closure. An action owns its own errors; the shell only keeps a
   * throw from escaping the React event handler, and reports a generic failure
   * because there is no other surface left while the panel stays open.
   */
  const runRow = (row, shiftKey) => {
    const runner = shiftKey ? (row.shiftRun ?? row.run) : row.run;
    if (typeof runner !== "function") return;
    try {
      const result = runner();
      if (result !== null && typeof result === "object" && typeof result.then === "function") {
        result.catch((failure) => {
          console.error("[dsh-quick-switcher] row action failed", failure);
          setError(t("coreActionFailed"));
        });
      }
    } catch (failure) {
      console.error("[dsh-quick-switcher] row action failed", failure);
      setError(t("coreActionFailed"));
    }
  };

  const onQueryChange = (raw) => {
    // The box wraps for display only: a newline pasted or composed into it
    // becomes a space, so every matcher, trigger and record still sees one
    // logical line. This is also the safety net for an IME commit that lands
    // a line break after the composition guard let the key through.
    const value = normalizeQueryInput(raw);
    const next = mounted.resolve(value);
    setQuery(value);
    setError(null);
    setNotice(null);
    setSelected(firstContentIndex(next.view.rows));
  };

  /**
   * Paste keeps the query on one logical line.
   *
   * Clipboard text without a line break takes the browser's normal path so
   * undo and ordinary paste behavior stay native. A multi-line paste is
   * flattened here instead of in `onQueryChange` because the textarea would
   * briefly hold hard breaks and the caret would then be restored against a
   * shorter value. A read-only box ignores paste like any other edit.
   */
  const onPaste = (event) => {
    const input = event.currentTarget;
    if (input.readOnly) return;
    const text = event.clipboardData?.getData("text/plain");
    if (typeof text !== "string" || !/[\r\n\u2028\u2029]/u.test(text)) return;
    event.preventDefault();
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    input.setRangeText(normalizeQueryInput(text), start, end, "end");
    // React listens for the native input event; dispatching it after the
    // range edit runs the same onChange path a typed character would, so the
    // view, selection reset and error clearing stay in one place.
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };

  /**
   * Enter executes the highlighted row, never a line break.
   *
   * The panel handles Enter for list views, but a content view returns before
   * that branch; the textarea's own guard keeps the locked question from
   * growing a line when there is nothing to run.
   */
  const onInputKeyDown = (event) => {
    if (event.key !== "Enter") return;
    if (event.nativeEvent?.isComposing || event.isComposing) return;
    event.preventDefault();
  };

  /**
   * A click on the locked input asks to type again.
   *
   * The content view owns what leaving means, so it exposes `back`; the shell
   * only recognizes the gesture. A drag that selected text is the other intent
   * the same field serves, copying the question, so a non-collapsed selection
   * stays in the detail and the caret alone leaves it.
   */
  const onInputClick = (event) => {
    if (!contentShown || !locked || typeof view.back !== "function") return;
    const input = event.currentTarget;
    if (typeof input.selectionStart === "number" && input.selectionStart !== input.selectionEnd) {
      return;
    }
    try {
      view.back(panel);
    } catch (error) {
      reportViewError("back", error);
    }
  };

  const onKeyDown = (event) => {
    if (event.nativeEvent?.isComposing || event.isComposing) return;
    const key = event.key;
    if (key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      // A content view may use Escape as "up one level" (a detail returns to
      // its list, a follow-up returns to its question). Only an unhandled
      // Escape closes the panel.
      if (contentShown && typeof view.keydown === "function") {
        let handled = false;
        try {
          handled = view.keydown(event, panel, rows[selected]) === true;
        } catch (error) {
          reportViewError("keydown", error);
        }
        if (handled) return;
      }
      closePanel();
      return;
    }
    // A list view may claim a key before the shared navigation. The selected
    // row is the module's only way to know what Tab or another claimed key
    // should act on; the shell keeps the caret and the row list itself. Tab is
    // only handed over while the input owns the caret, so a focus that already
    // reached the close button can still cycle back.
    if (!contentShown && typeof view.keydown === "function") {
      const fromInput = key !== "Tab" || document.activeElement === inputRef.current;
      let handled = false;
      if (fromInput) {
        try {
          handled = view.keydown(event, panel, rows[selected]) === true;
        } catch (error) {
          reportViewError("keydown", error);
        }
      }
      if (handled) {
        event.preventDefault();
        return;
      }
    }
    if (key === "Tab") {
      event.preventDefault();
      // A content view adds its own focusables, so the cycle is read from the
      // card instead of being fixed to the input and the close button.
      const card = cardRef.current;
      const focusables =
        card === null
          ? [inputRef.current, closeRef.current].filter(Boolean)
          : [...card.querySelectorAll('input, textarea, button, [tabindex="0"]')].filter(
              (node) => node.disabled !== true && node.getClientRects().length > 0,
            );
      if (focusables.length === 0) return;
      const index = focusables.indexOf(document.activeElement);
      const step = event.shiftKey ? -1 : 1;
      const next = focusables[(index + step + focusables.length) % focusables.length];
      next?.focus();
      return;
    }
    if (contentShown) {
      // The module owns the detail's letters; the shell only respects the
      // handled flag and never moves the hidden list's caret underneath it.
      let handled = false;
      try {
        handled =
          typeof view.keydown === "function"
            ? view.keydown(event, panel, rows[selected]) === true
            : false;
      } catch (error) {
        reportViewError("keydown", error);
      }
      if (handled) event.preventDefault();
      return;
    }
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (rows.length === 0) return;
      const step = key === "ArrowDown" ? 1 : -1;
      setSelected((value) => (value + step + rows.length) % rows.length);
      return;
    }
    if (key === "Home" || key === "End") {
      event.preventDefault();
      if (rows.length === 0) return;
      setSelected(key === "Home" ? 0 : rows.length - 1);
      return;
    }
    const digitIndex = digitRowIndex(event.nativeEvent ?? event);
    if (digitIndex !== null) {
      // Swallow the key even when no such row exists: on macOS Alt+digit types a
      // symbol, and an out-of-range press must not edit the query.
      event.preventDefault();
      event.stopPropagation();
      const row = rows[digitIndex];
      if (!row) return;
      setSelected(digitIndex);
      // Shift is ignored on purpose: layouts that need Shift for a plain digit
      // would otherwise fire the alternate action instead of the primary one.
      runRow(row, false);
      return;
    }
    if (key === "Enter") {
      event.preventDefault();
      const row = rows[selected];
      if (!row) return;
      runRow(row, event.shiftKey);
    }
  };

  const hints = [{ keys: ["↑", "↓"], label: t("hintSelect") }, ...view.hints];
  const activeId = rows.length === 0 ? undefined : `dqs-option-${selected}`;
  // The jump hint borrows the same platform labels DSH used for the command
  // shortcuts, so a macOS row never mixes "Alt" with the Option symbol.
  const shortcutPlatform = services?.shortcuts?.platform;

  const children = [];
  if (rows.length === 0) {
    if (emptyText) {
      children.push(h("div", { className: "dqs-empty", key: "empty" }, emptyText));
    }
  } else {
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      children.push(
        h(RowView, {
          key: row.key,
          row,
          selected: index === selected,
          index,
          platform: shortcutPlatform,
          onPointerMove: (event) => {
            if (!hoverGate.current.accept(event.clientX, event.clientY)) return;
            setSelected(index);
          },
          onActivate: (shiftKey) => runRow(row, shiftKey),
          registerRef: (node) => {
            if (node) rowRefs.current.set(row.key, node);
            else rowRefs.current.delete(row.key);
          },
        }),
      );
    }
  }
  if (view.note) {
    children.push(h("div", { className: "dqs-empty", key: "note" }, view.note));
  }

  const body = contentShown
    ? h(
        "div",
        { key: "body", className: "dqs-content" },
        Content === null
          ? h("div", { className: "dqs-empty" }, t("coreMissingView"))
          : h(Content, {
              key: view.content.kind,
              descriptor: view.content,
              instance: contentLookup.instance,
              panel,
              t: contentT,
            }),
      )
    : h(
        "div",
        {
          key: "body",
          className: "dqs-list",
          id: listId,
          role: "listbox",
          "aria-label": view.listLabel,
        },
        children,
      );

  const footer = contentShown
    ? Footer === null
      ? null
      : h(Footer, {
          key: "content-footer",
          descriptor: view.footer,
          instance: footerLookup.instance,
          panel,
          t: footerT,
        })
    : [
        h(Hints, { key: "hints", hints, platform: shortcutPlatform }),
        h("div", { key: "count", className: "dqs-count" }, view.count),
      ];

  // Module-owned rules follow the generic panel stylesheet in module order.
  // They exist only while their module is enabled and this panel is mounted.
  const moduleStyles = mounted
    .styles()
    .map((entry, index) =>
      h("style", { key: `module-style:${entry.moduleId}:${index}` }, entry.css),
    );

  const cardChildren = [
    h("style", { key: "style" }, STYLE),
    ...moduleStyles,
    h("div", { key: "title", className: "dqs-sr-only", id: titleId }, t("title")),
    h(
      "div",
      { key: "search", className: "dqs-search" },
      h(SearchGlyph),
      h("textarea", {
        ref: inputRef,
        className: "dqs-input",
        value: query,
        rows: 1,
        wrap: "soft",
        onChange: (event) => onQueryChange(event.target.value),
        onPaste,
        onKeyDown: onInputKeyDown,
        onClick: onInputClick,
        placeholder: view.placeholder,
        "aria-label": view.searchAria,
        // A locked input is a plain text field: it controls no list, and
        // claiming to be a combobox would promise arrow-key options that are
        // not there while the detail is open.
        role: inputIsCombobox ? "combobox" : "textbox",
        "aria-expanded": inputIsCombobox ? "true" : undefined,
        "aria-controls": inputIsCombobox ? listId : undefined,
        "aria-activedescendant": inputIsCombobox ? activeId : undefined,
        "aria-autocomplete": inputIsCombobox ? "list" : undefined,
        readOnly: locked,
        autoComplete: "off",
        spellCheck: false,
      }),
      h(
        "button",
        {
          ref: closeRef,
          type: "button",
          className: "dqs-close",
          "aria-label": t("close"),
          onClick: () => closePanel(),
        },
        h(CloseGlyph),
      ),
    ),
    body,
    notice === null
      ? null
      : h("div", { key: "notice", className: "dqs-notice", role: "status" }, notice),
    error === null ? null : h("div", { key: "error", className: "dqs-error", role: "alert" }, error),
    h("div", { key: "footer", className: "dqs-footer" }, footer),
  ];

  // Providers nest from the lowest order outward, so a module can publish a
  // React context that later modules and its own matcher components read.
  const nested = mounted
    .providers()
    .reduceRight(
      (childrenNode, entry) =>
        h(
          entry.Component,
          { key: `provider:${entry.moduleId}`, instance: entry.instance, panel },
          childrenNode,
        ),
      cardChildren,
    );

  return h(
    "div",
    {
      className: "dqs-overlay",
      role: "presentation",
      onMouseDown: (event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
          closePanel();
        }
      },
    },
    h(
      "div",
      {
        className: "dqs-card",
        ref: cardRef,
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": titleId,
        "data-shortcut-modal": "other",
        onKeyDown,
      },
      nested,
    ),
  );
}
