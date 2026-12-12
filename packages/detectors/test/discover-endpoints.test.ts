import { describe, expect, test } from "vitest";
import { discoverEndpoints } from "../src/discover-endpoints.js";
import type { ScannedFile } from "../src/types.js";

const f = (path: string, content: string): ScannedFile => ({ path, content });

describe("discoverEndpoints", () => {
  test("finds Express routes and near-handler auth/rate-limit signals", () => {
    const files = [
      f(
        "src/server.ts",
        [
          "import { rateLimit } from 'express-rate-limit';",
          "app.use(rateLimit({ windowMs: 60_000 }));",
          "app.post('/api/chat', requireAuth, async (req, res) => {",
          "  const reply = await openai.chat.completions.create({ model: 'gpt-4o' });",
          "  res.json(reply);",
          "});",
          "router.get('/health', (_req, res) => res.send('ok'));",
        ].join("\n"),
      ),
    ];
    const endpoints = discoverEndpoints(files, { aiFiles: ["src/server.ts"] });
    expect(endpoints.map((e) => `${e.method} ${e.route}`)).toEqual([
      "POST /api/chat",
      "GET /health",
    ]);
    const chat = endpoints.find((e) => e.route === "/api/chat")!;
    expect(chat.framework).toBe("express");
    expect(chat.line).toBe(3);
    expect(chat.ai_related).toBe(true);
    expect(chat.personal_data_related).toBe(false);
    expect(chat.auth_signal).toBe(true);
    expect(chat.rate_limit_signal).toBe(true);
  });

  test("finds Next.js App Router methods and derives the public route", () => {
    const files = [
      f(
        "src/app/api/users/[id]/route.ts",
        [
          "export async function GET(req: Request, { params }: { params: { id: string } }) {",
          "  return Response.json(await db.user.findUnique({ where: { id: params.id } }));",
          "}",
          "export const POST = async (req: Request) => {",
          "  const body = await req.json();",
          "  return Response.json(body);",
          "};",
        ].join("\n"),
      ),
    ];
    const endpoints = discoverEndpoints(files, { personalDataPaths: ["src/app/api/users/[id]/route.ts"] });
    expect(endpoints.map((e) => `${e.method} ${e.route}`)).toEqual([
      "GET /api/users/[id]",
      "POST /api/users/[id]",
    ]);
    expect(endpoints.every((e) => e.framework === "nextjs-app")).toBe(true);
    expect(endpoints.every((e) => e.personal_data_related)).toBe(true);
  });

  test("finds Next.js Pages API handlers as ANY methods", () => {
    const files = [
      f(
        "pages/api/orders.ts",
        "export default async function handler(req, res) {\n  res.json([]);\n}\n",
      ),
    ];
    const endpoints = discoverEndpoints(files);
    expect(endpoints).toHaveLength(1);
    expect(endpoints[0]).toMatchObject({
      method: "ANY",
      route: "/api/orders",
      framework: "nextjs-pages",
    });
  });

  test("finds FastAPI and Flask decorators, including Flask method lists", () => {
    const fastapi = f(
      "app/main.py",
      [
        "from fastapi import FastAPI",
        "app = FastAPI()",
        "@app.post('/v1/chat')",
        "async def chat():",
        "    return {}",
      ].join("\n"),
    );
    const flask = f(
      "app/views.py",
      [
        "from flask import Flask",
        "app = Flask(__name__)",
        "@app.route('/hook', methods=['POST', 'PUT'])",
        "def hook():",
        "    return 'ok'",
      ].join("\n"),
    );
    const endpoints = discoverEndpoints([fastapi, flask]);
    expect(endpoints.map((e) => `${e.framework} ${e.method} ${e.route}`)).toEqual([
      "fastapi POST /v1/chat",
      "flask POST /hook",
      "flask PUT /hook",
    ]);
  });

  test("finds Django urlpatterns by file name only", () => {
    const files = [
      f(
        "app/urls.py",
        [
          "from django.urls import path",
          "urlpatterns = [",
          "  path('api/orders/', views.orders),",
          "  path('api/users/<int:pk>/', views.user),",
          "]",
        ].join("\n"),
      ),
    ];
    const endpoints = discoverEndpoints(files);
    expect(endpoints.map((e) => `${e.method} ${e.route}`)).toEqual([
      "ANY api/orders/",
      "ANY api/users/<int:pk>/",
    ]);
    expect(endpoints.every((e) => e.framework === "django")).toBe(true);
  });

  test("finds Spring annotations and Go routes", () => {
    const files = [
      f(
        "src/OrderController.java",
        [
          "@RestController",
          "class OrderController {",
          "  @GetMapping(\"/orders\")",
          "  List<Order> list() { return List.of(); }",
          "  @PostMapping(value = \"/orders\")",
          "  Order create() { return null; }",
          "}",
        ].join("\n"),
      ),
      f(
        "cmd/api/main.go",
        [
          "r := mux.NewRouter()",
          "r.GET(\"/api/orders\", listOrders)",
          "r.HandleFunc(\"/health\", health)",
        ].join("\n"),
      ),
    ];
    const endpoints = discoverEndpoints(files);
    expect(endpoints.map((e) => `${e.framework} ${e.method} ${e.route}`)).toEqual([
      "go GET /api/orders",
      "go ANY /health",
      "spring GET /orders",
      "spring POST /orders",
    ]);
  });

  test("finds Rails and Laravel route declarations", () => {
    const files = [
      f("config/routes.rb", "Rails.application.routes.draw do\n  get '/health', to: 'health#show'\n  post '/orders', to: 'orders#create'\nend\n"),
      f("routes/web.php", "<?php\nRoute::get('/dashboard', [Dashboard::class, 'index']);\nRoute::post('/api/orders', [OrderController::class, 'store']);\n"),
    ];
    const endpoints = discoverEndpoints(files);
    expect(endpoints.map((e) => `${e.framework} ${e.method} ${e.route}`)).toEqual([
      "rails GET /health",
      "rails POST /orders",
      "laravel GET /dashboard",
      "laravel POST /api/orders",
    ]);
  });

  test("finds ASP.NET minimal APIs and controller attributes", () => {
    const files = [
      f(
        "src/Program.cs",
        [
          "var app = builder.Build();",
          "app.MapGet(\"/api/orders\", () => Results.Ok());",
          "app.MapPost(\"/api/chat\", (ChatRequest req) => Results.Ok(req));",
        ].join("\n"),
      ),
      f(
        "src/Controllers/UsersController.cs",
        [
          "[ApiController]",
          "[Route(\"api/[controller]\")]",
          "public class UsersController : ControllerBase {",
          "  [HttpGet(\"/api/users/{id}\")]",
          "  public IActionResult Get(string id) => Ok();",
          "  [HttpPost]",
          "  public IActionResult Create() => Ok();",
          "}",
        ].join("\n"),
      ),
    ];
    const endpoints = discoverEndpoints(files, { personalDataPaths: ["src/Program.cs"] });
    expect(endpoints.map((e) => `${e.framework} ${e.method} ${e.route}`)).toEqual([
      "aspnet GET /api/users/{id}",
      "aspnet POST /",
      "aspnet GET /api/orders",
      "aspnet POST /api/chat",
    ]);
    expect(endpoints[3]?.personal_data_related).toBe(true);
    expect(endpoints[0]?.personal_data_related).toBe(false);
  });

  test("finds Rust Axum and Actix routes", () => {
    const files = [
      f(
        "src/main.rs",
        [
          "let app = Router::new()",
          "    .route(\"/api/orders\", get(list_orders))",
          "    .route(\"/api/chat\", post(chat));",
        ].join("\n"),
      ),
      f(
        "src/actix.rs",
        [
          "#[get(\"/health\")]",
          "async fn health() -> impl Responder { \"ok\" }",
          "#[post(\"/api/orders\")]",
          "async fn create() -> impl Responder { \"ok\" }",
        ].join("\n"),
      ),
    ];
    const endpoints = discoverEndpoints(files);
    expect(endpoints.map((e) => `${e.framework} ${e.method} ${e.route}`)).toEqual([
      "rust GET /health",
      "rust POST /api/orders",
      "rust GET /api/orders",
      "rust POST /api/chat",
    ]);
  });

  test("finds Swift Vapor routes", () => {
    const files = [
      f(
        "Sources/App/routes.swift",
        [
          "app.get(\"api\", \"orders\", use: listOrders)",
          "app.post(\"api\", \"chat\", use: chat)",
          "app.on(.GET, \"health\", use: health)",
        ].join("\n"),
      ),
    ];
    const endpoints = discoverEndpoints(files);
    expect(endpoints.map((e) => `${e.framework} ${e.method} ${e.route}`)).toEqual([
      "swift GET /api/orders",
      "swift POST /api/chat",
      "swift GET /health",
    ]);
  });

  test("deduplicates the same route reported by a broad and a narrow pattern", () => {
    const files = [f("src/index.ts", "app.get('/x', handler);\napp.get('/x', handler);\n")];
    expect(discoverEndpoints(files)).toHaveLength(2); // different lines, same route
  });

  test("does not label an endpoint AI- or personal-data-related from its name alone", () => {
    const files = [
      f("src/chat.ts", "app.post('/api/chat', handler);\napp.get('/api/users/:id', handler);\n"),
    ];
    const endpoints = discoverEndpoints(files);
    expect(endpoints).toHaveLength(2);
    expect(endpoints.every((e) => !e.ai_related && !e.personal_data_related)).toBe(true);
    expect(endpoints.every((e) => !e.auth_signal && !e.rate_limit_signal)).toBe(true);
  });
});
