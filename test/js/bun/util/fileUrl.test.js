import { fileURLToPath, pathToFileURL } from "bun";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";
import {
  cannotHoldGigabyteString,
  cannotReachRealLimit,
  MiB,
  withStringLimit,
  withURLParserLimit,
} from "../../web/url/string-limit";

describe("pathToFileURL", () => {
  it("should convert a path to a file url", () => {
    expect(pathToFileURL("/path/to/file.js").href).toBe("file:///path/to/file.js");
  });

  it("should handle relative paths longer than PATH_MAX", () => {
    const long = Buffer.alloc(6000, "a").toString();
    const url = pathToFileURL(long);
    expect(url.href.endsWith("/" + long)).toBe(true);
  });

  it("should normalize long relative paths with .. segments", () => {
    const input = Buffer.alloc(14000, "abcdef/").toString() + Buffer.alloc(6000, "../").toString() + "final";
    const url = pathToFileURL(input);
    expect(url.href).toBe(`${pathToFileURL(process.cwd())}/final`);
  });
});

describe("fileURLToPath", () => {
  const absoluteErrorMessage = "File URL path must be an absolute";
  it("should convert a file url to a path", () => {
    if (isWindows) {
      expect(() => fileURLToPath("file:///path/to/file.js")).toThrow(absoluteErrorMessage);
    } else {
      expect(fileURLToPath("file:///path/to/file.js")).toBe("/path/to/file.js");
    }
  });

  it("should convert a URL to a path", () => {
    if (isWindows) {
      expect(() => fileURLToPath(new URL("file:///path/to/file.js"))).toThrow(absoluteErrorMessage);
    } else {
      expect(fileURLToPath(new URL("file:///path/to/file.js"))).toBe("/path/to/file.js");
    }
  });

  it("should fail on non-file: URLs", () => {
    expect(() => fileURLToPath(new URL("http:///path/to/file.js"))).toThrow();
  });

  describe("should fail on non URLs", () => {
    const fuzz = [1, true, Symbol("foo"), {}, [], () => {}, null, undefined, NaN, Infinity, -Infinity, new Boolean()];
    fuzz.forEach(value => {
      it(`${String(value)}`, () => {
        expect(() => fileURLToPath(value)).toThrow();
      });
    });
  });

  it("should add absolute part to relative file (#6456)", () => {
    const url = pathToFileURL("foo.txt");
    expect(url.href).toBe(`${pathToFileURL(process.cwd())}/foo.txt`);
  });

  it.skipIf(isWindows)("a backslash is part of the file name", () => {
    const url = pathToFileURL("a\\b/..\\c");
    expect(url.href).toBe(`${pathToFileURL(process.cwd())}/a%5Cb/..%5Cc`);
    expect(fileURLToPath(url)).toBe(`${process.cwd()}/a\\b/..\\c`);
  });

  it("should roundtrip", () => {
    const url = pathToFileURL(import.meta.path);
    expect(fileURLToPath(url)).toBe(import.meta.path);
    expect(fileURLToPath(import.meta.url)).toBe(import.meta.path);
  });

  // WTF gives the null URL for a path that is longer than a string can be once percent-encoded, and the null string for
  // the path of a URL that is too long to decode. Each aborted the process before. Each string here is 1 GB.
  describe.skipIf(cannotHoldGigabyteString)("a path that is too long", () => {
    async function run(script) {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const outcome = fn => { try { return fn()?.length; } catch (e) { return e.name + ": " + e.message; } };` +
            script,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode, signalCode: proc.signalCode };
    }

    it("pathToFileURL throws a RangeError", async () => {
      // Each U+00E9 is six characters in the path of a URL.
      expect(
        await run(
          `console.log(outcome(() => Bun.pathToFileURL("/" + Buffer.alloc(2 ** 30, 0xe9).toString("latin1"))));`,
        ),
      ).toEqual({ stdout: "RangeError: Out of memory\n", stderr: "", exitCode: 0, signalCode: null });
    });

    // A debug build needs minutes to parse a URL of 1 GB.
    it.skipIf(cannotReachRealLimit)("fileURLToPath throws a RangeError", async () => {
      // The decoder of a path takes at most 2 ** 30 - 1 bytes if one of them is not ASCII.
      const root = isWindows ? "file:///C:/" : "file:///";
      expect(
        await run(`
          const long = "${root}%C3%A9" + Buffer.alloc(2 ** 30, "a").toString("latin1");
          console.log(outcome(() => Bun.fileURLToPath(long)));
        `),
      ).toEqual({ stdout: "RangeError: Out of memory\n", stderr: "", exitCode: 0, signalCode: null });
    });
  });

  // The URL parser of WTF gives the null URL for a URL that it writes to more characters than a string holds. The test
  // lowers that limit to 1,000 characters. Each U+00E9 is six characters in a URL.
  it("throws a RangeError for a string that is too long for a URL", () => {
    withURLParserLimit(1000, () => {
      const root = isWindows ? "file:///C:/" : "file:///";
      expect(() => fileURLToPath(root + Buffer.alloc(200, 0xe9).toString("latin1"))).toThrow(
        expect.objectContaining({ name: "RangeError", message: "Out of memory" }),
      );
      expect(fileURLToPath(root + Buffer.alloc(100, 0xe9).toString("latin1"))).toHaveLength(isWindows ? 103 : 101);
    });
  });

  // WTF gives the null string for this path too, and it is not too long. On Windows the escape decodes to U+FFFD.
  it.skipIf(isWindows)("a path with an escape that is not UTF-8 is the empty string", () => {
    expect(fileURLToPath("file:///%ff")).toBe("");
    // A long one, with the limit of a string lowered to less than its length.
    withStringLimit(MiB, () => {
      expect(fileURLToPath("file:///%ff" + Buffer.alloc(600_000, "a").toString())).toBe("");
    });
  });
});
