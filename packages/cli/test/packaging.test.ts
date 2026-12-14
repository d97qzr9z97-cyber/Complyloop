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

  test("there are sixteen of them, all @complyloop-scoped", () => {
    expect(pkgs).toHaveLength(16);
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
    expect(filesOf("@complyloop/framework-sdaia-genai")).toContain("controls");
    expect(filesOf("@complyloop/framework-pdpl-ksa")).toContain("controls");
    expect(filesOf("@complyloop/framework-pdpl-ir")).toContain("controls");
    expect(filesOf("@complyloop/framework-ndmo")).toContain("controls");
    expect(filesOf("@complyloop/framework-cbuae-ai")).toContain("controls");
    expect(filesOf("@complyloop/framework-eu-ai-act")).toContain("controls");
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

  test("the error message is precise and actionable", () => {
    const bin = readFileSync(join(ROOT, "packages", "cli", "bin", "complyloop.mjs"), "utf-8");
    // Check for the exact error message format
    // The message uses a template literal, so we check for the components
    expect(bin).toContain("MIN_NODE_MAJOR");
    expect(bin).toContain("20");
    expect(bin).toContain("you are running");
    expect(bin).toContain("https://nodejs.org");
    expect(bin).toContain("Install a current Node from");
    expect(bin).toContain("run this again");
  });
});

/** Helper to get the workspace package for a given name */
function getWorkspacePackage(pkgName: string): { path: string; json: any } {
  // Map scoped package names to directory paths
  const pkgMap: Record<string, string> = {
    "@complyloop/shared": "shared",
    "@complyloop/detectors": "detectors",
    "@complyloop/scoring": "scoring",
    "@complyloop/intake": "intake",
    "@complyloop/docanalysis": "docanalysis",
    "@complyloop/report": "report",
    "@complyloop/framework-sdaia": "frameworks/sdaia",
    "@complyloop/framework-sdaia-genai": "frameworks/sdaia-genai",
    "@complyloop/framework-pdpl-ksa": "frameworks/pdpl-ksa",
    "@complyloop/framework-pdpl-ir": "frameworks/pdpl-ir",
    "@complyloop/framework-ndmo": "frameworks/ndmo",
    "@complyloop/framework-cbuae-ai": "frameworks/cbuae-ai",
    "@complyloop/framework-eu-ai-act": "frameworks/eu-ai-act",
    "@complyloop/generator": "generator",
    "@complyloop/inference": "inference",
    "@complyloop/cli": "cli",
  };
  const dir = pkgMap[pkgName];
  if (!dir) throw new Error(`Unknown package: ${pkgName}`);
  const path = join(ROOT, "packages", dir);
  const json = JSON.parse(readFileSync(join(path, "package.json"), "utf-8"));
  return { path, json };
}

describe("packaging: dependency verification", () => {
  test("all @complyloop/* dependencies are publishable workspace packages", () => {
    for (const pkg of publishedPackages()) {
      const deps = pkg.json.dependencies ?? {};
      for (const depName of Object.keys(deps)) {
        if (depName.startsWith("@complyloop/")) {
          expect(deps[depName]).toBe("workspace:*");
          const dep = getWorkspacePackage(depName);
          expect(dep.json.publishConfig?.access, `${depName} publishConfig.access`).toBe("public");
        }
      }
    }
  });

  test("all @complyloop/* packages have repository and bugs fields", () => {
    for (const pkg of publishedPackages()) {
      const { json } = pkg;
      expect(json.repository?.type, `${pkg.name} repository.type`).toBe("git");
      expect(json.repository?.url, `${pkg.name} repository.url`).toBe("https://github.com/d97qzr9z97-cyber/Complyloop.git");
      expect(json.bugs?.url, `${pkg.name} bugs.url`).toBe("https://github.com/d97qzr9z97-cyber/Complyloop/issues");
    }
  });
});

describe("packaging: the CLI ships the knowledge it loads", () => {
  test("review notes are declared, present, and identical to the source copies", () => {
    const cli = JSON.parse(
      readFileSync(join(ROOT, "packages", "cli", "package.json"), "utf-8"),
    );
    expect(cli.files).toContain("knowledge");
    for (const name of [
      "provisional-compliance-review.md",
      "cbuae-provisional-checklist.md",
    ]) {
      const source = readFileSync(join(ROOT, "knowledge", "review", name), "utf-8");
      const shipped = readFileSync(
        join(ROOT, "packages", "cli", "knowledge", "review", name),
        "utf-8",
      );
      expect(shipped, `${name} drifted from the source copy`).toBe(source);
    }
  });
});
