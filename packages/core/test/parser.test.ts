import { describe, expect, it } from "vitest";
import {
  buildRef,
  classifyToken,
  matchInstallCommand,
  parseInstallCommand,
  skipSegmentPrefix,
  splitNameAndVersion,
  splitSegments,
  tokenize,
} from "../src/parser.js";
import type { Ecosystem } from "../src/types.js";

function match(segment: string): { ecosystem: Ecosystem; rest: string[] } | null {
  return matchInstallCommand(skipSegmentPrefix(tokenize(segment)));
}

describe("splitSegments", () => {
  it.each([
    ["a && b", ["a", "b"]],
    ["a || b", ["a", "b"]],
    ["a ; b", ["a", "b"]],
    ["a | b", ["a", "b"]],
    ["a && b | c; d", ["a", "b", "c", "d"]],
    ["a;;b", ["a", "b"]],
    ["  ", []],
  ])("splits %j", (command, expected) => {
    expect(splitSegments(command)).toEqual(expected);
  });

  it("keeps quoted delimiters in one segment", () => {
    expect(splitSegments('npm install "a;b"')).toEqual(['npm install "a;b"']);
    expect(splitSegments("npm install 'a && b' | cat")).toEqual(["npm install 'a && b'", "cat"]);
  });
});

describe("tokenize", () => {
  it("splits on whitespace", () => {
    expect(tokenize("npm   install\treact")).toEqual(["npm", "install", "react"]);
  });

  it("strips double and single quotes", () => {
    expect(tokenize('npm install "a;b"')).toEqual(["npm", "install", "a;b"]);
    expect(tokenize("pip install 'requests>=2'")).toEqual(["pip", "install", "requests>=2"]);
  });

  it("keeps whitespace inside quotes in one token", () => {
    expect(tokenize('echo "a b"')).toEqual(["echo", "a b"]);
  });
});

describe("skipSegmentPrefix", () => {
  it("drops sudo and assignments", () => {
    expect(skipSegmentPrefix(["sudo", "FOO=1", "BAR=2", "pip", "install"])).toEqual([
      "pip",
      "install",
    ]);
  });

  it("does not skip invalid assignment names or options", () => {
    expect(skipSegmentPrefix(["1FOO=x", "npm"])).toEqual(["1FOO=x", "npm"]);
    expect(skipSegmentPrefix(["--a=b", "npm"])).toEqual(["--a=b", "npm"]);
  });
});

describe("matchInstallCommand", () => {
  const cases: Array<[string, Ecosystem]> = [
    ["npm i", "npm"],
    ["npm install", "npm"],
    ["npm add", "npm"],
    ["pnpm add", "npm"],
    ["pnpm i", "npm"],
    ["pnpm install", "npm"],
    ["yarn add", "npm"],
    ["bun add", "npm"],
    ["pip install", "pypi"],
    ["pip3 install", "pypi"],
    ["python -m pip install", "pypi"],
    ["python3 -m pip install", "pypi"],
    ["py -m pip install", "pypi"],
    ["uv add", "pypi"],
    ["uv pip install", "pypi"],
    ["poetry add", "pypi"],
  ];

  it.each(cases)("matches %s", (prefix, ecosystem) => {
    expect(match(`${prefix} foo bar`)).toEqual({ ecosystem, rest: ["foo", "bar"] });
    expect(match(prefix)).toEqual({ ecosystem, rest: [] });
  });

  it("handles sudo and environment assignments", () => {
    expect(match("sudo npm install react")).toEqual({ ecosystem: "npm", rest: ["react"] });
    expect(match("NODE_ENV=production npm install react")).toEqual({
      ecosystem: "npm",
      rest: ["react"],
    });
    expect(match("sudo FOO=1 BAR=2 pip install requests")).toEqual({
      ecosystem: "pypi",
      rest: ["requests"],
    });
  });

  it("returns the unquoted argument for quoted delimiters", () => {
    expect(match('npm install "a;b"')).toEqual({ ecosystem: "npm", rest: ["a;b"] });
  });

  it.each([
    "npm view react",
    "npm run build",
    "npm ci",
    "pip list",
    "pip show requests",
    "FOO=1 npm view react",
    "1FOO=x npm install react",
    "echo hello",
    "",
  ])("returns null for %j", (segment) => {
    expect(match(segment)).toBeNull();
  });
});

describe("splitNameAndVersion", () => {
  it.each([
    ["react", "npm", { name: "react" }],
    ["react@18.2.0", "npm", { name: "react", version: "18.2.0" }],
    ["@types/node", "npm", { name: "@types/node" }],
    ["@types/node@20", "npm", { name: "@types/node", version: "20" }],
    ["requests", "pypi", { name: "requests" }],
    ["requests==2.31", "pypi", { name: "requests", version: "==2.31" }],
    ["requests>=2,<3", "pypi", { name: "requests", version: ">=2,<3" }],
    ["requests[socks]", "pypi", { name: "requests" }],
    ["requests[socks]>=2", "pypi", { name: "requests", version: ">=2" }],
  ] as const)("splits %s (%s)", (token, ecosystem, expected) => {
    expect(splitNameAndVersion(token, ecosystem)).toEqual(expected);
  });
});

describe("buildRef", () => {
  it("uses the shared normalizer and leaves intent undefined", () => {
    const ref = buildRef("Requests_Foo", "==1", "pypi", "hook", "pip install Requests_Foo==1");
    expect(ref.normalizedName).toBe("requests-foo");
    expect(ref.version).toBe("==1");
    expect(ref.source).toBe("hook");
    expect(ref.rawCommand).toBe("pip install Requests_Foo==1");
    expect(ref.intent).toBeUndefined();
  });
});

describe("splitNameAndVersion version forms", () => {
  it("splits the documented examples", () => {
    expect(splitNameAndVersion("react@18.2.0", "npm")).toEqual({ name: "react", version: "18.2.0" });
    expect(splitNameAndVersion("@types/node@20", "npm")).toEqual({
      name: "@types/node",
      version: "20",
    });
    expect(splitNameAndVersion("requests==2.31", "pypi")).toEqual({
      name: "requests",
      version: "==2.31",
    });
    expect(splitNameAndVersion("requests[socks]>=2", "pypi")).toEqual({
      name: "requests",
      version: ">=2",
    });
  });

  it("omits the version key when it is empty", () => {
    expect(splitNameAndVersion("react@", "npm")).toEqual({ name: "react" });
    expect(splitNameAndVersion("requests[socks]", "pypi")).toEqual({ name: "requests" });
  });
});

describe("classifyToken", () => {
  it.each(["--save-dev", "-D", "-g", "--no-save", "--registry=https://x", "--index-url=https://x/simple"])(
    "skips option %s",
    (token) => {
      expect(classifyToken(token, "react")).toEqual({ kind: "skip" });
    },
  );

  it.each([
    "--registry",
    "--index-url",
    "--extra-index-url",
    "-i",
    "-r",
    "-c",
    "-e",
    "--editable",
    "--target",
  ])("skips value option %s together with its value", (token) => {
    expect(classifyToken(token, "https://x")).toEqual({ kind: "skip-with-next" });
  });

  it.each([
    "./lib",
    "../lib",
    "/abs/path",
    "~/lib",
    "https://example.com/pkg.tgz",
    "git+https://github.com/user/repo.git",
    "github:user/repo",
    "user/repo",
    "pkg.whl",
    "pkg-1.0.tar.gz",
  ])("treats %s as a non-registry spec", (token) => {
    expect(classifyToken(token, undefined)).toEqual({ kind: "non-registry" });
  });

  it.each(["react", "react@18.2.0", "@types/node", "@types/node@20", "requests==2.31", "requests[socks]>=2"])(
    "treats %s as a package",
    (token) => {
      expect(classifyToken(token, undefined)).toEqual({ kind: "package" });
    },
  );
});

describe("parseInstallCommand", () => {
  it("finds an install hidden in a chain", () => {
    const refs = parseInstallCommand("a && npm i x | y", "hook");
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({
      ecosystem: "npm",
      name: "x",
      normalizedName: "x",
      source: "hook",
      rawCommand: "npm i x",
    });
    expect(refs[0]?.version).toBeUndefined();
  });

  it("analyzes every segment on its own", () => {
    const refs = parseInstallCommand("npm i a; pip install b || yarn add c", "cli");
    expect(refs.map((r) => [r.ecosystem, r.name])).toEqual([
      ["npm", "a"],
      ["pypi", "b"],
      ["npm", "c"],
    ]);
  });

  it("keeps quoted delimiters in one segment", () => {
    const refs = parseInstallCommand('npm install "a;b"', "mcp");
    expect(refs.map((r) => r.name)).toEqual(["a;b"]);
  });

  it.each(["npm install", "npm i", "pnpm i", "pnpm install", "pnpm i -D", "npm ci", "npm view react", "pip list"])(
    "returns no refs for %j",
    (command) => {
      expect(parseInstallCommand(command, "hook")).toEqual([]);
    },
  );

  it("returns one ref per occurrence of a duplicated package", () => {
    const refs = parseInstallCommand("npm install react react", "hook");
    expect(refs.map((r) => r.name)).toEqual(["react", "react"]);
  });

  it("keeps sudo and assignments in rawCommand", () => {
    const sudo = parseInstallCommand("sudo npm install react", "hook");
    expect(sudo[0]?.rawCommand).toBe("sudo npm install react");

    const full = "sudo FOO=1 BAR=2 pip install requests==2.31";
    const refs = parseInstallCommand(`ls && ${full}`, "hook");
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({
      ecosystem: "pypi",
      name: "requests",
      version: "==2.31",
      rawCommand: full,
    });

    const env = parseInstallCommand("NODE_ENV=production npm install react", "hook");
    expect(env[0]?.rawCommand).toBe("NODE_ENV=production npm install react");
  });

  it("skips options, value options and non-registry specs", () => {
    const refs = parseInstallCommand(
      "npm install -D --registry https://r.example ./lib user/repo @types/node@20 --save-exact",
      "hook",
    );
    expect(refs.map((r) => [r.name, r.version])).toEqual([["@types/node", "20"]]);
  });

  it("sets the source from the argument", () => {
    expect(parseInstallCommand("npm i x", "web")[0]?.source).toBe("web");
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["number", 42],
    ["object", { command: "npm i x" }],
    ["array", ["npm i x"]],
    ["symbol", Symbol("npm i x")],
    ["boolean", true],
    ["bigint", 1n],
    ["function", () => "npm i x"],
  ])("returns [] for non-string input (%s)", (_label, input) => {
    expect(parseInstallCommand(input, "hook")).toEqual([]);
  });

  it.each(["", " ", "   \t\n  "])("returns [] for empty or whitespace input %j", (command) => {
    expect(parseInstallCommand(command, "hook")).toEqual([]);
  });

  it("never throws on odd input", () => {
    for (const command of ['npm i "unterminated', "npm i '", "&&", "||;|", "npm i \u0000", "npm i @", "pip install [", "npm i @/"]) {
      expect(() => parseInstallCommand(command, "hook")).not.toThrow();
      expect(Array.isArray(parseInstallCommand(command, "hook"))).toBe(true);
    }
  });

  it("returns the same result on repeated calls", () => {
    const command = "sudo npm i a b@1 && pip install c";
    expect(parseInstallCommand(command, "hook")).toEqual(parseInstallCommand(command, "hook"));
  });
});
