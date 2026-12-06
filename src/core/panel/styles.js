/* Panel styles injected by the dialog. */

export const STYLE = `
      .dqs-overlay {
        position: fixed;
        inset: 0;
        z-index: 10000;
        display: flex;
        align-items: flex-start;
        justify-content: center;
        padding: clamp(56px, 12vh, 128px) 16px 16px;
        background: rgba(0, 0, 0, 0.28);
        pointer-events: auto;
      }
      .dqs-card {
        /* One named surface for the card. The expanded reasoning header has to
           repaint exactly this color while it sticks over the body, so both
           read one variable instead of repeating a token that could drift. */
        --dqs-surface: var(--dsw-alias-bg-overlay);
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        width: min(760px, calc(100vw - 32px));
        max-height: min(760px, 80vh);
        overflow: hidden;
        border: 0.5px solid var(--dsw-alias-border-l1);
        border-radius: 16px;
        background: var(--dqs-surface);
        color: var(--dsw-alias-label-primary);
        box-shadow: 0 0 1px rgba(0, 0, 0, 0.2), 0 12px 40px rgba(0, 0, 0, 0.2);
      }
      .dqs-card:focus {
        outline: none;
      }
      .dqs-search {
        box-sizing: border-box;
        display: flex;
        flex: 0 0 auto;
        /* The query box soft-wraps, so the symbols pin to its first line
           instead of centering against a multi-line block. The margins line
           each symbol up with the 22px first line: 8px header padding + 9px
           textarea padding + 11px to the line's center. */
        align-items: flex-start;
        gap: 10px;
        min-height: 56px;
        padding: 8px 12px 8px 18px;
        border-bottom: 0.5px solid var(--dsw-alias-border-l1);
        color: var(--dsw-alias-label-secondary);
      }
      .dqs-search-icon {
        flex: 0 0 auto;
        margin-top: 11px;
        opacity: 0.7;
      }
      .dqs-input {
        box-sizing: border-box;
        flex: 1 1 auto;
        min-width: 0;
        height: 40px;
        /* Five lines of 22px plus the 9px top and bottom padding. The shell's
           inputBoxMetrics clamps to the same cap and turns on the scrollbar;
           keep both numbers in step. */
        max-height: 128px;
        padding: 9px 0;
        border: 0;
        outline: none;
        background: transparent;
        color: var(--dsw-alias-label-primary);
        font: inherit;
        font-size: 15px;
        line-height: 22px;
        overflow-wrap: anywhere;
        resize: none;
        overflow-y: hidden;
      }
      .dqs-input::placeholder {
        color: var(--dsw-alias-label-secondary);
        opacity: 0.75;
      }
      .dqs-close {
        display: inline-flex;
        flex: 0 0 auto;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        margin-top: 6px;
        padding: 0;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        cursor: pointer;
      }
      .dqs-close:hover {
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-primary);
      }
      .dqs-list {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        padding: 6px;
      }
      .dqs-row {
        box-sizing: border-box;
        display: flex;
        align-items: center;
        gap: 12px;
        min-height: 44px;
        padding: 4px 10px;
        border-radius: 10px;
        cursor: pointer;
      }
      .dqs-row-selected {
        background: var(--dsw-alias-bg-layer-2);
      }
      /* Row capsules: one capsule per item, whether it is a whole shortcut,
         the recent mark, or the digit jump. A row's leading glyph borrows the
         same capsule so an action badge and a metadata badge keep one shape.
         The footer's dqs-keycap stays a bordered key because it is a key the
         user presses, not a label on a row. */
      .dqs-chip {
        display: inline-flex;
        flex: 0 0 auto;
        align-items: center;
        gap: 2px;
        padding: 1px 6px;
        border: 0;
        border-radius: 999px;
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-secondary);
        font: inherit;
        font-size: 11px;
        font-variant-numeric: tabular-nums;
        line-height: 17px;
        white-space: nowrap;
      }
      .dqs-row-selected .dqs-chip {
        background: var(--dsw-alias-bg-overlay);
      }
      .dqs-row-main {
        display: flex;
        flex: 1 1 auto;
        flex-direction: column;
        gap: 1px;
        min-width: 0;
      }
      .dqs-title {
        overflow: hidden;
        color: var(--dsw-alias-label-primary);
        font-size: 14px;
        line-height: 20px;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .dqs-meta {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
        line-height: 16px;
      }
      .dqs-workspace {
        overflow: hidden;
        max-width: 45%;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .dqs-workspace-path {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      /* A file row is one line: the name is the scan column and the location is
         the credential that tells two same-named files apart. The row drops
         below the two-line height so a page of results fits where the two-line
         shape made the list scroll, and the location takes the tertiary color so
         it never competes with a name that the query usually matched. */
      .dqs-file-row {
        min-height: 36px;
      }
      .dqs-file-main {
        flex-direction: row;
        align-items: baseline;
        gap: 8px;
      }
      .dqs-file-main .dqs-title {
        flex: 0 1 auto;
        min-width: 0;
      }
      .dqs-file-main .dqs-meta {
        flex: 1 1 auto;
      }
      .dqs-file-location {
        flex: 0 1 auto;
        min-width: 0;
        overflow: hidden;
        color: var(--dsw-alias-label-tertiary);
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .dqs-command-aliases {
        flex: 1 1 auto;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .dqs-panel-id {
        flex: 0 1 auto;
        min-width: 0;
        overflow: hidden;
        color: var(--dsw-alias-label-tertiary);
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .dqs-trailing {
        flex: 0 0 auto;
        color: var(--dsw-alias-label-tertiary);
        font-size: 11px;
        white-space: nowrap;
      }
      .dqs-create-main {
        flex-direction: row;
        align-items: center;
        gap: 8px;
      }
      /* The leading glyph keeps a pinned 20px slot so every row that carries one
         starts its title at the same x; the capsule look itself comes from
         dqs-chip, including the selected-row wash. */
      .dqs-create-icon {
        box-sizing: border-box;
        justify-content: center;
        width: 20px;
        height: 20px;
        padding: 0;
      }
      .dqs-create-label {
        color: var(--dsw-alias-label-primary);
      }
      .dqs-time {
        flex: 0 0 auto;
        opacity: 0.8;
      }
      .dqs-time-compact {
        color: var(--dsw-alias-label-tertiary);
        opacity: 1;
      }
      .dqs-session-id {
        flex: 0 0 auto;
        color: var(--dsw-alias-label-tertiary);
        font-variant-numeric: tabular-nums;
      }
      .dqs-status {
        display: flex;
        flex: 0 0 auto;
        align-items: center;
        gap: 8px;
      }
      .dqs-state {
        display: inline-flex;
        flex: 0 0 auto;
        align-items: center;
      }
      .dqs-key-sep {
        color: var(--dsw-alias-label-tertiary);
        font-size: 10px;
        line-height: 1;
      }
      .dqs-mark {
        background: transparent;
        color: var(--dsw-alias-brand-primary);
        font-weight: 600;
      }
      .dqs-empty {
        padding: 32px 16px;
        color: var(--dsw-alias-label-secondary);
        font-size: 13px;
        text-align: center;
      }
      .dqs-error {
        flex: 0 0 auto;
        padding: 6px 18px;
        color: var(--dsw-alias-state-error-primary);
        font-size: 12px;
      }
      .dqs-notice {
        flex: 0 0 auto;
        padding: 6px 18px;
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
      }
      .dqs-footer {
        display: flex;
        flex: 0 0 auto;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-height: 36px;
        padding: 4px 14px;
        border-top: 0.5px solid var(--dsw-alias-border-l1);
        color: var(--dsw-alias-label-secondary);
        font-size: 11px;
      }
      .dqs-hints {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
        min-width: 0;
      }
      .dqs-hint {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        white-space: nowrap;
      }
      .dqs-keycap {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 18px;
        height: 18px;
        padding: 0 4px;
        border: 0.5px solid var(--dsw-alias-border-l1);
        border-radius: 5px;
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-secondary);
        font: inherit;
        font-size: 10px;
        line-height: 1;
      }
      .dqs-count {
        flex: 0 0 auto;
        white-space: nowrap;
        opacity: 0.75;
      }
      .dqs-sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        margin: -1px;
        padding: 0;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }
      .dqs-content {
        display: flex;
        flex: 1 1 auto;
        min-height: 0;
        overflow: hidden;
      }
      .dqs-ask-detail {
        flex: 1 1 auto;
        min-height: 0;
        padding: 10px 18px 16px;
        overflow-y: auto;
        outline: none;
      }
      .dqs-ask-status {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 2px 0 10px;
        color: var(--dsw-alias-label-secondary);
        font-size: 12px;
        line-height: 17px;
      }
      .dqs-ask-meta {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .dqs-ask-badge {
        padding: 1px 6px;
        border-radius: 999px;
        background: var(--dsw-alias-bg-layer-2);
        color: var(--dsw-alias-label-secondary);
        font-size: 11px;
        line-height: 17px;
      }
      .dqs-ask-retry {
        margin: 0 0 10px;
        color: var(--dsw-alias-label-tertiary);
        font-size: var(--dsh-content-font-size-secondary, 13px);
        line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
      }
      .dqs-ask-retry-summary {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        width: fit-content;
        max-width: 100%;
        padding: 2px 0;
        color: inherit;
        cursor: pointer;
        list-style: none;
        user-select: none;
      }
      .dqs-ask-retry-summary::-webkit-details-marker {
        display: none;
      }
      .dqs-ask-retry-summary::after {
        content: "";
        flex: none;
        width: 6px;
        height: 6px;
        margin-right: 2px;
        border-bottom: 1.5px solid;
        border-right: 1.5px solid;
        transform: rotate(-45deg);
        transition: transform 0.12s;
      }
      .dqs-ask-retry[open] .dqs-ask-retry-summary::after {
        transform: rotate(45deg);
      }
      @media (hover: hover) {
        .dqs-ask-retry-summary:hover {
          color: var(--dsw-alias-label-secondary);
        }
      }
      .dqs-ask-retry-summary:focus-visible {
        outline: none;
        text-decoration: underline;
        text-decoration-thickness: 1px;
        text-underline-offset: 4px;
      }
      .dqs-ask-retry-text {
        min-width: 0;
        overflow-wrap: anywhere;
      }
      .dqs-ask-retry-details {
        display: grid;
        gap: 2px;
        margin-top: 3px;
        padding-left: 14px;
        color: var(--dsw-alias-label-tertiary);
        font-size: var(--dsh-content-font-size-secondary, 13px);
        line-height: calc(18px + var(--dsh-content-font-delta-secondary, 0px));
        overflow-wrap: anywhere;
      }
      .dqs-ask-retry-label {
        margin-right: 4px;
        color: var(--dsw-alias-label-secondary);
      }
      .dqs-ask-answer {
        min-width: 0;
      }
      .dqs-ask-history {
        display: flex;
        flex-direction: column;
        gap: 20px;
        margin: 0 0 18px;
        padding: 0 0 18px;
        border-bottom: 0.5px solid var(--dsw-alias-border-l1);
      }
      .dqs-ask-turn {
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 0;
      }
      .dqs-ask-turn-head {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }
      .dqs-ask-turn-question {
        flex: 1 1 auto;
        min-width: 0;
        color: var(--dsw-alias-label-secondary);
        font-size: var(--dsh-content-font-size-secondary, 13px);
        font-weight: 500;
        line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
      }
      .dqs-ask-turn-error {
        color: var(--dsw-alias-state-error-primary);
        font-size: 12px;
        line-height: 18px;
      }
      .dqs-ask-think {
        display: flex;
        flex-direction: column;
        min-width: 0;
        margin: 0 0 10px;
      }
      .dqs-ask-think-row {
        overflow: hidden;
      }
      /* The expanded reasoning header sticks over the body, so it must repaint
         the card surface. The official ReasoningRow paints bg-base because the
         chat panel's own surface is bg-base; on this card that token would show
         as a lighter band across the title row. */
      .dqs-ask-think[data-expanded] [data-open] [data-disclosure-header] {
        position: sticky;
        top: 0;
        z-index: 1;
        background: var(--dqs-surface);
      }
      .dqs-ask-think-leading {
        flex-shrink: 0;
      }
      .dqs-ask-think-title {
        font-weight: 400;
      }
      .dqs-ask-think-separator {
        flex: none;
        width: 2px;
        height: 2px;
        margin: 0 8px;
        border-radius: 1px;
        background: var(--dsw-alias-label-caption);
      }
      .dqs-ask-think-summary {
        flex: auto;
        min-width: 0;
        overflow: hidden;
        font-size: var(--dsh-content-font-size-secondary, 13px);
        line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
        white-space: nowrap;
      }
      .dqs-ask-think-summaryText {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .dqs-ask-think-summary[data-streaming] {
        mask-image: linear-gradient(90deg, #000 calc(100% - 48px), #0000);
      }
      .dqs-ask-think-summary[data-streaming] .dqs-ask-think-summaryText {
        overflow: visible;
        text-overflow: clip;
      }
      .dqs-ask-think:not([data-preview]) .dqs-ask-think-separator,
      .dqs-ask-think:not([data-preview]) .dqs-ask-think-summary {
        display: none;
      }
      .dqs-ask-think-body {
        min-width: 0;
        padding: 4px 0 4px calc(22px + var(--dsh-content-font-delta, 0px));
      }
      .dqs-ask-waiting {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-height: calc(24px + var(--dsh-content-font-delta, 0px));
        color: var(--dsw-alias-label-tertiary);
        font-size: var(--dsh-content-font-size-secondary, 13px);
        font-weight: 400;
        line-height: calc(24px + var(--dsh-content-font-delta, 0px));
      }
      .dqs-ask-waiting-icon {
        display: inline-flex;
        flex: none;
        justify-content: center;
        width: calc(16px + var(--dsh-content-font-delta, 0px));
      }
      .dqs-ask-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: currentColor;
        animation: dqs-ask-pulse 1.1s ease-in-out infinite;
      }
      @keyframes dqs-ask-pulse {
        0%, 100% { opacity: 0.25; }
        50% { opacity: 1; }
      }
      .dqs-ask-error {
        margin: 8px 0 0;
        padding: 8px 10px;
        border: 0.5px solid var(--dsw-alias-state-error-primary);
        border-radius: 8px;
        color: var(--dsw-alias-state-error-primary);
        font-size: 12px;
        line-height: 18px;
      }
      .dqs-ask-error-title {
        font-weight: 600;
      }
      .dqs-ask-footer {
        display: flex;
        flex: 1 1 auto;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-width: 0;
      }
      .dqs-ask-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
        min-width: 0;
      }
      .dqs-ask-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 0;
        border: 0;
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        font: inherit;
        cursor: pointer;
      }
      .dqs-ask-btn:hover:enabled {
        color: var(--dsw-alias-label-primary);
      }
      .dqs-ask-btn:focus-visible {
        outline: none;
        text-decoration: underline;
        text-decoration-thickness: 1px;
        text-underline-offset: 4px;
      }
      .dqs-ask-btn:disabled {
        opacity: 0.55;
        cursor: default;
      }
      .dqs-ask-hint {
        display: inline-flex;
        flex: 0 0 auto;
        align-items: center;
        gap: 4px;
        color: var(--dsw-alias-label-tertiary);
        white-space: nowrap;
      }
`;
