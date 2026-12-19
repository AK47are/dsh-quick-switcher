/* Ask module: the "?" side question, its records, and the detail view. */

import { defineModule, prefixMatcher, suffixMatcher } from "../../core/module.js";
import { AskDetail, AskFooter } from "./detail.js";
import { locale } from "./locale.js";
import { ASK_TRIGGERS, createAskActions, createAskStore, createAskUi, createAskView } from "./logic.js";
import { LOWEST_EFFORT, readChoice } from "./models.js";
import { createAskSettings } from "./settings.js";
import { readAskRecordLimit } from "./storage.js";

export default defineModule("ask", (api) => {
  // The host owns the tasks and records; this store is the cache and command
  // surface. It outlives every panel mount, so closing the panel only detaches
  // a view and the answer keeps arriving on the event channel. The attachment,
  // model, cap, and concurrency preferences are read at request time: a change
  // applies to the next question without rebuilding the store.
  const store = createAskStore({
    translate: (key, params) => api.t(key, params),
    includeAttachments: () => api.settings.get("includeAttachments"),
    recordLimit: () => readAskRecordLimit(api.settings.get("recordLimit")),
    caps: () => ({
      maxConcurrent: api.settings.get("maxConcurrent"),
      maxPerSession: api.settings.get("maxPerSession"),
    }),
    // A null model means "follow the session"; the host resolves that, so the
    // client only sends a model when one is pinned. The effort is always sent:
    // its lowest default is the point of the setting, and the host floors it on
    // a model that offers fewer levels.
    selection: () => {
      const model = readChoice(api.settings.get("model"));
      const effort = api.settings.get("reasoningEffort");
      return {
        provider: model === null ? "" : model.provider,
        model: model === null ? "" : model.model,
        effort: typeof effort === "string" && effort !== "" ? effort : LOWEST_EFFORT,
      };
    },
    // The settle publish point. Nothing draws a notification yet; another
    // module or a future message plugin can read this store without importing
    // the ask module.
    onActivity: (snapshot) => api.shared.store("ask.activity").publish(snapshot),
  });
  // The records mode reads the same store and asks it to reopen an existing
  // detail. Publishing from mount makes the side-question module's switch the
  // availability boundary without adding a hard dependency to the registry.
  const runtimeShared = api.shared.store("ask-runtime");

  // The settings control renders the cap, the readout of the live record list,
  // and the clear action, so it needs the store instance rather than a copy.
  const askSettings = createAskSettings(api, store);

  api.effect(() => () => store.dispose(), "ask: store");

  return {
    apiVersion: 1,
    order: 70,
    labelKey: "askTitle",
    descriptionKey: "askDescription",
    entry: { seed: "?" },
    locale,
    settings: {
      labelKey: "askTitle",
      groups: [
        {
          fields: [
            askSettings.modelField,
            askSettings.effortField,
            {
              id: "includeAttachments",
              type: "boolean",
              default: true,
              labelKey: "settingsAttachmentsTitle",
              descriptionKey: "settingsAttachmentsDescription",
              hintKey: "settingsAttachmentsHint",
            },
            askSettings.concurrencyGlobalField,
            askSettings.concurrencySessionField,
            askSettings.recordLimitField,
          ],
        },
      ],
    },
    views: {
      ask: { content: AskDetail, footer: AskFooter },
    },
    mount(panel) {
      // The feedback store belongs to one panel: a copied label and a running
      // fork must be visible to both the footer and the shell's key handler.
      const ui = createAskUi();
      const actions = createAskActions({
        api,
        store,
        ui,
        panel,
        // The view owns the follow-up mode: it has the detail id and the panel's
        // query, so the action only asks it to enter that mode.
        followUp: (record) => view.followUp(record, panel),
        reseed: (record, target) => view.reseed(record, target),
      });
      const view = createAskView({ api, store, ui, actions });
      const runtime = Object.freeze({
        store,
        openRecord(recordId) {
          return view.openRecord(store.find(recordId), panel);
        },
      });
      runtimeShared.publish(runtime);
      const unsubscribe = store.subscribe(() => panel.notify());
      // A ui change must rebuild the shell's view too, not only the footer:
      // the keydown handler reads `isForking` from that same snapshot.
      const unsubscribeUi = ui.subscribe(() => panel.notify());
      return {
        store,
        ui,
        actions,
        matchers: [
          // Every compatibility spelling of "?" claims the mode at either end.
          // The prefix form is the explicit trigger and wins on a leading mark;
          // the suffix form sits below every trigger (10) and above the
          // catch-all list (-1000), so `@file?` still belongs to the files mode.
          // Both publish the same mode so the mode command treats them as one
          // surface instead of two.
          prefixMatcher(ASK_TRIGGERS, {
            id: "ask",
            priority: 10,
            mode: "ask",
            map: (text) => ({ text }),
            view: view.view,
          }),
          suffixMatcher(ASK_TRIGGERS, {
            id: "ask-suffix",
            priority: 5,
            mode: "ask",
            map: (text) => ({ text }),
            view: view.view,
          }),
        ],
        dispose() {
          unsubscribe();
          unsubscribeUi();
          if (runtimeShared.getSnapshot() === runtime) runtimeShared.publish(null);
          ui.dispose();
          // Closing the panel only releases this mount: the host task and the
          // record stay, and the store keeps them for the next visit.
        },
      };
    },
  };
});
