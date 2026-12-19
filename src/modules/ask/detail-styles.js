/* Styles for the side-question detail and its action bar. */

/**
 * Detail and footer styles owned by the ask module.
 *
 * The panel shell only injects its card chrome and generic list styles, so the
 * detail renders this block alongside its own markup; the footer shares it
 * because both are mounted together for the open record. The sticky thinking
 * header repaints with --dqs-surface, declared on the detail, so it matches the
 * card's underlying surface without core knowing this module.
 */
export const ASK_DETAIL_STYLE = `
.dqs-ask-detail {
  --dqs-surface: var(--dsw-alias-bg-overlay);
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
}
.dqs-ask-retry [data-disclosure-row].dqs-ask-retry-row {
  height: auto;
  min-height: calc(24px + var(--dsh-content-font-delta, 0px));
  align-items: flex-start;
}
.dqs-ask-retry [data-disclosure-row] .dqs-ask-retry-leading {
  margin-top: 4px;
}
.dqs-ask-retry [data-disclosure-row] .dqs-ask-retry-title {
  flex: 0 1 auto;
  min-width: 0;
  font-size: var(--dsh-content-font-size-secondary, 13px);
  white-space: normal;
  overflow-wrap: anywhere;
}
.dqs-ask-retry-separator {
  flex: none;
  align-self: center;
  width: 2px;
  height: 2px;
  margin: 0 8px;
  border-radius: 1px;
  background: var(--dsw-alias-label-caption);
}
.dqs-ask-retry-progress {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: calc(24px + var(--dsh-content-font-delta, 0px));
}
.dqs-ask-retry-details {
  display: grid;
  gap: 2px;
  margin-top: 2px;
  padding-left: calc(22px + var(--dsh-content-font-delta, 0px));
  color: var(--dsw-alias-label-tertiary);
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: calc(18px + var(--dsh-content-font-delta-secondary, 0px));
  overflow-wrap: anywhere;
}
.dqs-ask-retry-label {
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
