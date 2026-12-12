import type { ScannedFile } from "./types.js";
import { windowAround } from "./lib.js";

/** Application endpoints are SCOPE evidence, like personal-data and document
 * discovery: they never reach `score()`. They answer "what does this product
 * expose, and which of those surfaces touch AI or personal data?" — the first
 * thing an SMB needs in a remediation plan.
 *
 * Precision rules:
 * - a route needs a recognizable framework shape (a decorator, a router call,
 *   or a Next.js API file), not a bare string that looks like a path;
 * - `ai_related` / `personal_data_related` are true only when the FILE already
 *   carries the corresponding evidence, so an endpoint is never labelled from
 *   its name alone;
 * - `auth_signal` / `rate_limit_signal` are a nearby-text hint, not a verdict.
 *   A missing hint means "review this", never "this endpoint is unprotected". */

export type EndpointFramework =
  | "express"
  | "nextjs-app"
  | "nextjs-pages"
  | "fastapi"
  | "flask"
  | "django"
  | "spring"
  | "aspnet"
  | "go"
  | "rust"
  | "rails"
  | "laravel"
  | "swift";

export interface DiscoveredEndpoint {
  method: string;
  route: string;
  framework: EndpointFramework;
  path: string;
  line: number;
  ai_related: boolean;
  personal_data_related: boolean;
  auth_signal: boolean;
  rate_limit_signal: boolean;
}

export interface DiscoverEndpointsOptions {
  /** files the AI scan already tied to model usage */
  aiFiles?: readonly string[];
  /** files with personal-data signals */
  personalDataPaths?: readonly string[];
}

const AUTH_SIGNAL =
  /\b(?:auth|authenticate|authorization|authorize|jwt|session|currentUser|current_user|requireAuth|requireUser|require_user|login|permission|isAdmin|middleware)\b/i;
const RATE_LIMIT_SIGNAL =
  /\b(?:rateLimit|rate-limit|rate_limit|throttle|slowDown|slow_down|limiter|bottleneck)\b/i;

const EXT = (path: string) => path.slice(path.lastIndexOf(".")).toLowerCase();
const BASENAME = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function lineAt(content: string, index: number): number {
  return content.slice(0, index).split("\n").length;
}

function nearbySignals(
  file: ScannedFile,
  line: number,
): { auth: boolean; rateLimit: boolean } {
  const text = windowAround(file, line, 20);
  return { auth: AUTH_SIGNAL.test(text), rateLimit: RATE_LIMIT_SIGNAL.test(text) };
}

/** Convert a Next.js file path to the public route. `[id]` segments stay as
 *  written: they are the product's real, user-visible route shape. */
function nextRoute(filePath: string, prefix: string): string | undefined {
  const normalized = filePath.split("\\").join("/");
  const app = normalized.match(/(?:^|\/)(?:src\/)?app\/api\/(.+)\/route\.(?:ts|tsx|js|mjs)$/);
  if (prefix === "app" && app) return `/api/${app[1]}`;
  const pages = normalized.match(/(?:^|\/)(?:src\/)?pages\/api\/(.+)\.(?:ts|tsx|js|mjs)$/);
  if (prefix === "pages" && pages) {
    const route = pages[1]!.replace(/\/index$/, "");
    return `/api/${route}`;
  }
  return undefined;
}

function methodLine(file: ScannedFile, method: string): number {
  const re = new RegExp(
    `\\bexport\\s+(?:async\\s+)?(?:function\\s+|const\\s+)${method}\\b`,
  );
  const m = re.exec(file.content);
  return m === null ? 1 : lineAt(file.content, m.index);
}

export function discoverEndpoints(
  files: readonly ScannedFile[],
  options: DiscoverEndpointsOptions = {},
): DiscoveredEndpoint[] {
  const aiFiles = new Set(options.aiFiles ?? []);
  const personalData = new Set(options.personalDataPaths ?? []);
  const seen = new Set<string>();
  const endpoints: DiscoveredEndpoint[] = [];

  const add = (
    file: ScannedFile,
    framework: EndpointFramework,
    method: string,
    route: unknown,
    line: number,
  ): void => {
    if (typeof route !== "string" || route.trim().length === 0) return;
    const cleanRoute = route.trim();
    const key = `${file.path}:${line}:${method}:${cleanRoute}`;
    if (seen.has(key)) return;
    seen.add(key);
    const signals = nearbySignals(file, line);
    endpoints.push({
      method: method.toUpperCase(),
      route: cleanRoute,
      framework,
      path: file.path,
      line,
      ai_related: aiFiles.has(file.path),
      personal_data_related: personalData.has(file.path),
      auth_signal: signals.auth,
      rate_limit_signal: signals.rateLimit,
    });
  };

  for (const file of files) {
    const ext = EXT(file.path);
    const content = file.content;

    if ([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(ext)) {
      // Express / Fastify / Koa-style router calls: app.get("/x", ...)
      const router =
        /\b(?:app|router|server|fastify|apiRouter|route)\s*\.\s*(get|post|put|patch|delete|all|options|head)\s*\(\s*["'`]([^"'`]+)["'`]/gi;
      for (const m of content.matchAll(router))
        add(file, "express", m[1]!, m[2], lineAt(content, m.index));

      // Next.js App Router / Pages API files.
      const appRoute = nextRoute(file.path, "app");
      if (appRoute !== undefined) {
        for (const m of content.matchAll(
          /\bexport\s+(?:async\s+)?(?:function\s+|const\s+)(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/g,
        )) {
          add(file, "nextjs-app", m[1]!, appRoute, lineAt(content, m.index));
        }
      }
      const pagesRoute = nextRoute(file.path, "pages");
      if (pagesRoute !== undefined) {
        const handler = /\bexport\s+default\b/.exec(content);
        add(file, "nextjs-pages", "ANY", pagesRoute, handler ? lineAt(content, handler.index) : 1);
      }
    }

    if (ext === ".py") {
      const decorator =
        /@\s*[\w.]+\s*\.\s*(get|post|put|patch|delete|route)\s*\(\s*["']([^"']+)["']/gi;
      for (const m of content.matchAll(decorator)) {
        const framework: EndpointFramework = /\b(?:fastapi|FastAPI|APIRouter)\b/i.test(content)
          ? "fastapi"
          : "flask";
        const verb = m[1]!.toLowerCase();
        if (verb !== "route") {
          add(file, framework, verb, m[2], lineAt(content, m.index));
          continue;
        }
        // Flask-style @app.route("/x", methods=["GET", "POST"])
        const lineStart = content.lastIndexOf("\n", m.index) + 1;
        const lineEnd = content.indexOf("\n", m.index);
        const call = content.slice(lineStart, lineEnd === -1 ? content.length : lineEnd);
        const methods = /methods\s*=\s*\[([^\]]+)\]/.exec(call);
        const verbs = methods
          ? [...methods[1]!.matchAll(/["']([A-Z]+)["']/g)].map((x) => x[1]!)
          : ["GET"];
        for (const verb of verbs) add(file, framework, verb, m[2], lineAt(content, m.index));
      }
    }

    if (BASENAME(file.path) === "urls.py") {
      const django = /\b(?:path|re_path|url)\s*\(\s*r?["']([^"']+)["']/g;
      for (const m of content.matchAll(django))
        add(file, "django", "ANY", m[1], lineAt(content, m.index));
    }

    if (ext === ".java" || ext === ".kt") {
      const spring = /@(Get|Post|Put|Patch|Delete)Mapping\s*(?:\(\s*(?:value\s*=\s*)?["']([^"']*)["'])?/g;
      for (const m of content.matchAll(spring))
        add(file, "spring", m[1]!, m[2] ?? "/", lineAt(content, m.index));
      const request =
        /@RequestMapping\s*\(\s*(?:value\s*=\s*)?["']([^"']*)["'][^)]*method\s*=\s*RequestMethod\.(GET|POST|PUT|PATCH|DELETE)/g;
      for (const m of content.matchAll(request))
        add(file, "spring", m[2]!, m[1], lineAt(content, m.index));
    }

    if (ext === ".cs") {
      // ASP.NET minimal APIs: app.MapGet("/x", ...)
      const minimal =
        /\b(?:app|endpoints|routeBuilder)\s*\.\s*Map(Get|Post|Put|Patch|Delete)\s*\(\s*"([^"]+)"/g;
      for (const m of content.matchAll(minimal))
        add(file, "aspnet", m[1]!, m[2], lineAt(content, m.index));
      // Controller attributes: [HttpGet("/x")], [HttpPost], etc.
      const attributes = /\[Http(Get|Post|Put|Patch|Delete)(?:\s*\(\s*"([^"]*)"\s*\))?\]/g;
      for (const m of content.matchAll(attributes))
        add(file, "aspnet", m[1]!, m[2] ?? "/", lineAt(content, m.index));
    }

    if (ext === ".rs") {
      // Axum: .route("/x", get(handler))
      const axum = /\.route\s*\(\s*"([^"]+)"\s*,\s*(get|post|put|patch|delete)\s*\(/g;
      for (const m of content.matchAll(axum))
        add(file, "rust", m[2]!, m[1], lineAt(content, m.index));
      // Actix/Rocket: #[get("/x")]
      const actix = /#\[(get|post|put|patch|delete)\s*\(\s*"([^"]+)"\s*\)\]/g;
      for (const m of content.matchAll(actix))
        add(file, "rust", m[1]!, m[2], lineAt(content, m.index));
    }

    if (ext === ".swift") {
      // Vapor: app.get("api", "users", ":id") or app.on(.GET, "path")
      const vapor =
        /\b(?:app|routes|route)\s*\.\s*(get|post|put|patch|delete)\s*\(([^)]*)\)/g;
      for (const m of content.matchAll(vapor)) {
        const parts = [...m[2]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
        if (parts.length > 0) add(file, "swift", m[1]!, `/${parts.join("/")}`, lineAt(content, m.index));
      }
      const vaporOn =
        /\b(?:app|routes|route)\s*\.\s*on\s*\(\s*\.?(GET|POST|PUT|PATCH|DELETE)\s*,\s*([^)]*)\)/g;
      for (const m of content.matchAll(vaporOn)) {
        const parts = [...m[2]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
        if (parts.length > 0) add(file, "swift", m[1]!, `/${parts.join("/")}`, lineAt(content, m.index));
      }
    }

    if (ext === ".go") {
      const goMethod =
        /\b(?:r|router|mux|e|app|group)\s*\.\s*(GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete)\s*\(\s*["']([^"']+)["']/g;
      for (const m of content.matchAll(goMethod))
        add(file, "go", m[1]!, m[2], lineAt(content, m.index));
      const goHandler = /\b(?:HandleFunc|Handle)\s*\(\s*["']([^"']+)["']/g;
      for (const m of content.matchAll(goHandler))
        add(file, "go", "ANY", m[1], lineAt(content, m.index));
    }

    if (BASENAME(file.path) === "routes.rb") {
      const rails = /^\s*(get|post|put|patch|delete)\s+["']([^"']+)["']/gim;
      for (const m of content.matchAll(rails))
        add(file, "rails", m[1]!, m[2], lineAt(content, m.index));
    }

    if (ext === ".php") {
      const laravel = /\bRoute\s*::\s*(get|post|put|patch|delete|any)\s*\(\s*["']([^"']+)["']/g;
      for (const m of content.matchAll(laravel))
        add(file, "laravel", m[1] === "any" ? "ANY" : m[1]!, m[2], lineAt(content, m.index));
    }
  }

  return endpoints.sort(
    (a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.method.localeCompare(b.method),
  );
}
