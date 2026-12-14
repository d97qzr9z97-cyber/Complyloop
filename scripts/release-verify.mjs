#!/usr/bin/env node
// Release verification: pack all publishable packages, install them into a
// fresh project, and prove the installed CLI runs. This is the check that
// catches the distribution failure a unit test cannot see: the CLI tarball
// depends on sibling packages, so installing it alone 404s until they are
// published. Run: `pnpm release:verify`.

import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGES = [
  { name: "@complyloop/shared", dir: "shared" },
  { name: "@complyloop/detectors", dir: "detectors" },
  { name: "@complyloop/framework-sdaia", dir: "frameworks/sdaia" },
  { name: "@complyloop/framework-sdaia-genai", dir: "frameworks/sdaia-genai" },
  { name: "@complyloop/framework-pdpl-ksa", dir: "frameworks/pdpl-ksa" },
  { name: "@complyloop/framework-pdpl-ir", dir: "frameworks/pdpl-ir" },
  { name: "@complyloop/framework-ndmo", dir: "frameworks/ndmo" },
  { name: "@complyloop/framework-cbuae-ai", dir: "frameworks/cbuae-ai" },
  { name: "@complyloop/framework-eu-ai-act", dir: "frameworks/eu-ai-act" },
  { name: "@complyloop/generator", dir: "generator" },
  { name: "@complyloop/inference", dir: "inference" },
  { name: "@complyloop/scoring", dir: "scoring" },
  { name: "@complyloop/intake", dir: "intake" },
  { name: "@complyloop/docanalysis", dir: "docanalysis" },
  { name: "@complyloop/report", dir: "report" },
  { name: "@complyloop/cli", dir: "cli" },
];

function run(command, args, cwd) {
  try {
    return execFileSync(command, args, { cwd, encoding: "utf-8", stdio: "pipe" });
  } catch (err) {
    const stdout = err.stdout ? `\nstdout:\n${err.stdout}` : "";
    const stderr = err.stderr ? `\nstderr:\n${err.stderr}` : "";
    throw new Error(`command failed: ${command} ${args.join(" ")}${stdout}${stderr}`);
  }
}

function tarballName(name, version) {
  return `${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`;
}

async function main() {
  const cliPkg = JSON.parse(await readFile(join(ROOT, "packages", "cli", "package.json"), "utf-8"));
  const version = cliPkg.version;
  const tempRoot = await mkdtemp(join(tmpdir(), "complyloop-release-verify-"));
  const tarballsDir = join(tempRoot, "tarballs");
  const projectDir = join(tempRoot, "project");

  try {
    await mkdir(tarballsDir, { recursive: true });
    await mkdir(projectDir, { recursive: true });

    console.log(`1. Packing all ${PACKAGES.length} publishable packages...`);
    for (const pkg of PACKAGES) {
      console.log(`   packing ${pkg.name}...`);
      run("pnpm", ["pack", "--pack-destination", tarballsDir], join(ROOT, "packages", pkg.dir));
    }

    const present = new Set((await readdir(tarballsDir)).filter((f) => f.endsWith(".tgz")));
    const dependencies = {};
    for (const pkg of PACKAGES) {
      const file = tarballName(pkg.name, version);
      if (!present.has(file)) throw new Error(`missing tarball ${file}`);
      dependencies[pkg.name] = `file:../tarballs/${file}`;
    }

    console.log("2. Installing all tarballs into a fresh project...");
    await writeFile(
      join(projectDir, "package.json"),
      `${JSON.stringify({ name: "complyloop-release-verify", version: "1.0.0", private: true, dependencies }, null, 2)}\n`,
    );
    // npm, not pnpm: with pnpm a `file:` root dependency does not satisfy the
    // CLI's nested `@complyloop/*` requirement, so it falls back to the registry
    // and 404s before publishing. npm resolves the whole local set in one graph.
    run("npm", ["install", "--no-audit", "--no-fund"], projectDir);
    const bin = join(
      projectDir,
      "node_modules",
      ".bin",
      process.platform === "win32" ? "complyloop.cmd" : "complyloop",
    );

    console.log("3. Running the installed `complyloop --version`...");
    const installedVersion = run(bin, ["--version"], projectDir).trim();
    if (installedVersion !== version)
      throw new Error(`installed version ${installedVersion} != package version ${version}`);
    console.log(`   ${installedVersion}`);

    console.log("   checking per-command help in the packed build...");
    for (const cmd of ["scan", "score", "plan", "certify", "evidence", "report", "docs", "scope", "assist", "model"]) {
      const help = run(bin, [cmd, "--help"], projectDir);
      if (!help.includes(`complyloop ${cmd}`))
        throw new Error(`packed help for \`${cmd}\` did not render`);
    }
    console.log("   all per-command help pages render");

    console.log("4. Running the installed `complyloop scan .` on the fixture...");
    const fixture = join(projectDir, "e2e-fixtures", "acme-fintech");
    await cp(join(ROOT, "e2e", "fixtures"), join(projectDir, "e2e-fixtures"), {
      recursive: true,
    });
    const scan = run(bin, ["scan", "."], fixture);
    if (!scan.includes("findings file:")) throw new Error("scan did not write a findings file");
    console.log("   scan wrote its findings file");

    console.log("5. Running the installed `complyloop score`, `plan`, `certify`, `evidence`, and `report`...");
    const score = run(bin, ["score"], fixture);
    if (!score.includes("readiness")) throw new Error("score did not produce a readiness result");
    const plan = run(bin, ["plan"], fixture);
    if (!plan.includes("action plan:")) throw new Error("plan did not produce an action plan");
    const certify = JSON.parse(run(bin, ["certify", "--json"], fixture));
    if (!Array.isArray(certify.steps) || certify.steps.length < 8)
      throw new Error("certify did not produce the external roadmap");
    // A shipped pack must be scoreable by id, and the generator must draft from
    // the shipped rubrics — both are distribution-visible surfaces.
    const cbuae = run(bin, ["score", "--pack", "cbuae-ai", "--plain"], fixture);
    if (!cbuae.includes("cbuae-ai@")) throw new Error("--pack cbuae-ai did not score by id");
    const evidence = run(bin, ["evidence", "--pack", "pdpl-ir", "--plain"], fixture);
    if (!evidence.includes("DRAFT")) throw new Error("evidence did not mark its drafts");
    const report = run(bin, ["report"], fixture);
    if (!report.includes("html:")) throw new Error("report did not write an HTML report");
    console.log("   score, plan, certify, evidence, and report all ran");

    console.log("6. Loading the packaged knowledge base (review notes) from dist...");
    const knowledgeScript = `
      import { join } from "node:path";
      import { pathToFileURL } from "node:url";
      import { readFile } from "node:fs/promises";
      import { FrameworkPack } from "@complyloop/shared";
      import { PACK_PATH } from "@complyloop/framework-sdaia";
      const { createKnowledgeBase } = await import(
        pathToFileURL(join(process.cwd(), "node_modules", "@complyloop", "cli", "dist", "knowledge.js")).href
      );
      const pack = FrameworkPack.parse(JSON.parse(await readFile(PACK_PATH, "utf-8")));
      const knowledge = await createKnowledgeBase(pack);
      const result = knowledge.search("provisional compliance review");
      if (!result.includes("provisional-compliance-review.md")) {
        console.error("packaged knowledge base did not load the review notes");
        process.exit(1);
      }
      console.log("KNOWLEDGE_OK");
    `;
    const knowledge = run(process.execPath, ["--input-type=module", "-e", knowledgeScript], projectDir);
    if (!knowledge.includes("KNOWLEDGE_OK")) throw new Error("packaged knowledge check failed");
    console.log("   packaged knowledge base loaded the review notes");

    console.log(`\n=== Release verification PASSED: all ${PACKAGES.length} packages pack, install, and run ===`);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`release verification FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
