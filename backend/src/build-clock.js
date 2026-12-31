"use strict";

/**
 * Calendar day at the machine that is building or assembling this copy.
 *
 * A build stamp is printed for a person, so its date follows the clock of
 * the machine that made the build. `toISOString()` is deliberately not used:
 * it converts to UTC and can make a shortly-after-midnight local build look
 * like yesterday (and, at a year boundary, like the previous year).
 */
function localDay(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

module.exports = { localDay };
