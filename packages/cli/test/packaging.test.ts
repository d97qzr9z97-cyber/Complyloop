import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

/** What has to be true for `npx @complyloop/cli` to work for a stranger.
 *
 * These are cheap invariants that break silently and expensively: a missing
 * `engines` field surfaces as a stack trace on someone else's Node 18, a
 * missing `publishConfig.access` makes the first publish of a scoped package
 * fail or land private, and a `publishConfig` that forgets `exports` publishes
 * a package whose entry point resolves to TypeScript source the consumer
 * cannot run. None of it is caught by the type checker or by any other test. */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function publishedPackages(): { name: string; path: string; json: Record<string, any> }[] {
  const dirs = [
    ...readdirSync(join(ROOT, "packages"), { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== "frameworks")
      .map((e) => join(ROOT, "packages", e.name)),
    ...readdirSync(join(ROOT, "packages", "frameworks"), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => join(ROOT, "packages", "frameworks", e.name)),
  ];
  return dirs
    .filter((d) => existsSync(join(d, "package.json")))
    .map((d) => {
      const json = JSON.parse(readFileSync(join(d, "package.json"), "utf-8"));
      return { name: json.name as string, path: d, json };
    })
    .filter((p) => p.json.private !== true);
}

describe("every published package is installable by a stranger", () => {
  const pkgs = publishedPackages();

  test("there are nine of them, all @complyloop-scoped", () => {
    expect(pkgs).toHaveLength(9);
    for (const p of pkgs) expect(p.name.startsWith("@complyloop/")).toBe(true);
  });

  test("each declares the Node floor the code actually needs", () => {
    for (const p of pkgs) expect(p.json.engines?.node, p.name).toBe(">=20");
  });

  test("each publishes publicly — a scoped package defaults to restricted", () => {
    for (const p of pkgs) expect(p.json.publishConfig?.access, p.name).toBe("public");
  });

  test("publishConfig repoints every entry point at dist", () => {
    // In the workspace, `main`/`exports` deliberately resolve to TypeScript so
    // tsx can run the sources. publishConfig is what makes an INSTALLED copy
    // load the compiled build instead — miss it and the published package
    // imports a .ts file the consumer has no way to execute.
    for (const p of pkgs) {
      const pc = p.json.publishConfig ?? {};
      expect(pc.main, `${p.name} publishConfig.main`).toMatch(/^\.\/dist\//);
      expect(pc.types, `${p.name} publishConfig.types`).toMatch(/^\.\/dist\//);
      expect(pc.exports?.["."]?.import, `${p.name} publishConfig.exports`).toMatch(/^\.\/dist\//);
    }
  });

  test("each ships dist, and data-bearing packages ship their data", () => {
    for (const p of pkgs) expect(p.json.files, p.name).toContain("dist");
    const filesOf = (name: string): string[] => {
      const pkg = pkgs.find((p) => p.name === name);
      expect(pkg, `${name} is missing from the workspace`).toBeDefined();
      return pkg!.json.files as string[];
    };
    expect(filesOf("@complyloop/docanalysis")).toContain("rubrics");
    expect(filesOf("@complyloop/report")).toContain("i18n");
    expect(filesOf("@complyloop/framework-sdaia")).toContain("controls");
    expect(filesOf("@complyloop/framework-pdpl-ksa")).toContain("controls");
  });
});

describe("the model runtime is never part of a default install", () => {
  // It was an `optionalDependency`, which npm installs BY DEFAULT — so every
  // install pulled ~51 MB of native bindings plus a postinstall script for a
  // feature most users never turn on. Measured: 149 MB → ~98 MB once removed.
  // The whole "download the tool without a model" premise rests on this.
  const RUNTIME = "node-llama-cpp";

  test("it appears in no package's dependencies or optionalDependencies", () => {
    for (const p of publishedPackages()) {
      expect(Object.keys(p.json.dependencies ?? {}), `${p.name} dependencies`).not.toContain(
        RUNTIME,
      );
      expect(
        Object.keys(p.json.optionalDependencies ?? {}),
        `${p.name} optionalDependencies`,
      ).not.toContain(RUNTIME);
    }
  });

  test("the CLI declares it as an optional peer, and keeps it for its own tests", () => {
    const cli = JSON.parse(readFileSync(join(ROOT, "packages", "cli", "package.json"), "utf-8"));
    expect(cli.peerDependencies?.[RUNTIME]).toBeDefined();
    expect(cli.peerDependenciesMeta?.[RUNTIME]?.optional).toBe(true);
    // devDependency so this suite (which vi.mocks the specifier) still resolves.
    expect(cli.devDependencies?.[RUNTIME]).toBeDefined();
  });
});

describe("the launcher fails clearly on an unsupported Node", () => {
  test("it checks the version before importing anything that could fail", () => {
    const bin = readFileSync(join(ROOT, "packages", "cli", "bin", "complyloop.mjs"), "utf-8");
    expect(bin).toContain("MIN_NODE_MAJOR");
    expect(bin).toMatch(/requires Node .* or newer/);
    // The guard must precede the dispatch, or it never runs on the Node it exists for.
    expect(bin.indexOf("MIN_NODE_MAJOR")).toBeLessThan(bin.indexOf("spawnSync(process.execPath"));
  });
});
