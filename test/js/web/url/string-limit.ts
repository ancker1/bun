// For the tests of URL and URLSearchParams with a result that is too long for a string (2 ** 31 - 1 characters).
import { setSyntheticAllocationLimitForTesting, setURLParserOutputLimitForTesting } from "bun:internal-for-testing";
import { isASAN, isDebug } from "harness";
import os from "node:os";

export const MiB = 1024 * 1024;

export const outOfMemory = { name: "RangeError", message: "Out of memory" };

// A string of one Latin-1 character. The default is U+00E9, which is six characters ("%C3%A9") when serialized.
export const repeated = (count: number, character = "\u00e9") =>
  Buffer.alloc(count, character, "latin1").toString("latin1");

// 1 MiB stands in for 2 ** 31 - 1. The limit is process-wide, so each test puts it back.
export function withStringLimit(limit: number, fn: () => void) {
  const previous = setSyntheticAllocationLimitForTesting(limit);
  try {
    fn();
  } finally {
    setSyntheticAllocationLimitForTesting(previous);
  }
}

// The URL parser of WTF writes at most `limit` characters for one URL while `fn` runs: `limit` stands in for
// 2 ** 31 - 1. The parser holds 256 characters without an allocation, so a lower limit has no effect. The limit is
// process-wide.
export function withURLParserLimit(limit: number, fn: () => void | Promise<void>) {
  const restore = () => setURLParserOutputLimitForTesting(2 ** 31 - 1);
  setURLParserOutputLimitForTesting(limit);
  let result: void | Promise<void>;
  try {
    result = fn();
  } catch (error) {
    restore();
    throw error;
  }
  if (result instanceof Promise) return result.finally(restore);
  restore();
}

// The error, or the length of what was returned. Never the value: under the limit the test runner cannot print it.
export function outcome(fn: () => { length: number } | undefined | void) {
  try {
    return fn()?.length;
  } catch (e: any) {
    return { name: e.name, message: e.message };
  }
}

// A process at the real limit commits 2 to 3 GB, and a debug or ASAN build needs minutes for it.
const memory = Math.min(os.totalmem(), process.constrainedMemory() || Infinity);
export const cannotReachRealLimit = isDebug || isASAN || memory < 8 * 1024 ** 3;
// For an input that is itself as long as a string can be: the process commits 4 to 6 GB.
export const cannotHoldLongestString = cannotReachRealLimit || memory < 16 * 1024 ** 3;
// For a case that only holds a string of 1 GB and fails before it works on it: 3 GB and 1 s, in a debug build too.
export const cannotHoldGigabyteString = memory < 8 * 1024 ** 3;
