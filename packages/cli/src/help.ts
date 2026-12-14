/** Per-command help text.
 *
 *  Kept out of `main.ts` so the dispatch file stays small and the help copy can
 *  be reviewed as data. `printCommandHelp` returns false for an unknown command
 *  so the caller can fall through to the top-level usage/error path. */

const COMMAND_HELP: Record<string, string> = {
  scan: `complyloop scan [path] --out <file> --no-context --label <label> --commit <sha> --plain

Scan a codebase for AI usage and evidence.

Arguments:
  path        Directory to scan (required; use . for the current directory)

Options:
  --out           Write findings to the specified file (default: .complyloop/findings.json)
  --no-context    Strip context lines from findings (reduces file size)
  --label         Custom label for the scanned repository
  --commit        Git commit SHA to include in scan metadata
  --plain         Disable colored output
  -h, --help      Show this help message
`,

  score: `complyloop score [findings] --pack <path> --intake <file> --documents <file> --risk-tier <tier> --client <name> --plain

Generate a readiness scorecard from a scan.

Arguments:
  findings    Path to the findings JSON file (default: .complyloop/findings.json)

Options:
  --pack          Shipped pack id (sdaia, sdaia-genai, pdpl-ksa, pdpl-ir, ndmo,
                  cbuae-ai, eu-ai-act) or a path
                  or a path; repeat for multi-framework scoring
  --intake        Path to the intake JSON file (answers)
  --intake-def    Custom intake definition file
  --documents     Path to the documents JSON file (confirmed held docs)
  --risk-tier     Filter by risk tier: high, limited, or minimal
  --client        Client name for the report
  --plain         Disable colored output
  -h, --help      Show this help message
`,

  plan: `complyloop plan [findings] --pack <path> --out <file> --limit <n> --all --top <n> --plain

Turn the score and scan into a prioritized action plan (to-do list): code fixes,
endpoint reviews, documents to create/obtain, and process actions.

Arguments:
  findings    Path to the findings JSON file (default: .complyloop/findings.json)

Options:
  --pack          Shipped pack id or a path (default: SDAIA)
  --intake        Path to the intake JSON file (answers)
  --intake-def    Custom intake definition file
  --documents     Path to the documents JSON file (confirmed held docs)
  --risk-tier     Filter by risk tier: high, limited, or minimal
  --client        Client name for the plan
  --out           Markdown output path (default: .complyloop/action-plan.md)
  --limit         Show at most N document/endpoint actions (default: 25)
  --all           Show every action (no limit)
  --top           Number of "do these first" items (default: 10)
  --plain         Disable colored output
  -h, --help      Show this help message
`,

  certify: `complyloop certify [findings] --json --client <name> --plain

Show the full path to operate and certify an AI product in Saudi Arabia: each
authority, who it binds, the evidence it expects, what ComplyLoop produces, what
only an external body can issue, and a realistic timeline.

Arguments:
  findings    Optional findings JSON to size the system (default: .complyloop/findings.json)

Options:
  --json      Emit the roadmap as JSON
  --client    Client name for the heading
  --plain     Disable colored output
  -h, --help  Show this help message
`,

  evidence: `complyloop evidence [findings] --pack <path> --client <name> --out <dir> --control <id> --plain

Draft the documents a framework needs, from its artifact rubrics.

Write one DRAFT per artifact the selected pack requires. Each draft names the
controls it closes, quotes their citations, lists the sections to complete and
carries a blank approval block — a named person must approve it before it
counts as evidence. No model is used and nothing leaves the machine.

Options:
  --pack          Shipped pack id or a path (default: SDAIA)
  --client        Client name written into each draft
  --out           Output directory (default: .complyloop/evidence)
  --control       Limit drafting to one control id (repeatable)
  --revise        Let a model rewrite the drafts toward their rubrics (opt-in)
  --allow-model   Acknowledge that --revise sends the drafts to a model
  --plain         No banner or color

Output: <out>/<artifact>.md per artifact, plus <out>/index.json.

A model is used only with --revise, and only when a transport is configured:
  COMPLYLOOP_MODEL_CMD        executable that reads stdin, writes stdout (your agent harness)
  COMPLYLOOP_MODEL_API_KEY    bearer token for an OpenAI-compatible endpoint
  COMPLYLOOP_MODEL_NAME       model id (required with the key)
  COMPLYLOOP_MODEL_BASE       endpoint base (default https://api.openai.com/v1)
Only drafts, citations and scan facts are sent — never source files. A rewrite is
kept only if its rubric coverage improves and the approval block survives.

Example: complyloop evidence --pack pdpl-ir --client "Acme"
Example: COMPLYLOOP_MODEL_CMD=codex complyloop evidence --revise --allow-model`,

  report: `complyloop report [findings] --pack <path> --out <file> --format <fmt> --locale <lang> --plain

Generate a full HTML/PDF report from a scan.

Arguments:
  findings    Path to the findings JSON file (default: .complyloop/findings.json)

Options:
  --pack          Shipped pack id or a path
  --pack=<id>     e.g. cbuae-ai, pdpl-ir, ndmo
  --intake        Path to the intake JSON file
  --intake-def    Custom intake definition file
  --documents     Path to the documents JSON file
  --risk-tier     Filter by risk tier: high, limited, or minimal
  --client        Client name for the report
  --out           Output file path
  --format        Output format: html, pdf, or both (default: html)
  --locale        Output locale: en or ar (default: en)
  --plain         Disable colored output
  -h, --help      Show this help message
`,

  docs: `complyloop docs <file...> --out <file> --client <name> --type <type> --local-model <alias> --plain

Read documents against their rubric to assess document adequacy.

Arguments:
  file    One or more document paths to analyze

Options:
  --out           Write documents JSON to the specified file
  --client        Client name for the report
  --type          Specify the artifact type (overrides auto-detection)
  --local-model   Use the local model for document analysis (opt-in, 2.50 GB)
  --plain         Disable colored output
  -h, --help      Show this help message
`,

  scope: `complyloop scope [findings] --plain

Determine which frameworks apply to the scanned codebase.

Arguments:
  findings    Path to the findings JSON file (default: .complyloop/findings.json)

Options:
  --plain    Disable colored output
  -h, --help    Show this help message
`,

  assist: `complyloop assist [path] --local-model <alias> --resume --watch --pack <path> --risk-tier <tier> --client <name> --plain --large

Start the conversational AI assistant for guided assessment.

Arguments:
  path    Directory to assess (default: current directory)

Options:
  --local-model   Use the specified local model alias (required for --watch)
  --resume        Continue a previous paused session
  --watch         Re-run the agent when files change
  --pack          Framework pack path
  --risk-tier     Filter by risk tier: high, limited, or minimal
  --client        Client name for the report
  --plain         Disable colored output
  --large         Extra spacing for narrow terminals
  -h, --help      Show this help message
`,

  model: `complyloop model <command> [alias]

Manage the optional local model for AI-assisted assessment.

Commands:
  status [alias]      Show what is installed and what it costs
  install [alias]     Download a model (default: 4B, 2.50 GB)
  remove [alias]      Delete a model to reclaim disk space
  path [alias]        Print the resolved weights path

Aliases:
  qwen3-4b-instruct-q4_k_m    Qwen3 4B Instruct 2507, our smallest reliable document judge (2.50 GB)

Options:
  -h, --help    Show this help message
`,
};

/** Print help for `command`; return false when the command has no help page. */
export function printCommandHelp(command: string): boolean {
  const text = COMMAND_HELP[command];
  if (text === undefined) return false;
  console.log(text);
  return true;
}
