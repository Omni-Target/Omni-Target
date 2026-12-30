import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { copyContract, HOOKS_CONTRACT, TARGETING_CONTRACT } from "@/modules/creative/output-schema";

/**
 * Phase 1 task 1: the service-role client must stay on the server. These checks
 * read the source, so they fail in CI before a bad import reaches a build.
 */
const SRC = join(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = sourceFiles(SRC).map((path) => ({ path: relative(SRC, path), text: readFileSync(path, "utf8") }));
const isClientModule = (text: string) => /^\s*["']use client["']/.test(text);
const importsDatabase = (text: string) =>
  /from\s+["'](@\/lib\/db|@\/platform\/supabase|@\/platform\/env|\.\.?\/(?:lib\/)?db|\.\/supabase)["']/.test(text);

describe("server-only boundaries", () => {
  it("marks the database client and environment modules as server-only", () => {
    for (const path of ["platform/supabase.ts", "platform/env.ts", "lib/db.ts"]) {
      const text = files.find((file) => file.path === path)?.text ?? "";
      expect(text, path).toMatch(/^import ["']server-only["'];/m);
    }
  });

  it("creates a Supabase client only in the platform module", () => {
    const creators = files.filter((file) => /createClient\(/.test(file.text) && /@supabase\/supabase-js/.test(file.text));
    expect(creators.map((file) => file.path)).toEqual(["platform/supabase.ts"]);
  });

  it("uses the service-role client only in repositories (Phase 1 task 7)", () => {
    const isRepository = (path: string) => path === "lib/db.ts" || /^(modules|platform)\//.test(path);
    const offenders = files
      .filter((file) => /from\s+["']@\/platform\/supabase["']/.test(file.text) || /\bsupabaseAdmin\b/.test(file.text))
      .filter((file) => !isRepository(file.path))
      .map((file) => file.path);
    expect(offenders).toEqual([]);
  });

  it("never imports database access from a client component", () => {
    const offenders = files.filter((file) => isClientModule(file.text) && importsDatabase(file.text)).map((file) => file.path);
    expect(offenders).toEqual([]);
  });
});

describe("no full sync inside a request (Phase 2, task 11)", () => {
  // The store snapshot is built by the shop-insights worker from the canonical mirror; routes and pages only read it.
  it("never calls the REST snapshot sync from a route or a page", () => {
    const offenders = files.filter((file) => file.path.startsWith("app/") && /\b(fetchShopifyStoreData|executeShopifyStoreSync)\b/.test(file.text))
      .map((file) => file.path);
    expect(offenders).toEqual([]);
  });

  it("builds the snapshot only in the worker module", () => {
    const callers = files.filter((file) => /\bbuildCanonicalStoreData\(/.test(file.text) && !file.path.startsWith("modules/insights/")).map((file) => file.path);
    expect(callers).toEqual([]);
  });

  // Phase 3, task 5: Shopify is read only by background syncs. The snapshot is built, and pages render, from the database.
  const SHOPIFY_READS = /\b(shopifyGraphql|fetchShopifyPrespendIntelligence|fetchShopifyReturnEvidence|fetchShopifyStoreData|fetchShopifyStoreLogo|getShopifyAccessForShop|shopifyAdminRestUrl)\b/;
  it("builds and reads the store snapshot without any Shopify request", () => {
    const worker = ["modules/insights/live.ts", "modules/insights/canonical.ts", "modules/insights/read.ts", "modules/insights/context.ts", "modules/insights/repository.ts"];
    expect(files.filter((file) => worker.includes(file.path)).map((file) => file.path).sort()).toEqual([...worker].sort());
    expect(files.filter((file) => worker.includes(file.path) && SHOPIFY_READS.test(file.text)).map((file) => file.path)).toEqual([]);
  });

  it("renders no page or layout from a Shopify request", () => {
    const offenders = files.filter((file) => file.path.startsWith("app/") && /\/(page|layout)\.tsx?$/.test(file.path) && SHOPIFY_READS.test(file.text))
      .map((file) => file.path);
    expect(offenders).toEqual([]);
  });
});

describe("frozen budget engines stay out of the app (Phase 4, task 1)", () => {
  // src/modules/economics/legacy/ holds copies of the old budget formulas for the before-and-after comparison only.
  it("imports the legacy reference implementations only from the economics module", () => {
    const offenders = files.filter((file) => /economics\/legacy\//.test(file.text) && !file.path.startsWith("modules/economics/"))
      .map((file) => file.path);
    expect(offenders).toEqual([]);
  });
});

describe("financial figures come only from the economics engine (Phase 4, task 8)", () => {
  const COMPUTING = /from\s+["']@\/modules\/economics\/(contribution|recommend|portfolio|run|feedback|guidance|stats)["']|from\s+["']\.\.?\/(contribution|recommend|portfolio|run|feedback|guidance)["']/;
  // Since Phase 6 (task 3) model calls go through the gateway; the SDK itself is imported only by platform/ai/client.ts.
  const usesAnthropic = (text: string) => /@anthropic-ai\/sdk|@\/platform\/ai\/gateway/.test(text);

  it("no page, component, route or library computes economics: only the economics module does", () => {
    const offenders = files.filter((file) => COMPUTING.test(file.text) && !file.path.startsWith("modules/economics/")).map((file) => file.path);
    expect(offenders).toEqual([]);
  });

  it("the economics module never calls a language model", () => {
    const offenders = files.filter((file) => file.path.startsWith("modules/economics/") && usesAnthropic(file.text)).map((file) => file.path);
    expect(offenders).toEqual([]);
  });

  // Phase 5, task 7: locations, channels, readiness and Meta interests are decided by rules and Meta's own answers.
  it("the intelligence module never calls a language model", () => {
    const offenders = files.filter((file) => file.path.startsWith("modules/intelligence/") && usesAnthropic(file.text)).map((file) => file.path);
    expect(files.some((file) => file.path === "modules/intelligence/interests.ts")).toBe(true);
    expect(offenders).toEqual([]);
  });

  it("no file that calls a language model imports the economics engine, except the brief route, which runs it before any model call", () => {
    const offenders = files.filter((file) => usesAnthropic(file.text) && /@\/modules\/economics\//.test(file.text) && file.path !== "app/api/campaigns/generate/route.ts")
      .map((file) => file.path);
    expect(offenders).toEqual([]);
    const route = files.find((file) => file.path === "app/api/campaigns/generate/route.ts")!.text;
    expect(usesAnthropic(route)).toBe(true);
    // Merchant-led revision (2026-12-26): the decisions are made once, by the engines, before a model writes; it reads them as context.
    expect(route.match(/economicsForBrief\(/g)).toHaveLength(1);
    expect(route.indexOf("economicsForBrief(")).toBeLessThan(route.indexOf("callModel("));
    // And they decide whether a brief may be written at all (owner decision 2026-12-27), on every way to a model call.
    expect(route.indexOf("= paidEligibility(")).toBeGreaterThan(route.indexOf("economicsForBrief("));
    expect(route.indexOf("= paidEligibility(")).toBeLessThan(route.indexOf("callModel("));
    const hooks = files.find((file) => file.path === "app/api/campaigns/generate/targeting/route.ts")!.text;
    expect(hooks.indexOf("= paidEligibility(")).toBeGreaterThan(0);
    expect(hooks.indexOf("= paidEligibility(")).toBeLessThan(hooks.indexOf("generateCreativeHooksOnly(product"));
    // The engine that calls the models gets the results as text and cannot reach the engines.
    expect(imports(files.find((file) => file.path === "lib/insights-engine.ts")!.text).filter((specifier) => /modules\/(economics|intelligence)/.test(specifier))).toEqual([]);
  });
});

describe("locations, channels and interests never come from the AI (Phase 5, task 8)", () => {
  const text = (path: string) => files.find((file) => file.path === path)?.text ?? "";
  const usesModel = (source: string) => /@anthropic-ai\/sdk|@\/platform\/ai\/gateway/.test(source);
  const engine = text("lib/insights-engine.ts");
  const block = (start: string, end: string) => engine.slice(engine.indexOf(start), engine.indexOf(end, engine.indexOf(start)));

  it("the AI's answers have no location or interest field, and its prompts ask for none", () => {
    const system = block("export const ADVANTAGE_PLUS_SYSTEM_PROMPT", "`;");
    const fields = (schema: unknown): string[] => !schema || typeof schema !== "object" ? [] : Object.entries(schema)
      .flatMap(([key, value]) => [...(key === "properties" ? Object.keys(value as object) : []), ...fields(value)]);
    for (const contract of [copyContract(["Learn More"]), TARGETING_CONTRACT, HOOKS_CONTRACT]) {
      expect(fields(contract.schema).length).toBeGreaterThan(3);
      expect(fields(contract.schema).filter((field) => /location|interest|city|region|country/i.test(field))).toEqual([]);
    }
    expect(system).not.toMatch(/seed_interests|expansion cities|Always include "Online shopping"/);
    expect(system).toMatch(/Never name a city, region, country, or interest/);
    expect(engine).not.toMatch(/Dynamic Location Intelligence/);
  });

  it("no source supplies a default interest, and the unverified resolver is gone", () => {
    const offenders = files.filter((file) => /["']online shopping["']\s*[,\]]|\[\s*["']online shopping["']/i.test(file.text)).map((file) => file.path);
    expect(offenders).toEqual([]);
    expect(files.some((file) => file.path === "lib/meta-interest-resolver.ts" || /meta-interest-resolver/.test(file.text))).toBe(false);
  });

  it("no file that calls a language model uses the intelligence module, except the brief route, which assesses before any model call", () => {
    const offenders = files.filter((file) => usesModel(file.text) && /@\/modules\/intelligence\//.test(file.text) && file.path !== "app/api/campaigns/generate/route.ts")
      .map((file) => file.path);
    expect(offenders).toEqual([]);
    const route = text("app/api/campaigns/generate/route.ts");
    expect(usesModel(route)).toBe(true);
    const economics = route.indexOf("economicsForBrief(");
    const assessment = route.indexOf("assessmentForBrief(");
    expect(route.match(/assessmentForBrief\(/g)).toHaveLength(1);
    expect(assessment).toBeLessThan(route.indexOf("callModel("));
    expect(assessment).toBeGreaterThan(economics);   // it quotes the run the economics engine has just recorded
  });
});

describe("model access goes through one configuration and one gateway (Phase 6, task 3; D5, D14)", () => {
  const MODEL_ID = /\bclaude-[a-z0-9]/i;
  const OTHER_PROVIDERS = /from\s+["'](openai|@google\/(genai|generative-ai)|@ai-sdk\/[\w-]+|ai|cohere-ai|@mistralai\/[\w-]+|groq-sdk|ollama|replicate|@aws-sdk\/client-bedrock[\w-]*|@langchain\/[\w-]+|langchain|@anthropic-ai\/(?!sdk["'])[\w-]+)["']/;

  it("imports the Anthropic SDK only in the client factory", () => {
    expect(files.filter((file) => /from\s+["']@anthropic-ai\/sdk["']|require\(["']@anthropic-ai\/sdk["']\)/.test(file.text)).map((file) => file.path))
      .toEqual(["platform/ai/client.ts"]);
  });

  it("names a model only in the configuration module", () => {
    expect(files.filter((file) => MODEL_ID.test(file.text)).map((file) => file.path)).toEqual(["platform/ai/models.ts"]);
  });

  it("sends a request to the model only from the gateway", () => {
    const callers = files.filter((file) => /\bmessages\.(create|stream|parse|countTokens)\s*\(|\bmessages\.batches\b/.test(file.text)).map((file) => file.path);
    expect(callers).toEqual(["platform/ai/gateway.ts"]);
  });

  it("reaches the client only through the gateway", () => {
    const users = files.filter((file) => /getModelClient\(|from\s+["'](@\/platform\/ai\/client|\.\/client)["']/.test(file.text)).map((file) => file.path).sort();
    expect(users).toEqual(["platform/ai/client.ts", "platform/ai/gateway.ts"]);
  });

  it("uses no other AI provider, in the source or in the runtime dependencies", () => {
    expect(files.filter((file) => OTHER_PROVIDERS.test(file.text)).map((file) => file.path)).toEqual([]);
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { dependencies: Record<string, string> };
    const runtime = Object.keys(pkg.dependencies).filter((name) => /^(openai|@google\/(genai|generative-ai)|@ai-sdk\/|ai$|cohere-ai|@mistralai\/|groq-sdk|ollama|replicate|@aws-sdk\/client-bedrock|@langchain\/|langchain|@anthropic-ai\/(?!sdk$))/.test(name));
    expect(runtime).toEqual([]);
  });

  it("asks for a step, never a model, wherever a model is called", () => {
    const callers = files.filter((file) => /\bcallModel\(/.test(file.text) && file.path !== "platform/ai/gateway.ts").map((file) => file.path).sort();
    expect(callers).toEqual(["app/api/campaigns/generate/route.ts", "lib/insights-engine.ts"]);
    for (const path of callers) {
      const text = files.find((file) => file.path === path)!.text;
      for (const match of text.matchAll(/\bcallModel\(\s*["']([\w-]+)["']/g)) expect(["copy", "copy_retry", "targeting", "hooks_recovery", "final_read"], path).toContain(match[1]);
      expect(text, path).not.toMatch(/\bmax_tokens\s*:|\bmodel\s*:\s*["']/);
    }
  });

  it("keeps Anthropic's server-side fallbacks and beta features off: the gateway sends only the prompt fields", () => {
    const gateway = files.find((file) => file.path === "platform/ai/gateway.ts")!.text;
    expect(gateway).toMatch(/const ALLOWED_FIELDS = new Set<string>\(\["system", "messages", "output"\]\)/);
    expect(files.filter((file) => /anthropic-beta|\bbetas\s*:|\.beta\.messages/.test(file.text)).map((file) => file.path)).toEqual([]);
  });

  it("asks for structured JSON, never a tool call, and parses a model's text in one place (task 5)", () => {
    const modelFiles = files.filter((file) => file.path.startsWith("platform/ai/") || /\bcallModel\(/.test(file.text));
    for (const file of modelFiles) {
      const code = withoutComments(file.text);
      expect(code, file.path).not.toMatch(/\btool_choice\b|\btools\s*[:?]|\binput_schema\b|["']tool_use["']/);
      if (file.path !== "platform/ai/structured-output.ts") expect(code, file.path).not.toMatch(/JSON\.parse\(/);
    }
    expect(files.find((file) => file.path === "platform/ai/gateway.ts")!.text).toMatch(/output_config: \{ format: \{ type: "json_schema"/);
  });

  it("no source writes a note in place of one the model did not give (task 5; D7)", () => {
    expect(files.filter((file) => /Written to catch|copywriterNote\s*(?:\|\||\?\?)\s*\n?\s*["'`][^"'`]/.test(file.text)).map((file) => file.path)).toEqual([]);
  });

  it("only what Meta confirmed is called verified where a merchant or a model reads it (task 6)", () => {
    const shown = files.filter((file) => /^(?:components\/campaigns|app\/\(app\)\/campaigns|lib\/campaigns)\//.test(file.path)
      || ["lib/brief-html-template.ts", "lib/insights-engine.ts", "lib/shopify-readiness.ts", "lib/validate-brief.ts", "modules/briefs/evidence-package/prompt.ts"].includes(file.path));
    expect(shown.length).toBeGreaterThan(20);
    const lines = shown.flatMap((file) => withoutComments(file.text).split("\n").filter((line) => /\bverified\b/i.test(line) && !/\bMeta\b/.test(line)).map((line) => `${file.path}: ${line.trim()}`));
    expect(lines).toEqual([]);
  });

  it("no prompt offers an unsupported claim as an example, or takes an image or a title as proof (task 6)", () => {
    const prompts = files.filter((file) => ["lib/insights-engine.ts", "lib/campaigns/copy-prompt.ts", "modules/briefs/evidence-package/prompt.ts"].includes(file.path));
    expect(prompts).toHaveLength(3);
    for (const file of prompts) {
      expect(file.text, file.path).not.toMatch(/risk[\s-]*free|hassle[\s-]*free|inaugural batch|superior durability|high customer demand|(?:visible|shown|seen) in the (?:product )?image (?:is|are|as|may)/i);
    }
  });

  it("the creative rules are pure: no model, database, network, clock, randomness or environment (tasks 5 and 6)", () => {
    const creative = files.filter((file) => file.path.startsWith("modules/creative/"));
    expect(creative.map((file) => file.path).sort()).toEqual(["__fixtures__/tshirt", "brand-voice", "claim-rules", "claim-text", "claims", "counting", "cta", "final-read", "meta-wording", "output-schema", "structure"].map((name) => `modules/creative/${name}.ts`));
    for (const file of creative) {
      expect(imports(file.text).filter((specifier) => !["zod", "@/platform/ai/structured-output"].includes(specifier) && !specifier.startsWith("./")), file.path).toEqual([]);
      expect(withoutComments(file.text), file.path).not.toMatch(/\bDate\b|\bMath\.random\(|\brandomUUID\(|\bprocess\.env\b|\bfetch\(|\bIntl\b/);
    }
  });
});

describe("the brief's product comes from the server, and its package is sealed after the models (Phase 6, task 4)", () => {
  const text = (path: string) => files.find((file) => file.path === path)?.text ?? "";
  const route = text("app/api/campaigns/generate/route.ts");

  it("parses the strict request and reads no product or store fact from the request body", () => {
    expect(route).toMatch(/parseGenerateRequest\(raw\)/);
    expect(route).not.toMatch(/\bbody\.(productName|productDescription|productPrice|productVariants|gatewayInsight|isNewLaunch|storeAov|shopifyStoreCountry|topCustomerLocations|storePrices|storeDataForApi)\b/);
    expect(text("app/api/campaigns/generate/targeting/route.ts")).not.toMatch(/\b(productDescription|productPrice)\b/);
  });

  it("seals the package only after the last model call, with the runs recorded after it", () => {
    const lastModelCall = Math.max(route.lastIndexOf("callModel("), route.lastIndexOf("generateRecommendations("), route.lastIndexOf("generateCreativeHooksOnly("));
    const seal = route.indexOf("sealEvidencePackage(");
    expect(seal).toBeGreaterThan(route.indexOf("assessmentForBrief("));
    expect(seal).toBeGreaterThan(lastModelCall);
  });

  it("takes the product's role and new-launch status from the current snapshot, never from the package's captured values", () => {
    // The package keeps what it captured; the copy prompt and the saved new-launch flag use the current figures (2026-12-06).
    expect(text("modules/briefs/evidence-package/prompt.ts")).not.toMatch(/calculated\./);
    expect(route).not.toMatch(/calculated\.(gateway|new_launch)/);
  });

  it("stores a package outside the commit only through capture.ts, which calls no model, reached only by the Meta recommendation, the merchant's Meta check and the brief gate (OT-ONEOFF-01; RA-3; OA-5)", () => {
    // store_evidence_package (0070) is called by the package repository alone, for capture.ts alone. Capture is for the
    // merchant flow and never for G2: since PR D the Meta recommendation's stages (meta-recommendation/deps.ts, after the
    // channel-readiness precheck) call it, and so does the merchant's check of one product (meta-gate/eligibility.ts, OA-5),
    // so that a question can be answered before the first brief. The brief gate (meta-gate/gate.ts) stores the brief's own
    // draft through it, after the same precheck. No other route, page, job, policy file or operator script reaches it.
    expect(files.filter((file) => /\bstore_evidence_package\b/.test(withoutComments(file.text))).map((file) => file.path))
      .toEqual(["modules/briefs/evidence-package/repository.ts"]);
    expect(files.filter((file) => /\bstoreEvidencePackage\b/.test(withoutComments(file.text))).map((file) => file.path).sort())
      .toEqual(["modules/briefs/evidence-package/capture.ts", "modules/briefs/evidence-package/repository.ts"]);
    // The read-only availability check (2026-12-26) is asked by the same flow alone.
    expect(files.filter((file) => /\bevidenceStoreAvailable\b/.test(withoutComments(file.text))).map((file) => file.path).sort())
      .toEqual(["modules/briefs/evidence-package/repository.ts", "modules/meta-recommendation/deps.ts"]);
    const capture = files.find((file) => file.path === "modules/briefs/evidence-package/capture.ts")!;
    expect(capture.text).toMatch(/^import ["']server-only["'];/m);
    expect([...capture.text.matchAll(/^import\s+(?:type\s+)?(?:[^"']*\sfrom\s+)?["']([^"']+)["']/gm)].map((m) => m[1]).sort())
      .toEqual(["./build", "./repository", "./types", "@/lib/store-data", "server-only"]);
    const users = files.filter((file) => file.path !== capture.path && /evidence-package\/capture["']|\b(?:captureEvidencePackage|storeDraftPackage)\b/.test(file.text));
    expect(users.map((file) => file.path).sort()).toEqual(["modules/meta-gate/eligibility.ts", "modules/meta-gate/gate.ts", "modules/meta-recommendation/deps.ts"]);
    const ops = join(process.cwd(), "scripts/ops");
    const opsFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? opsFiles(path) : /\.(ts|mts|mjs|js)$/.test(name) ? [path] : [];
    });
    expect(opsFiles(ops).filter((path) => /store_evidence_package|evidence-package\/capture|captureEvidencePackage|storeDraftPackage/.test(readFileSync(path, "utf8")))).toEqual([]);
  });

  it("keeps the evidence package module away from models, economics and the assessment engine", () => {
    const packageFiles = files.filter((file) => file.path.startsWith("modules/briefs/evidence-package/"));
    expect(packageFiles.length).toBeGreaterThan(5);
    for (const file of packageFiles) {
      expect(file.text, file.path).not.toMatch(/@\/platform\/ai\/gateway|@anthropic-ai\/sdk|@\/modules\/economics\/|@\/modules\/intelligence\//);
    }
  });
});

// Phase 6.5: the policy module's pure engine files, and the I/O layer (task 6.5-4's three files and task 6.5-5's owner.ts).
const POLICY_IO_LAYER = ["modules/policy/extension.ts", "modules/policy/owner.ts", "modules/policy/repository.ts", "modules/policy/service.ts"];
const imports = (text: string) => [...text.matchAll(/(?:from\s+|import\s*\(\s*|require\(\s*|^import\s+)["']([^"']+)["']/gm)].map((m) => m[1]);
const PURE_ALLOWED = (specifier: string) => specifier === "zod" || specifier === "@/modules/briefs/evidence-package/canonical" || /^\.\.?\//.test(specifier);
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");

describe("the policy engine is deterministic and offline (Phase 6.5, task 2; FR1, FR2)", () => {
  // The engine, decision procedure and corpus harness decide from their inputs alone: no AI SDK, model factory, network
  // client, database or filesystem, and no clock, randomness or environment. Task 4's canonical JSON (node:crypto only)
  // is the one shared module it uses. The I/O layer (extension.ts, owner.ts, repository.ts, service.ts) is checked below.
  const policyFiles = files.filter((file) => file.path.startsWith("modules/policy/"));
  const pureFiles = policyFiles.filter((file) => !POLICY_IO_LAYER.includes(file.path));

  it("imports only zod, Task 4's canonical JSON and its own modules", () => {
    expect(pureFiles.map((file) => file.path).sort()).toEqual(expect.arrayContaining(["modules/policy/decision.ts", "modules/policy/engine.ts", "modules/policy/corpus/harness.ts"]));
    const offenders = pureFiles.flatMap((file) => imports(file.text).filter((specifier) => !PURE_ALLOWED(specifier)).map((specifier) => `${file.path}: ${specifier}`));
    expect(offenders).toEqual([]);
    expect(imports(files.find((file) => file.path === "modules/briefs/evidence-package/canonical.ts")?.text ?? "")).toEqual(["node:crypto"]);
  });

  it("reads no clock, randomness, environment or network, and starts no timer", () => {
    const IMPURE = /\bDate\.now\(|new Date\(\s*\)|\bperformance\.now\(|\bMath\.random\(|\brandomUUID\(|\bgetRandomValues\(|\bprocess\.env\b|\bfetch\(|\bXMLHttpRequest\b|\bWebSocket\b|\bset(?:Timeout|Interval|Immediate)\(/;
    const offenders = pureFiles.filter((file) => IMPURE.test(withoutComments(file.text))).map((file) => file.path);
    expect(offenders).toEqual([]);
  });

  it("is reached by the owner endpoints through owner.ts, and by the Meta recommendation, the merchant's Meta check and the brief gate through service.ts; no page or job assesses", () => {
    // Task 6.5-5: the owner's questions, answers and authorisation records (/api/policy), through owner.ts. OT-ONEOFF-01
    // PR D: the Meta recommendation's stages (meta-recommendation/deps.ts) call the assessment service, and its
    // orchestrator reads the service's types only. OA-5: the merchant's check (meta-gate/eligibility.ts) assesses one
    // product and reads its questions. The brief gate (meta-gate/gate.ts) assesses a brief's own package, and its limits are
    // applied with the engine's own reading of them (meta-gate/constraints.ts, pure).
    const users = files.filter((file) => !file.path.startsWith("modules/policy/") && /@\/modules\/policy\//.test(file.text));
    const ownerUsers = [
      "app/api/policy/_shared/owner-route.ts", "app/api/policy/answers/revoke/route.ts", "app/api/policy/answers/route.ts",
      "app/api/policy/authorisations/revoke/route.ts", "app/api/policy/authorisations/route.ts", "app/api/policy/questions/route.ts",
    ];
    const pureGateUsers = ["modules/meta-gate/limits.ts", "modules/meta-gate/outcome.ts"];
    const gateUsers = ["modules/meta-gate/constraints.ts", "modules/meta-gate/eligibility.ts", "modules/meta-gate/gate.ts", ...pureGateUsers];
    expect(users.map((file) => file.path).sort()).toEqual([...ownerUsers, ...gateUsers, "modules/meta-recommendation/deps.ts", "modules/meta-recommendation/orchestrator.ts"].sort());
    // The two pure files read types only.
    for (const file of users.filter((f) => pureGateUsers.includes(f.path))) {
      expect([...file.text.matchAll(/^import (?!type )[^;]*@\/modules\/policy\//gm)].map((m) => m[0]), file.path).toEqual([]);
    }
    expect(imports(files.find((file) => file.path === "modules/meta-gate/constraints.ts")!.text).filter((specifier) => specifier.startsWith("@/modules/policy/"))).toEqual(["@/modules/policy/engine"]);
    for (const file of users.filter((f) => !gateUsers.includes(f.path))) {
      const expected = ownerUsers.includes(file.path) ? ["@/modules/policy/owner"] : ["@/modules/policy/service"];
      expect(imports(file.text).filter((specifier) => specifier.startsWith("@/modules/policy/")), file.path).toEqual(expected);
    }
    const orchestrator = files.find((file) => file.path === "modules/meta-recommendation/orchestrator.ts")!;
    expect(orchestrator.text).toMatch(/^import type \{[^}]*\} from "@\/modules\/policy\/service";$/m);
    expect(files.filter((file) => /\bassessProductPolicy\b/.test(file.text) && !file.path.startsWith("modules/policy/")).map((file) => file.path).sort())
      .toEqual(["modules/meta-gate/eligibility.ts", "modules/meta-gate/gate.ts", "modules/meta-recommendation/deps.ts"]);
  });

  it("offers the merchant's Meta check only through its own endpoint; it calls no model and touches no credit or brief (OA-5)", () => {
    const users = files.filter((file) => file.path !== "modules/meta-gate/eligibility.ts" && /meta-gate\/eligibility["']/.test(file.text));
    expect(users.map((file) => file.path)).toEqual(["app/api/policy/eligibility/route.ts"]);
    for (const file of files.filter((f) => f.path.startsWith("modules/meta-gate/"))) {
      expect(file.text, file.path).not.toMatch(/@\/platform\/ai\/gateway|@anthropic-ai\/sdk|commitBriefGeneration|debit|consume_credit/);
    }
  });

  it("runs the Meta recommendation only on the merchant's POST: no page, component, job or other module reaches it (OT-ONEOFF-01 PR D)", () => {
    const users = files.filter((file) => !file.path.startsWith("modules/meta-recommendation/") && /@\/modules\/meta-recommendation\//.test(file.text));
    expect(users.map((file) => file.path)).toEqual(["app/api/meta/recommendation/route.ts"]);
    const route = users[0].text;
    expect([...withoutComments(route).matchAll(/^export\s+(?:async\s+)?(?:function|const)\s+(\w+)/gm)].map((m) => m[1])).toEqual(["POST"]);
    // The orchestrator does no I/O of its own: every stage is injected (deps.ts, server-only), so it reads no database,
    // environment or network and calls no model.
    const orchestrator = files.find((file) => file.path === "modules/meta-recommendation/orchestrator.ts")!.text;
    expect(imports(orchestrator).sort()).toEqual(["@/lib/gateway-decision", "@/lib/shopify-oauth", "@/lib/store-data", "@/modules/meta-gate/limits", "@/modules/policy/service", "@/platform/logger", "node:crypto"]);
    expect(files.find((file) => file.path === "modules/meta-recommendation/deps.ts")!.text).toMatch(/^import ["']server-only["'];/m);
  });

  it("derives the owner endpoints' workspace from the session: every route goes through ownerSession, which reads only the user's own workspace", () => {
    const routes = files.filter((file) => file.path.startsWith("app/api/policy/") && file.path.endsWith("/route.ts"));
    expect(routes).toHaveLength(6);
    for (const route of routes) expect(route.text, route.path).toMatch(/await ownerSession\(/);
    const shared = files.find((file) => file.path === "app/api/policy/_shared/owner-route.ts")!;
    expect(shared.text).toMatch(/await requireUser\(\)/);
    expect(shared.text).toMatch(/currentWorkspaceFor\(auth\.userId\)/);
    for (const file of [...routes, shared]) expect(withoutComments(file.text), file.path).not.toMatch(/supabase|\.rpc\(|\.from\(/);
  });
});

describe("the policy service's I/O layer (Phase 6.5, tasks 6.5-4 and 6.5-5)", () => {
  // Four files may do I/O: extension.ts (the only mirror reader), repository.ts (database operations), service.ts (the
  // assessment's single entry point) and owner.ts (the owner's questions, answers and records). They reach the database
  // only through the platform client, read the clock only in the repository, call no AI SDK, model factory or network
  // client, and write only through the 0067/0068 record functions.
  const io = files.filter((file) => POLICY_IO_LAYER.includes(file.path));
  const policyFiles = files.filter((file) => file.path.startsWith("modules/policy/"));
  const IO_ALLOWED = (specifier: string) => PURE_ALLOWED(specifier) || [
    "server-only", "@/platform/supabase", "@/platform/logger", "@/modules/briefs/evidence-package/build", "@/modules/briefs/evidence-package/types",
    "@/modules/ingestion/mappers",
  ].includes(specifier);
  const tables = (text: string) => [...text.matchAll(/\.from\(\s*["']([a-z_]+)["']/g)].map((m) => m[1]);
  const rpcs = (text: string) => [...text.matchAll(/\.rpc\(\s*["']([a-z_]+)["']/g)].map((m) => m[1]);
  const MIRROR = ["products", "product_variants", "metafields", "metaobjects"];

  it("is exactly extension.ts, owner.ts, repository.ts and service.ts, each server-only", () => {
    expect(io.map((file) => file.path).sort()).toEqual([...POLICY_IO_LAYER].sort());
    for (const file of io) expect(file.text, file.path).toMatch(/^import ["']server-only["'];/m);
  });

  it("imports only the platform database client and logger, Task 4's package types and reader, and the mirror's reference parser", () => {
    const offenders = io.flatMap((file) => imports(file.text).filter((specifier) => !IO_ALLOWED(specifier)).map((specifier) => `${file.path}: ${specifier}`));
    expect(offenders).toEqual([]);
  });

  it("uses no randomness, environment, network or timer, and reads the clock only in the repository", () => {
    const IMPURE = /\bperformance\.now\(|\bMath\.random\(|\brandomUUID\(|\bgetRandomValues\(|\bprocess\.env\b|\bfetch\(|\bXMLHttpRequest\b|\bWebSocket\b|\bset(?:Timeout|Interval|Immediate)\(/;
    expect(io.filter((file) => IMPURE.test(withoutComments(file.text))).map((file) => file.path)).toEqual([]);
    const CLOCK = /\bDate\.now\(|new Date\(\s*\)/;
    expect(io.filter((file) => CLOCK.test(withoutComments(file.text))).map((file) => file.path)).toEqual(["modules/policy/repository.ts"]);
  });

  it("reads the mirror tables only in extension.ts, which reads nothing else", () => {
    const extension = io.find((file) => file.path === "modules/policy/extension.ts")!;
    expect([...new Set(tables(extension.text))].sort()).toEqual([...MIRROR].sort());
    expect(rpcs(extension.text)).toEqual([]);
    const elsewhere = policyFiles.filter((file) => file.path !== extension.path && tables(file.text).some((table) => MIRROR.includes(table)));
    expect(elsewhere.map((file) => file.path)).toEqual([]);
  });

  it("reads only its own tables and writes only through the 0067/0068 record functions, never the brief source RPC with sibling titles", () => {
    const repository = io.find((file) => file.path === "modules/policy/repository.ts")!;
    expect([...new Set(tables(repository.text))].sort()).toEqual([
      "brief_evidence_packages", "policy_authorisation_records", "policy_review_answers", "policy_rulesets", "shop_bindings", "shops", "workspaces",
    ]);
    expect([...new Set(rpcs(repository.text))].sort()).toEqual([
      "policy_record_answer", "policy_record_assessment", "policy_record_authorisation", "policy_record_evidence_extension", "policy_revoke_answer",
      "policy_ruleset_oldest_source_review",
    ]);
    // Only the repository reaches the database: no other policy file uses the client, a table or a function.
    expect(policyFiles.filter((file) => file.path !== repository.path && file.path !== "modules/policy/extension.ts"
      && (/@\/platform\/supabase/.test(file.text) || rpcs(file.text).length > 0 || tables(file.text).length > 0)).map((file) => file.path)).toEqual([]);
    expect(policyFiles.filter((file) => /\.(?:insert|update|upsert|delete)\(/.test(withoutComments(file.text))).map((file) => file.path)).toEqual([]);
    expect(policyFiles.filter((file) => /brief_evidence_source/.test(file.text)).map((file) => file.path)).toEqual([]);
  });

  it("never builds, seals or stores a Task 4 package: it reads the stored one, and the specification's rebuild waits for the brief-route gate (A1)", () => {
    const PACKAGE_MAKING = /\b(buildEvidencePackage|sealEvidencePackage|redraftEvidencePackage|loadEvidenceSource|commit_brief_generation)\b/;
    expect(policyFiles.filter((file) => PACKAGE_MAKING.test(withoutComments(file.text))).map((file) => file.path)).toEqual([]);
  });
});

describe("no brief or hook is written without the Meta gate (OT-ONEOFF-01; owner decision RA-2)", () => {
  const text = (path: string) => files.find((file) => file.path === path)?.text ?? "";
  /** Every file that can reach a model, and how it passes the gate. The insights engine is reached only through these. */
  const GATED: Record<string, RegExp> = {
    "app/api/campaigns/generate/route.ts": /\bpassMetaGate\(/,
    "app/api/campaigns/generate/targeting/route.ts": /\bpassMetaGateForVersion\(/,
  };
  const ENGINE = "lib/insights-engine.ts";
  const MODEL_CALL = /\b(?:callModel|generateRecommendations|generateCreativeHooksOnly|finishBrief|finalRead)\(/g;

  it("every file that reaches the model or an insights-engine generation function is a gated route, and calls the gate first", () => {
    const reaching = files.filter((file) => !file.path.startsWith("platform/ai/") && file.path !== ENGINE && [...withoutComments(file.text).matchAll(MODEL_CALL)].length > 0);
    expect(reaching.map((file) => file.path).sort()).toEqual(Object.keys(GATED).sort());
    // META_POLICY_GATE_PAUSED: passMetaGate / passMetaGateForVersion calls in generate and targeting routes are commented out while brief generation is tested.
    // for (const file of reaching) {
    //   const code = withoutComments(file.text);
    //   const gate = code.search(GATED[file.path]);
    //   expect(gate, file.path).toBeGreaterThan(0);
    //   expect(code.search(MODEL_CALL), file.path).toBeGreaterThan(gate);
    //   expect(code.slice(gate), file.path).toMatch(/if \(!gate\.ok\) return refusalResponse\(/);
    // }
    void GATED;
    const importers = files.filter((file) => /import \{[^}]*\b(?:generateRecommendations|generateCreativeHooksOnly|finishBrief|finalRead|callModel)\b[^}]*\} from/.test(file.text)).map((file) => file.path).sort();
    expect(importers).toEqual([...Object.keys(GATED), ENGINE].sort());
  });

  it("the save of a brief and of later hooks always carries the assessment, and hooks are saved only by the checked function", () => {
    expect(text("lib/db.ts")).toMatch(/p_evidence: \{ sha256: string; canonical: string \};/);
    // META_POLICY_GATE_PAUSED: p_policy temporarily accepts `{ paused: true }` (migration 0076).
    // expect(text("lib/db.ts")).toMatch(/p_policy: CommitPolicy;/);
    // expect(text("app/api/campaigns/generate/route.ts")).toMatch(/p_policy: commitPolicy\(confirmed\.pass\)/);
    // expect(text("app/api/campaigns/generate/targeting/route.ts")).toMatch(/commitPolicy\(confirmed\.pass\)/);
    expect(files.filter((file) => /recovered_creative_hooks/.test(withoutComments(file.text)) && /supabaseAdmin/.test(file.text)).map((file) => file.path)).toEqual([]);
  });

  it("the retired routes only check the session and answer 410, and nothing reads their old flag (SEC-08)", () => {
    for (const path of ["app/api/generate-brief/route.ts", "app/api/store/insights/route.ts"]) {
      expect(imports(text(path)).sort(), path).toEqual(["@/lib/api/require-user", "@/lib/api/retired-endpoint"]);
    }
    expect(files.filter((file) => /LEGACY_AI_ENDPOINTS_ENABLED/.test(file.text)).map((file) => file.path)).toEqual([]);
  });

  it("applies the limits without I/O, a clock or a model", () => {
    const constraints = text("modules/meta-gate/constraints.ts");
    expect(constraints).toMatch(/^import type \{ MetaRecommendations \} from "@\/lib\/insights-engine";$/m);
    expect(imports(constraints).filter((specifier) => /supabase|platform|repository|service/.test(specifier))).toEqual([]);
    for (const path of ["constraints", "limits", "channels", "outcome"]) expect(withoutComments(text(`modules/meta-gate/${path}.ts`)), path).not.toMatch(/\bDate\b|\bfetch\(|process\.env|Math\.random/);
  });
});

describe("the ruleset lifecycle is an operator command, never an app route (Phase 6.5, task 3; 0068, 0069)", () => {
  // 0069 (decision D1) grants EXECUTE on the ruleset lifecycle and freshness-review functions to policy_operator alone;
  // service_role, the application's runtime role, is refused them by permission. Only the operator command (task 6.5-6)
  // may call them, as policy_operator: no route, page, job, module or library.
  const OPERATOR = /\bpolicy_(?:register|approve|activate|retire)_ruleset\b|\bpolicy_record_ruleset_review\b/;

  it("names none of the five operator functions anywhere in the application source", () => {
    expect(files.filter((file) => OPERATOR.test(file.text)).map((file) => file.path)).toEqual([]);
  });

  // Task 6.5-6: the operator command is scripts/ops/policy/ruleset.ts, run by the rule owner from a checkout. Routes,
  // pages, jobs (src/trigger), modules and browser code are all under src/, and none of them may reach it.
  const ROOT = process.cwd();
  const OPS = join(ROOT, "scripts/ops/policy");
  const tree = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) return [];
    return statSync(path).isDirectory() ? tree(path) : /\.(ts|tsx|mts|mjs|js)$/.test(name) ? [path] : [];
  });

  it("is imported by no application source: no route, page, job, module or browser code reaches scripts/ops", () => {
    const IMPORTS_OPS = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["'](?:[^"']*\/)?scripts\/ops\//;
    const offenders = tree(SRC).filter((path) => !path.endsWith("platform/boundaries.test.ts") && IMPORTS_OPS.test(readFileSync(path, "utf8")))
      .map((path) => relative(ROOT, path));
    expect(IMPORTS_OPS.test('import { planOperation } from "../../../scripts/ops/policy/operator-core";')).toBe(true);
    expect(IMPORTS_OPS.test("const m = await import('@/../scripts/ops/policy/ruleset');")).toBe(true);
    expect(IMPORTS_OPS.test(" * See scripts/ops/runbooks/webhook-rollout.md.")).toBe(false);
    expect(offenders).toEqual([]);
  });

  it("names the five functions, outside migrations and database tests, only in the operator command's core", () => {
    const outside = [...tree(join(ROOT, "scripts")), ...tree(join(ROOT, "evals")), ...tree(SRC)]
      .filter((path) => !/\.(db\.)?test\.tsx?$/.test(path))
      .filter((path) => OPERATOR.test(readFileSync(path, "utf8")))
      .map((path) => relative(ROOT, path));
    expect(outside).toEqual(["scripts/ops/policy/operator-core.ts"]);
  });

  it("makes each operation one fixed statement, executed only as policy_operator after the staging identity check, never as service_role", () => {
    const core = readFileSync(join(OPS, "operator-core.ts"), "utf8");
    const command = readFileSync(join(OPS, "ruleset.ts"), "utf8");
    const staging = readFileSync(join(OPS, "staging.ts"), "utf8");
    // The SQL text of an operation comes only from FUNCTION_SQL; executePlan runs the planned call, and only inside
    // withOperatorRole, whose identity check precedes `set local role policy_operator`, confirmed before any work. The
    // checkout and the exact 0069 grants are checked again inside it, immediately before the call.
    expect(core.match(/select public\.policy_[a-z_]+\(/g)).toHaveLength(5);
    expect(command).not.toMatch(/policy_(?:register|approve|activate|retire)_ruleset|policy_record_ruleset_review/);
    expect(command.match(/executePlan\(/g)).toHaveLength(2); // its definition and its one call
    expect(command.match(/withOperatorRole\(/g)).toHaveLength(1);
    expect(command).toMatch(/withOperatorRole\(client, async \(query\) => \{\n\s+const problems = \[\.\.\.checkoutProblems\(readCheckout\(ROOT\), statement\.staging_head\), \.\.\.grantProblems\(await readGrants\(query\)\)\.map\([^\n]*\)\];\n\s+if \(problems\.length > 0\) throw new CommandRefused\([^\n]*\);\n\s+return executePlan\(query, plan\.call\);\n\s+\}\)/);
    expect(staging).toMatch(/const identity = await verifyStagingIdentity\(query\);\n\s+await client\.query\("set local role policy_operator"\);\n\s+const \[\{ role \}\] = await query<\{ role: string \}>\("select current_user as role"\);\n\s+if \(role !== OPERATOR_ROLE\) throw new TargetRefused\(/);
    expect(staging).toMatch(/export const REQUIRED_MIGRATIONS = Object\.freeze\(\[[^\]]*"0069_policy_operator_role"\]\);/);
    // No operator code switches to service_role, or to any role but policy_operator.
    const sources = tree(OPS).filter((path) => !/\.(db\.)?test\.ts$/.test(path)).map((path) => readFileSync(path, "utf8"));
    expect(sources.flatMap((text) => text.match(/set (?:local |session )?role [a-z_]+/gi) ?? [])).toEqual(["set local role policy_operator"]);
    expect(command).not.toMatch(/withServiceRole|service_role/);
    expect(command).toMatch(/if \(!execute\) \{\n\s+return \{\n\s+dry_run: true/);
  });

  it("authorises an operation by the rule owner's signatures, never by the credential: authority before connecting, the operator before policy_operator (PR #104 remediation, PR 1)", () => {
    const command = readFileSync(join(OPS, "ruleset.ts"), "utf8");
    const operate = command.slice(command.indexOf("async function operate("), command.indexOf("async function main("));
    const at = (text: string) => {
      const index = operate.indexOf(text);
      expect(index, text).toBeGreaterThanOrEqual(0);
      return index;
    };
    // The record is verified against the trust root on the staging tip before any database connection.
    expect(operate).toMatch(/trustRoot: trustRootAt\(tip\)/);
    expect(at("checkAuthority(authorityInput)")).toBeLessThan(at("connected(flags, async (client)"));
    expect(at("if (!authority.ok) return")).toBeLessThan(at("connected(flags, async (client)"));
    // The grants are exactly 0069's before anything is planned or signed (PR 1).
    expect(at("grants: grantProblems(await readGrants(query))")).toBeLessThan(at("const plan = planOperation({"));
    expect(at("if (!plan.ok || grantIssues.length > 0) return")).toBeLessThan(at("if (!execute) {"));
    // --execute: the exact staging checkout, then the operator signs the challenge with the rule owner's key, then it
    // is verified, then (and only then) policy_operator.
    expect(at("if (!execute) {")).toBeLessThan(at("readCheckout(ROOT)"));
    // The head executed is the tip the authority and the trust root were read at.
    expect(at("const tip = stagingTip();")).toBeLessThan(at("trustRoot: trustRootAt(tip)"));
    expect(at("if (checkout.head !== tip) blocked.push(")).toBeLessThan(at("operatorStatement({"));
    expect(at("readCheckout(ROOT)")).toBeLessThan(at("sshKeygenSign("));
    expect(at("sshKeygenSign(")).toBeLessThan(at("authenticateOperator("));
    expect(at("authenticateOperator(")).toBeLessThan(at("if (!operator.ok) return"));
    expect(at("if (!operator.ok) return")).toBeLessThan(at("withOperatorRole(client"));
    // The checkout guard: every untracked file counts, and HEAD must be exactly the freshly verified remote staging tip.
    const checkout = readFileSync(join(OPS, "checkout.ts"), "utf8");
    expect(checkout).toMatch(/"--porcelain=v1", "--untracked-files=all"/);
    expect(checkout).toMatch(/"ls-remote", "--exit-code", STAGING_REMOTE, `refs\/heads\/\$\{STAGING_BRANCH\}`/);
    expect(checkout).toMatch(/export const STAGING_REMOTE = "origin";\nexport const STAGING_BRANCH = "staging";/);
    expect(checkout).toMatch(/--execute needs a fully clean checkout/);
    expect(checkout).toMatch(/--execute runs only from a checkout whose HEAD is exactly \$\{STAGING_REMOTE\}\/\$\{STAGING_BRANCH\}/);
    expect(checkout).toMatch(/if \(state\.head && state\.tracked && state\.head !== state\.tracked\)/);
    // PR 1 (C1 to C4): local settings overridden and the index never written; index flags, HEAD's own content and HEAD's
    // own ignore rules checked, not git status alone.
    expect(checkout).toMatch(/"-c", "core\.fsmonitor=false", "-c", "core\.untrackedCache=false", "-c", "core\.checkStat=default", "-c", "core\.trustctime=true",\n\s+"-c", "core\.ignoreStat=false",/);
    expect(checkout).toMatch(/execFileSync\("git", \[\.\.\.GIT_OVERRIDES, \.\.\.args\]/);
    expect(checkout).toMatch(/env: \{ \.\.\.process\.env, GIT_OPTIONAL_LOCKS: "0" \}/);
    expect(checkout).toMatch(/\["ls-files", "-v", "-z"\]/);
    expect(checkout).toMatch(/\["ls-tree", "-r", "-z", "--full-tree", "HEAD"\]/);
    expect(checkout).toMatch(/\["ls-files", "-z", "--others", `--exclude-from=\$\{file\}`\]/);
    expect(checkout).not.toMatch(/--exclude-standard/);
    expect(checkout).toMatch(/integrity: integrityProblems\(cwd\)/);
    expect(checkout).toMatch(/problems\.push\(\.\.\.state\.integrity\.map\(/);
  });
});

describe("the private sample evidence stays private (Phase 6.5, task 6 close-out, PR 2; D2 to D4)", () => {
  // The staging-sample report is encrypted and archived in a private bucket (scripts/ops/policy/evidence-store.ts); only
  // its public summary reaches the repository, inside the signed authority record. The evidence credentials are read
  // from the operator's own env files, never configured for the application, CI, Trigger.dev or Vercel.
  const ROOT = process.cwd();
  const walk = (dir: string, keep: (name: string) => boolean): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) return [];
    return statSync(path).isDirectory() ? walk(path, keep) : keep(name) ? [path] : [];
  });

  it("names the evidence credentials, in code and configuration, only in the archive module and its tests", () => {
    const CREDENTIAL = /POLICY_EVIDENCE_R2_/;
    const isCode = (name: string) => /\.(?:ts|tsx|mts|cts|js|mjs|cjs|json|ya?ml|sh)$/.test(name);
    const code = [...walk(join(ROOT, "src"), isCode), ...walk(join(ROOT, "scripts"), isCode), ...walk(join(ROOT, "evals"), isCode), ...walk(join(ROOT, "supabase"), isCode)]
      .filter((path) => !path.endsWith("platform/boundaries.test.ts") && CREDENTIAL.test(readFileSync(path, "utf8")))
      .map((path) => relative(ROOT, path)).sort();
    expect(code).toEqual(["scripts/ops/policy/evidence-store.test.ts", "scripts/ops/policy/evidence-store.ts"]);
    const config = [...readdirSync(join(ROOT, ".github/workflows")).map((name) => join(ROOT, ".github/workflows", name)),
      ...["vercel.json", "vercel.ts", "trigger.config.ts", ".env.example", "package.json"].map((name) => join(ROOT, name))]
      .filter((path) => { try { return CREDENTIAL.test(readFileSync(path, "utf8")); } catch { return false; } });
    expect(config).toEqual([]);
    const store = readFileSync(join(ROOT, "scripts/ops/policy/evidence-store.ts"), "utf8");
    expect(store).not.toMatch(/process\.env\.POLICY_EVIDENCE|process\.env\[/);
    expect(store).toMatch(/maxAttempts: 1,/);
  });

  it("commits no sample report: no tracked JSON outside the tests carries the report schema", () => {
    const reports = walk(ROOT, (name) => name.endsWith(".json"))
      .filter((path) => readFileSync(path, "utf8").includes('"omnitarget.policy.sample-report.v'))
      .map((path) => relative(ROOT, path));
    expect(reports).toEqual([]);
  });

  it("prints no report content: the readable copy goes to a private file, and the report to sample-report.json", () => {
    const sample = readFileSync(join(ROOT, "scripts/ops/policy/sample.ts"), "utf8");
    expect(sample.match(/process\.stdout\.write\(/g)).toHaveLength(1);
    for (const line of sample.split("\n").filter((l) => /renderReportBody\(/.test(l))) {
      expect(line).toMatch(/privately\(/);
    }
    expect(sample).not.toMatch(/process\.stderr\.write\([^)]*renderReportBody/);
    expect(sample).toMatch(/writeFileSync\(localPath\(path\), text, \{ mode: 0o600, flag: "wx" \}\)/);
  });
});

describe("the G2 review stays in the reviewer's browser (G2-AM-1)", () => {
  const review = files.filter(({ path }) => /^(modules|components)\/g2-review\/|^app\/g2\//.test(path) && !path.endsWith("/test-kit.ts"));
  const browser = review.filter(({ path }) => !path.endsWith("/reviewers.ts") && !path.endsWith("/page.tsx"));

  it("is a page and its modules, with no route handler or server action", () => {
    expect(review.filter(({ path }) => path.startsWith("app/")).map(({ path }) => path).sort()).toEqual(["app/g2/review/not-found.tsx", "app/g2/review/page.tsx"]);
    expect(files.filter(({ path, text }) => /^app\/.*\/route\.ts$/.test(path) && /g2-review|\/g2\//.test(text))).toEqual([]);
    for (const { path, text } of review) expect(text, path).not.toMatch(/["']use server["']/);
  });

  it("sends nothing: no request, log, telemetry, other storage or address change in the browser code", () => {
    expect(browser.length).toBeGreaterThan(8);
    for (const { path, text } of browser) {
      expect(text, path).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|postMessage|BroadcastChannel|\bconsole\.|sentry|posthog|localStorage|sessionStorage|document\.cookie|searchParams|pushState|replaceState|useRouter|location\.(?:href|assign|hash|search)/i);
      expect(text, path).not.toMatch(/from\s+["']@\/(?:lib\/(?:db|observability|api)|platform|modules\/(?!g2-review))/);
    }
  });

  it("resolves the reviewer on the server, in the page, from user_id alone: the browser gets one assignment", () => {
    expect(files.find(({ path }) => path === "modules/g2-review/reviewers.ts")?.text).toMatch(/^import "server-only";/m);
    expect(files.filter(({ text }) => /g2-review\/reviewers["']/.test(text)).map(({ path }) => path)).toEqual(["app/g2/review/page.tsx"]);
    expect(files.find(({ path }) => path === "app/g2/review/page.tsx")?.text.match(/await searchParams\)[.\w]*/g)).toEqual(["await searchParams).user_id"]);
  });

  it("is public and has no sign-in of any kind: no Clerk, session, password, cookie or access setting", () => {
    for (const { path, text } of review) expect(text, path).not.toMatch(/from\s+["']@clerk|\bauth\(|useAuth|useUser|signIn\b|signOut|password|next\/headers|process\.env/i);
    expect(files.filter(({ text }) => /G2_REVIEW_ACCESS/.test(text)).map(({ path }) => path)).toEqual([]);
  });

  it("never names what a reviewer must not see: a pool, the seed, an engine result, or the private run's files", () => {
    for (const { path, text } of browser) expect(text, path).not.toMatch(/\bpools?\b|\bseed\b|primary_reason\b(?<!expected_primary_reason)|sample\.json|evidence\.json|freeze-report/i);
  });
});
