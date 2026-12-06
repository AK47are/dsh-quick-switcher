/* Provider-policy retry decisions for one side-question job.
 *
 * DSH runs official session retries on the agent loop's request-error waterfall,
 * and a direct `ctx.llm.stream()` call is single-attempt by contract. The side
 * question is exactly such a raw call, so this module re-implements the
 * executor's decision rules over the provider policy the host route exposes.
 * Keeping the rules here, free of jobs and records, makes them testable and
 * keeps the loop in jobs.js about try / wait / try again.
 */

import { ASK_RETRY_MESSAGE_MAX_CHARS } from "./record.js";

/** Largest delay Node schedules without clamping it to one millisecond. */
const MAX_TIMER_DELAY_MS = 2147483647;

/**
 * Read the failure out of one terminal finish chunk.
 *
 * The llm service reports an adapter refusal as a finish chunk instead of
 * throwing, so the retry decision must read `reason.failure`. The failure keeps
 * its raw code and message: the record shows them separately, while the final
 * error text composes them the way the side question always has.
 */
export function retryFailureOf(reason) {
  if (reason === null || typeof reason !== "object") return null;
  if (reason.kind !== "error") return null;
  const failure = reason.failure;
  const providerRetryAfterMs = failure?.providerRetryAfterMs;
  return {
    code: typeof failure?.code === "string" ? failure.code : "",
    message: typeof failure?.message === "string" ? failure.message : "",
    providerRetryAfterMs:
      Number.isFinite(providerRetryAfterMs) && providerRetryAfterMs > 0
        ? providerRetryAfterMs
        : null,
  };
}

/**
 * Compose the human text of one failure.
 *
 * This is the message the record's error block and the retry row's detail show.
 * It matches the text the old single-attempt route produced, so a side question
 * that never retries reads exactly as before.
 */
export function retryFailureText(failure) {
  if (failure === null || typeof failure !== "object") return "the model call failed";
  const code = typeof failure.code === "string" ? failure.code : "";
  const message = typeof failure.message === "string" ? failure.message : "";
  if (code === "" && message === "") return "the model call failed";
  if (message === "") return `the model call failed (${code})`;
  return code === "" ? message : `${message} (${code})`;
}

/**
 * Validate and detach one provider policy.
 *
 * The runtime already resolves defaults, but a policy read failure must degrade
 * to "no retry" instead of throwing inside a background task. An unrecognized
 * mode or a malformed backoff therefore resolves to null rather than a guess.
 */
export function normalizeRetryPolicy(value) {
  if (value === null || typeof value !== "object") return null;
  const initialDelayMs = value.initialDelayMs;
  const maxDelayMs = value.maxDelayMs;
  const jitterRatio = value.jitterRatio;
  if (!Number.isFinite(initialDelayMs) || initialDelayMs <= 0) return null;
  if (initialDelayMs > MAX_TIMER_DELAY_MS) return null;
  if (!Number.isFinite(maxDelayMs) || maxDelayMs < initialDelayMs) return null;
  if (maxDelayMs > MAX_TIMER_DELAY_MS) return null;
  if (!Number.isFinite(jitterRatio) || jitterRatio < 0 || jitterRatio > 1) return null;
  if (value.mode === "always") {
    return { mode: "always", initialDelayMs, maxDelayMs, jitterRatio };
  }
  if (value.mode !== "normal") return null;
  const maxRetries = value.maxRetries;
  const retryableCodes = value.retryableCodes;
  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) return null;
  if (!Array.isArray(retryableCodes) || retryableCodes.length === 0) return null;
  if (retryableCodes.some((code) => typeof code !== "string" || code === "")) return null;
  if (new Set(retryableCodes).size !== retryableCodes.length) return null;
  return {
    mode: "normal",
    maxRetries,
    retryableCodes: [...retryableCodes],
    initialDelayMs,
    maxDelayMs,
    jitterRatio,
  };
}

/**
 * Read the provider's resolved retry policy for one route.
 *
 * `onProblem` receives `missing`, `failed`, or `invalid`; the job registry uses
 * it to warn once per process instead of losing the explanation entirely. A
 * missing method is a supported compatibility path: an older DSH simply keeps
 * the previous single-attempt behavior.
 */
export function readProviderRetryPolicy(llm, provider, onProblem = null) {
  if (typeof llm?.providerRetryPolicy !== "function") {
    onProblem?.("missing");
    return null;
  }
  let policy;
  try {
    policy = llm.providerRetryPolicy(provider);
  } catch (error) {
    onProblem?.("failed", error);
    return null;
  }
  const normalized = normalizeRetryPolicy(policy);
  if (normalized === null) onProblem?.("invalid");
  return normalized;
}

/**
 * Compute the local bounded exponential backoff for one retry number.
 *
 * This is the same formula the official executor uses: the delay doubles from
 * the initial value up to the cap and is multiplied by a symmetric jitter in
 * `[1 - ratio, 1 + ratio]`. The cap is applied last, so a jittered delay can
 * never exceed what the provider policy allows.
 */
export function localRetryDelay(policy, retry, random = Math.random) {
  const exponent = Math.min(retry - 1, 1024);
  const exponential = Math.min(policy.initialDelayMs * 2 ** exponent, policy.maxDelayMs);
  const jitter = 1 - policy.jitterRatio + 2 * policy.jitterRatio * random();
  return Math.min(exponential * jitter, policy.maxDelayMs);
}

/**
 * Decide whether one failed attempt should be retried, and after how long.
 *
 * Normal mode retries only its configured codes within its finite budget.
 * Always mode retries every model-request failure without an attempt limit,
 * mirroring the official executor once its downstream recovery has declined.
 * A provider `Retry-After` replaces local backoff when it fits the policy; an
 * over-cap value is fatal in normal mode and falls back to local backoff in
 * always mode, because an always policy must not terminate on that instruction.
 */
export function planRetry({ policy, failure, retry, random = Math.random }) {
  if (policy === null || policy === undefined) return null;
  if (failure === null || failure === undefined) return null;
  if (!Number.isSafeInteger(retry) || retry < 1) return null;
  if (policy.mode === "normal") {
    if (retry > policy.maxRetries) return null;
    if (!policy.retryableCodes.includes(failure.code)) return null;
  }
  const after = failure.providerRetryAfterMs;
  let delayMs;
  if (Number.isFinite(after) && after > 0) {
    if (after > policy.maxDelayMs) {
      if (policy.mode === "normal") return null;
      delayMs = localRetryDelay(policy, retry, random);
    } else {
      delayMs = after;
    }
  } else {
    delayMs = localRetryDelay(policy, retry, random);
  }
  return { retry, delayMs };
}

/**
 * Build the record shape for one scheduled retry.
 *
 * `maxRetries` is null in always mode so the detail can print the same infinite
 * cap the official retry row prints. Every field here is part of the host
 * record file and travels to the client inside the whole-record event.
 */
export function retryStateOf({ plan, policy, failure, scheduledAt }) {
  const message = typeof failure.message === "string" ? failure.message : "";
  return {
    retry: plan.retry,
    mode: policy.mode,
    maxRetries: policy.mode === "normal" ? policy.maxRetries : null,
    delayMs: plan.delayMs,
    failure: {
      code: typeof failure.code === "string" ? failure.code : "",
      message:
        message.length > ASK_RETRY_MESSAGE_MAX_CHARS
          ? `${message.slice(0, ASK_RETRY_MESSAGE_MAX_CHARS)}…`
          : message,
    },
    state: "scheduled",
    scheduledAt,
  };
}

/**
 * Wait for one backoff while staying cancellable.
 *
 * Stopping the record or unloading the plugin aborts the job's controller, and
 * the wait must end at once instead of keeping a dead task around for the rest
 * of a long provider delay. The boolean tells the loop whether the retry may
 * start or whether the record was taken over by a settle path.
 */
export function cancellableDelay(delayMs, signal) {
  if (signal?.aborted === true) return Promise.resolve(false);
  if (!Number.isFinite(delayMs) || delayMs <= 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve(true);
    }, delayMs);
    function onAbort() {
      clearTimeout(timer);
      resolve(false);
    }
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}
