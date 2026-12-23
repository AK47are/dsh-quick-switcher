/* Side-question records module: the "??" list across all workspaces. */

import { defineModule, prefixMatcher } from "../../core/module.js";
import { locale } from "./locale.js";
import { ASK_RECORDS_PREFIXES, createAskRecordsView } from "./logic.js";
import { createAskRecordsOriginObserver } from "./observer.js";

/** Row metadata truncation owned by this module; the shell styles the layout. */
const STYLE = `
.dqs-ask-records-workspace {
  overflow: hidden;
  max-width: 34%;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dqs-ask-records-session {
  overflow: hidden;
  min-width: 0;
  max-width: 48%;
  text-overflow: ellipsis;
  white-space: nowrap;
}
`;

export default defineModule("ask-global", (api) => {
  const runtimeShared = api.shared.store("ask-runtime");
  const originsShared = api.shared.store("ask-records-origins");
  const view = createAskRecordsView({ api, runtimeShared, originsShared });
  const OriginObserver = createAskRecordsOriginObserver(originsShared);

  return {
    apiVersion: 1,
    order: 75,
    labelKey: "askRecordsTitle",
    descriptionKey: "askRecordsDescription",
    dependencies: ["ask"],
    entry: {
      seed: "??",
      aliases: ["侧问历史", "全部侧问", "records", "history"],
    },
    locale,
    slots: [
      {
        name: "shell.overlay",
        id: "dsh-quick-switcher-ask-global-origins",
        order: 2,
        component: OriginObserver,
      },
    ],
    mount(panel) {
      const unsubscribeRuntime = runtimeShared.subscribe(() => panel.notify());
      const unsubscribeOrigins = originsShared.subscribe(() => panel.notify());
      const globalMatcher = prefixMatcher(ASK_RECORDS_PREFIXES, {
        id: "ask-global",
        priority: 20,
        view,
      });
      return {
        styles: [STYLE],
        matchers: [
          // Higher priority than the single-mark ask matcher (10) so two
          // leading compatibility marks belong here whenever this module is on.
          // Turning it off unregisters this matcher and restores the old ask
          // fallback without changing the ask module.
          {
            ...globalMatcher,
            match(query, panelContext) {
              const state = globalMatcher.match(query, panelContext);
              // The registry asks every matcher on each resolve, so a query
              // that leaves the records mode tells the view to refresh when
              // the mode is entered again on this same open panel.
              if (state === null) view.leave(panelContext);
              return state;
            },
          },
        ],
        dispose() {
          view.leave(panel);
          unsubscribeRuntime();
          unsubscribeOrigins();
        },
      };
    },
  };
});
