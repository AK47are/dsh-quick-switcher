/* Protocol shared by the ask client and its host half. */

export const ASK_PATH = "/dsh-quick-switcher/ask";
export const ASK_APPEND_PATH = "/dsh-quick-switcher/ask/append";
export const ASK_RECORDS_PATH = "/dsh-quick-switcher/ask/records";
export const ASK_EVENTS_PATH = "/dsh-quick-switcher/ask/events";
export const ASK_STOP_PATH = "/dsh-quick-switcher/ask/stop";
export const ASK_REGENERATE_PATH = "/dsh-quick-switcher/ask/regenerate";
export const ASK_RESET_PATH = "/dsh-quick-switcher/ask/reset";
export const ASK_CLEAR_PATH = "/dsh-quick-switcher/ask/clear";
export const ASK_USAGE_PATH = "/dsh-quick-switcher/ask/usage";
export const ASK_MIGRATE_PATH = "/dsh-quick-switcher/ask/migrate";
export const FORK_PATH = "/dsh-quick-switcher/fork";

export const UNLOADED_MESSAGE = "dsh-quick-switcher was unloaded";

/**
 * Events on the single host push channel.
 *
 * `hello` reconciles a reconnecting page: it names the records the host is
 * actually running and the current counts, so a cached `running` row the host
 * does not know about can be settled locally. `record` carries a whole record
 * whenever its structure changes; `delta` and `reasoning` carry text only.
 */
export const ASK_EVENTS = Object.freeze({
  hello: "hello",
  record: "record",
  delta: "delta",
  reasoning: "reasoning",
  cleared: "cleared",
});
