import assert from "node:assert/strict";
import test from "node:test";
import { ASK_RETRY_MESSAGE_MAX_CHARS } from "../src/modules/ask/record.js";
import {
  cancellableDelay,
  localRetryDelay,
  normalizeRetryPolicy,
  planRetry,
  readProviderRetryPolicy,
  retryFailureOf,
  retryFailureText,
  retryStateOf,
} from "../src/modules/ask/retry.js";

/** The normal policy the DSH base profile resolves from an omitted config. */
function normalPolicy(overrides = {}) {
  return {
    mode: "normal",
    maxRetries: 5,
    retryableCodes: ["EMPTY_RESPONSE", "RATE_LIMIT", "SERVER", "TIMEOUT", "TRANSPORT"],
    initialDelayMs: 500,
    maxDelayMs: 10000,
    jitterRatio: 0.1,
    ...overrides,
  };
}

function alwaysPolicy(overrides = {}) {
  return {
    mode: "always",
    initialDelayMs: 500,
    maxDelayMs: 10000,
    jitterRatio: 0.1,
    ...overrides,
  };
}

function failure(overrides = {}) {
  return { code: "RATE_LIMIT", message: "busy", providerRetryAfterMs: null, ...overrides };
}

test("a terminal error finish exposes its raw failure", () => {
  const reason = {
    kind: "error",
    failure: { code: "RATE_LIMIT", message: "slow down", providerRetryAfterMs: 2500 },
  };
  assert.deepEqual(retryFailureOf(reason), {
    code: "RATE_LIMIT",
    message: "slow down",
    providerRetryAfterMs: 2500,
  });
});

test("a stop, an abort, or a missing reason is not a retryable failure", () => {
  assert.equal(retryFailureOf({ kind: "stop" }), null);
  assert.equal(retryFailureOf({ kind: "aborted", failure: { code: "ABORTED" } }), null);
  assert.equal(retryFailureOf(null), null);
  // An error without a code is still a failure, and always mode may retry it.
  assert.deepEqual(retryFailureOf({ kind: "error" }), {
    code: "",
    message: "",
    providerRetryAfterMs: null,
  });
});

test("the final error text keeps the message and the code", () => {
  assert.equal(retryFailureText(null), "the model call failed");
  assert.equal(retryFailureText({ code: "", message: "" }), "the model call failed");
  assert.equal(
    retryFailureText({ code: "RATE_LIMIT", message: "" }),
    "the model call failed (RATE_LIMIT)",
  );
  assert.equal(retryFailureText({ code: "", message: "busy" }), "busy");
  assert.equal(retryFailureText({ code: "RATE_LIMIT", message: "busy" }), "busy (RATE_LIMIT)");
});

test("a resolved normal policy is detached and kept whole", () => {
  const source = normalPolicy();
  const policy = normalizeRetryPolicy(source);
  assert.deepEqual(policy, source);
  assert.notEqual(policy.retryableCodes, source.retryableCodes);
});

test("an invalid or unknown policy resolves to no retry", () => {
  assert.equal(normalizeRetryPolicy(null), null);
  assert.equal(normalizeRetryPolicy({ mode: "sometimes" }), null);
  assert.equal(normalizeRetryPolicy(normalPolicy({ maxRetries: -1 })), null);
  assert.equal(normalizeRetryPolicy(normalPolicy({ retryableCodes: [] })), null);
  assert.equal(normalizeRetryPolicy(normalPolicy({ retryableCodes: ["A", "A"] })), null);
  assert.equal(normalizeRetryPolicy(normalPolicy({ initialDelayMs: 0 })), null);
  assert.equal(normalizeRetryPolicy(normalPolicy({ initialDelayMs: 20000 })), null);
  assert.equal(
    normalizeRetryPolicy(normalPolicy({ initialDelayMs: 1, maxDelayMs: 2147483648 })),
    null,
  );
  assert.equal(normalizeRetryPolicy(normalPolicy({ jitterRatio: 2 })), null);
  // Always mode ignores normal-only fields and needs no attempt cap.
  assert.deepEqual(normalizeRetryPolicy(alwaysPolicy({ maxRetries: 5 })), alwaysPolicy());
});

test("reading the policy reports one problem kind and never throws", () => {
  const problems = [];
  const missing = readProviderRetryPolicy({}, "p", (problem) => problems.push(problem));
  assert.equal(missing, null);
  assert.deepEqual(problems, ["missing"]);

  const failed = readProviderRetryPolicy(
    {
      providerRetryPolicy() {
        throw new Error("boom");
      },
    },
    "p",
    (problem) => problems.push(problem),
  );
  assert.equal(failed, null);
  assert.deepEqual(problems, ["missing", "failed"]);

  const invalid = readProviderRetryPolicy(
    { providerRetryPolicy: () => ({ mode: "sometimes" }) },
    "p",
    (problem) => problems.push(problem),
  );
  assert.equal(invalid, null);
  assert.deepEqual(problems, ["missing", "failed", "invalid"]);

  const valid = readProviderRetryPolicy({ providerRetryPolicy: () => normalPolicy() }, "p");
  assert.deepEqual(valid, normalPolicy());
});

test("local backoff doubles up to the cap and applies symmetric jitter", () => {
  const policy = normalPolicy({ initialDelayMs: 500, maxDelayMs: 10000, jitterRatio: 0.1 });
  // random 0.5 puts the jitter multiplier at exactly 1.
  assert.equal(localRetryDelay(policy, 1, () => 0.5), 500);
  assert.equal(localRetryDelay(policy, 2, () => 0.5), 1000);
  assert.equal(localRetryDelay(policy, 3, () => 0.5), 2000);
  assert.equal(localRetryDelay(policy, 99, () => 0.5), 10000);
  // The extremes stay inside the policy bounds.
  assert.equal(localRetryDelay(policy, 1, () => 0), 450);
  assert.equal(localRetryDelay(policy, 99, () => 1), 10000);
});

test("normal mode retries only its codes within its budget", () => {
  const policy = normalPolicy({ maxRetries: 2 });
  assert.deepEqual(planRetry({ policy, failure: failure(), retry: 1, random: () => 0.5 }), {
    retry: 1,
    delayMs: 500,
  });
  assert.deepEqual(planRetry({ policy, failure: failure(), retry: 2, random: () => 0.5 }), {
    retry: 2,
    delayMs: 1000,
  });
  assert.equal(planRetry({ policy, failure: failure(), retry: 3, random: () => 0.5 }), null);
  assert.equal(
    planRetry({ policy, failure: failure({ code: "AUTH" }), retry: 1, random: () => 0.5 }),
    null,
  );
  assert.equal(planRetry({ policy: null, failure: failure(), retry: 1 }), null);
  assert.equal(planRetry({ policy, failure: null, retry: 1 }), null);
});

test("a provider Retry-After replaces local backoff when it fits", () => {
  const policy = normalPolicy({ maxDelayMs: 10000 });
  assert.deepEqual(
    planRetry({
      policy,
      failure: failure({ providerRetryAfterMs: 2500 }),
      retry: 1,
      random: () => 0.5,
    }),
    { retry: 1, delayMs: 2500 },
  );
});

test("an over-cap Retry-After stops normal mode and falls back in always mode", () => {
  const normal = normalPolicy({ maxDelayMs: 10000 });
  assert.equal(
    planRetry({
      policy: normal,
      failure: failure({ providerRetryAfterMs: 60000 }),
      retry: 1,
      random: () => 0.5,
    }),
    null,
  );
  const always = alwaysPolicy({ maxDelayMs: 10000 });
  assert.deepEqual(
    planRetry({
      policy: always,
      failure: failure({ providerRetryAfterMs: 60000 }),
      retry: 1,
      random: () => 0.5,
    }),
    { retry: 1, delayMs: 500 },
  );
});

test("always mode retries any code without an attempt limit", () => {
  const policy = alwaysPolicy();
  assert.deepEqual(
    planRetry({ policy, failure: failure({ code: "AUTH" }), retry: 99, random: () => 0.5 }),
    { retry: 99, delayMs: 10000 },
  );
});

test("the scheduled retry record carries the policy cap and the failed request", () => {
  const policy = normalPolicy({ maxRetries: 4 });
  const state = retryStateOf({
    plan: { retry: 3, delayMs: 2000 },
    policy,
    failure: failure(),
    scheduledAt: 1234,
  });
  assert.deepEqual(state, {
    retry: 3,
    mode: "normal",
    maxRetries: 4,
    delayMs: 2000,
    failure: { code: "RATE_LIMIT", message: "busy" },
    state: "scheduled",
    scheduledAt: 1234,
  });

  const infinite = retryStateOf({
    plan: { retry: 1, delayMs: 500 },
    policy: alwaysPolicy(),
    failure: failure(),
    scheduledAt: 1,
  });
  assert.equal(infinite.maxRetries, null);
  assert.equal(infinite.mode, "always");
});

test("a huge failure message is bounded before it reaches the record", () => {
  const state = retryStateOf({
    plan: { retry: 1, delayMs: 500 },
    policy: normalPolicy(),
    failure: failure({ message: "x".repeat(ASK_RETRY_MESSAGE_MAX_CHARS + 50) }),
    scheduledAt: 1,
  });
  assert.equal(state.failure.message.length, ASK_RETRY_MESSAGE_MAX_CHARS + 1);
  assert.ok(state.failure.message.endsWith("…"));
});

test("a cancellable delay returns true after the wait and false on abort", async () => {
  assert.equal(await cancellableDelay(1, new AbortController().signal), true);

  const controller = new AbortController();
  const waiting = cancellableDelay(60000, controller.signal);
  controller.abort();
  assert.equal(await waiting, false);

  const already = new AbortController();
  already.abort();
  assert.equal(await cancellableDelay(60000, already.signal), false);
});
