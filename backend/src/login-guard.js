"use strict";

/**
 * What stands between the sign-in form and a password-guessing script.
 *
 * Two separate problems, found together in the Phase 1 audit (P0-2),
 * and they need different answers:
 *
 * GUESSING. /api/auth/login had no limit of any kind. Every other
 * unauthenticated endpoint on the desk is throttled; this one, the
 * one that hands out tokens, was not.
 *
 * COST. Verifying a password is deliberately expensive - bcrypt at
 * cost 12, which is roughly a quarter of a second of pure CPU. That
 * is correct against an attacker with the database, and it is a
 * weapon against the desk itself: a handful of concurrent login
 * requests, from anybody, authenticated or not, is enough to saturate
 * the one thread that also has to answer "close this position". On a
 * trading desk an unavailable close button is a money loss, so this
 * is not a theoretical denial of service.
 *
 * The answers, in order:
 *
 *   1. a progressive delay per (source, account), not a lockout. A
 *      lockout is a denial-of-service tool pointed at the legitimate
 *      owner of the account - anybody who knows a username can lock
 *      it. Attempts are never refused forever: the wait grows, caps,
 *      and clears the moment a correct password arrives;
 *
 *   2. the delay is a refusal with a Retry-After, not a sleep. Making
 *      the server hold the request open is exactly the resource
 *      exhaustion being defended against;
 *
 *   3. a hard ceiling on how many password checks may run at once,
 *      with the rest queued and the queue itself bounded. Even
 *      asynchronous bcrypt costs CPU; what must be bounded is how
 *      much of it the machine will spend at any one moment.
 *
 * Nothing here reads a header the caller controls. The key is built
 * from the socket address and the account being attempted, because a
 * throttle keyed on something the attacker can rewrite per request is
 * decoration. (The desk's older rateLimited() does trust
 * X-Forwarded-For; that is a separate audit finding and is not
 * touched here.)
 *
 * State is per-process and in memory. That is the right lifetime: it
 * is a brake on live traffic, not an audit record, and the access log
 * already keeps the record.
 */

/* Attempts that draw no delay at all. Fat fingers and a forgotten
   caps lock are not an attack, and a desk that punishes the second
   wrong password teaches people to distrust it. */
const FREE_ATTEMPTS = 5;

/* The wait after the free attempts, doubling each failure. Starting
   at a second and capping at a minute puts a guessing script at about
   one attempt a minute - useless against even a weak password - while
   the worst a real person waits after a bad run is a minute. */
const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 60_000;

/* How long a quiet failure record is kept. Long enough that a slow
   script cannot simply pause to clear its history, short enough that
   yesterday's typo is not held against anybody. */
const FORGET_MS = 30 * 60 * 1000;

/* Password checks allowed to run at the same time, and how many may
   wait. Four is a working figure, not a measurement: it keeps a
   multi-core machine useful while leaving the event loop time for
   everything else. The queue is bounded because an unbounded one
   converts a CPU attack into a memory attack. */
const MAX_CONCURRENT_CHECKS = 4;
const MAX_QUEUED_CHECKS = 64;

/** The in-memory failure record, keyed by `${source}|${account}`. */
const failures = new Map();

function now() {
  return Date.now();
}

/**
 * The address a request really came from.
 *
 * Deliberately NOT x-forwarded-for: the whole point of this key is
 * that the caller cannot choose it.
 */
function sourceOf(req) {
  const raw = String((req && (req.ip || (req.socket && req.socket.remoteAddress))) || "local");
  return raw.replace(/^::ffff:/, "");
}

function keyOf(req, account) {
  return `${sourceOf(req)}|${String(account || "").trim().toLowerCase()}`;
}

function sweep() {
  const cutoff = now() - FORGET_MS;
  for (const [key, row] of failures) {
    if (row.last < cutoff) failures.delete(key);
  }
}

/* `count` is how many failures have been recorded. FREE_ATTEMPTS of
   them cost nothing, so the wait starts once the count REACHES the
   free allowance - the attempt after the last free one. */
function delayFor(count) {
  if (count < FREE_ATTEMPTS) return 0;
  const steps = count - FREE_ATTEMPTS;
  return Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** steps);
}

/**
 * May this attempt be made now?
 *
 * Returns `{ allowed, retryAfterMs }`. A caller that is told no should
 * answer 429 immediately and do no password work at all - that
 * refusal is the point.
 */
function check(req, account) {
  sweep();
  const row = failures.get(keyOf(req, account));
  if (!row) return { allowed: true, retryAfterMs: 0 };
  const wait = row.until - now();
  if (wait > 0) return { allowed: false, retryAfterMs: wait };
  return { allowed: true, retryAfterMs: 0 };
}

/** A wrong password. The next attempt from this pair waits longer. */
function fail(req, account) {
  const key = keyOf(req, account);
  const row = failures.get(key) || { count: 0, last: 0, until: 0 };
  row.count += 1;
  row.last = now();
  row.until = row.last + delayFor(row.count);
  failures.set(key, row);
  return row.count;
}

/**
 * A correct password. The record is dropped, not decremented.
 *
 * Someone who gets in has demonstrated they are not guessing, and
 * leaving a tail of penalties behind a successful sign-in is how a
 * throttle starts punishing the person it exists to protect.
 */
function succeed(req, account) {
  failures.delete(keyOf(req, account));
}

/* ------------------------------------------------------------------ *
 * The cost ceiling.
 * ------------------------------------------------------------------ */

let running = 0;
const waiting = [];

/**
 * Run one password check, with at most MAX_CONCURRENT_CHECKS in
 * flight across the whole process.
 *
 * Rejects with a `busy` error when the queue is full rather than
 * growing it. A caller that cannot be served right now is better told
 * so - the alternative is a queue that outlives the patience of every
 * request in it and takes the desk's memory with it.
 */
function withCostLimit(work) {
  if (running >= MAX_CONCURRENT_CHECKS && waiting.length >= MAX_QUEUED_CHECKS) {
    const err = new Error("busy");
    err.code = "AUTH_BUSY";
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    const start = () => {
      running += 1;
      Promise.resolve()
        .then(work)
        .then(resolve, reject)
        .finally(() => {
          running -= 1;
          const next = waiting.shift();
          if (next) next();
        });
    };
    if (running < MAX_CONCURRENT_CHECKS) start();
    else waiting.push(start);
  });
}

/** Test and diagnostic view. Never used to make a decision. */
function stats() {
  return { tracked: failures.size, running, queued: waiting.length };
}

/** Drop all state. For tests, and for a deliberate operator reset. */
function reset() {
  failures.clear();
  waiting.length = 0;
  running = 0;
}

module.exports = {
  check,
  fail,
  succeed,
  withCostLimit,
  stats,
  reset,
  sourceOf,
  FREE_ATTEMPTS,
  BASE_DELAY_MS,
  MAX_DELAY_MS,
  MAX_CONCURRENT_CHECKS,
  MAX_QUEUED_CHECKS,
};
