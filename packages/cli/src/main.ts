import { parseArgs } from "node:util";
import { basename, resolve } from "node:path";
import type { RiskTier, Severity } from "@complyloop/shared";
import { runScan } from "./scan.js";
import { runScore } from "./score.js";

/** argv entry point. Logic lives in scan.ts/score.ts (testable); this file
 * only parses and prints. Run via `pnpm --filter @complyloop/cli complyloop`. */

const USAGE = `complyloop — AI governance evidence engine (client side)

  complyloop scan <path> [--out findings.json] [--no-context] [--label name] [--commit sha]
  complyloop score <findings.json> [--pack path] [--intake answers.json]
                  [--intake-def path] [--risk-tier high|limited|minimal] [--client name]
`;

async function cmdScan(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: "string", default: "complyloop-findings.json" },
      // node:util parseArgs has no `--no-x` negation, so declare it explicitly.
      "no-context": { type: "boolean", default: false },
      label: { type: "string" },
      commit: { type: "string" },
    },
  });
  const scanPath = positionals[0];
  if (!scanPath) throw new Error("scan requires a path");

  const { file, detectionCount } = await runScan({
    scanPath: resolve(scanPath),
    startedAt: new Date().toISOString(),
    repoLabel: values.label ?? basename(resolve(scanPath)),
    ...(values.commit !== undefined && { commit: values.commit }),
    includeContext: !values["no-context"],
    outFile: values.out,
  });

  const bySeverity = file.findings.reduce<Record<Severity, number>>(
    (acc, f) => ({ ...acc, [f.severity]: (acc[f.severity] ?? 0) + 1 }),
    {} as Record<Severity, number>,
  );
  console.log(`scanned ${file.scan.file_count} files — ${detectionCount} AI detections, ${file.systems.length} system(s)`);
  console.log(
    `findings: ${file.findings.length} (${(["high", "medium", "low", "info"] as const)
      .map((s) => `${s}:${bySeverity[s] ?? 0}`)
      .join(" ")})`,
  );
  console.log(`findings file: ${values.out}${file.scan.context_included ? "" : " (context stripped)"}`);
}

async function cmdScore(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      pack: { type: "string" },
      intake: { type: "string" },
      "intake-def": { type: "string" },
      "risk-tier": { type: "string" },
      client: { type: "string" },
    },
  });
  const findingsPath = positionals[0];
  if (!findingsPath) throw new Error("score requires a findings file");
  const riskTier = values["risk-tier"];
  if (riskTier !== undefined && !["high", "limited", "minimal"].includes(riskTier))
    throw new Error(`invalid --risk-tier "${riskTier}"`);

  const { teaser } = await runScore({
    findingsPath,
    ...(values.pack !== undefined && { packPath: values.pack }),
    ...(values.intake !== undefined && { intakePath: values.intake }),
    ...(values["intake-def"] !== undefined && { intakeDefPath: values["intake-def"] }),
    ...(riskTier !== undefined && { riskTier: riskTier as RiskTier }),
    ...(values.client !== undefined && { client: values.client }),
    assessedAt: new Date().toISOString(),
  });
  console.log(teaser);
}

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === "scan") await cmdScan(rest);
  else if (command === "score") await cmdScore(rest);
  else console.log(USAGE);
} catch (err) {
  console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
