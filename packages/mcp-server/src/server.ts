import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { RegulatorSchema, renderRuleDiffMarkdown } from "@india-policy-diff/schema";
import { z } from "zod";
import { PolicyDiffStore, type PolicyDiffStoreOptions } from "./store.js";

export function createPolicyDiffServer(dataDirOrOptions: string | PolicyDiffStoreOptions): {
  server: McpServer;
  store: PolicyDiffStore;
} {
  const store = new PolicyDiffStore(dataDirOrOptions);
  const server = new McpServer({
    name: "india-policy-diff",
    version: "0.3.0",
  });

  // --- MCP Resources ---

  server.registerResource(
    "policy-manifest",
    "policy://manifest",
    {
      title: "India Policy Diff Manifest",
      description:
        "Deduplication & provenance index (data/manifest.json) of all tracked Indian regulatory circulars.",
      mimeType: "application/json",
    },
    async (uri) => {
      const manifest = await store.loadManifest();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(manifest, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    "policy-diff",
    new ResourceTemplate("policy://diff/{id}", {
      list: async () => {
        const all = await store.loadAllDiffs();
        return {
          resources: all.map((diff) => ({
            uri: `policy://diff/${diff.id}`,
            name: `${diff.regulator}: ${diff.circular_number}`,
            title: diff.title,
            description: diff.what_changed,
            mimeType: "text/markdown",
          })),
        };
      },
    }),
    {
      title: "Regulatory Circular Diff",
      description: "Rendered Markdown policy diff and strict provenance table for a tracked circular.",
      mimeType: "text/markdown",
    },
    async (uri, variables) => {
      const id = Array.isArray(variables.id) ? variables.id[0] : variables.id;
      const found = id ? await store.getCircularDiff(id, true) : null;
      if (!found) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/plain",
              text: `Circular diff not found: ${id ?? "(empty)"}`,
            },
          ],
        };
      }
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text: found.markdown ?? renderRuleDiffMarkdown(found.diff),
          },
        ],
      };
    },
  );

  // --- MCP Tools ---

  server.registerTool(
    "search_circulars",
    {
      title: "Search Indian Regulatory Circulars (BM25 Ranked)",
      description:
        "BM25-ranked search across RBI, EPFO, CBDT, SEBI, IRDAI, MCA, CBIC, and TRAI circular diffs by keyword, regulator, affected entity, or date range. Includes relevance score and is_superseded flag.",
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe("Free-text keyword or circular number (ranked with field-weighted BM25)"),
        regulator: RegulatorSchema.optional().describe(
          "Filter by regulator: RBI, EPFO, CBDT, SEBI, IRDAI, MCA, CBIC, or TRAI",
        ),
        affected_entity: z
          .string()
          .optional()
          .describe("Filter by affected entity substring (e.g. NBFC, Banks, Insurers, GST)"),
        domain: z
          .string()
          .optional()
          .describe("Filter by technical/compliance domain tag (e.g. lending/digital, gst/einvoice, sms/dlt, kyc/v-cip)"),
        form: z
          .string()
          .optional()
          .describe("Filter by statutory form name (e.g. FC-GPR, FLA, INC-20A, MSME-1, PAS-6, RFD-11)"),
        fy: z
          .string()
          .optional()
          .describe("Indian Financial Year filter (e.g. '2024-25' or 'FY 2024-25')"),
        ay: z
          .string()
          .optional()
          .describe("Indian Assessment Year filter (e.g. '2025-26' or 'AY 2025-26')"),
        detail: z
          .enum(["compact", "full"])
          .optional()
          .describe("Response verbosity for token budgeting (default: compact)"),
        from_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Inclusive start date (YYYY-MM-DD)"),
        to_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Inclusive end date (YYYY-MM-DD)"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Maximum results to return (default 20)"),
      },
    },
    async (args) => {
      const ranked = await store.searchCircularsRanked(args);
      const isFull = args.detail === "full";
      const results = ranked.map(({ diff, score, is_superseded }) =>
        isFull
          ? {
              ...diff,
              resource_uri: `policy://diff/${diff.id}`,
              is_superseded,
              score,
            }
          : {
              id: diff.id,
              resource_uri: `policy://diff/${diff.id}`,
              regulator: diff.regulator,
              circular_number: diff.circular_number,
              title: diff.title,
              effective_date: diff.effective_date,
              what_changed: diff.what_changed,
              domains: diff.domains ?? [],
              is_superseded,
              score,
            },
      );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ count: results.length, results }, null, 2),
          },
        ],
      };
    },
  );

  server.registerTool(
    "get_circular_diff",
    {
      title: "Get Circular Rule Diff",
      description:
        "Retrieve the full structured RuleDiff and strict provenance metadata for a circular by its id or circular_number.",
      inputSchema: {
        identifier: z.string().min(1).describe("Circular id (slug) or exact circular_number"),
        include_markdown: z
          .boolean()
          .optional()
          .describe("Include rendered Markdown summary alongside JSON"),
      },
    },
    async ({ identifier, include_markdown }) => {
      const result = await store.getCircularDiff(identifier, include_markdown ?? false);
      if (!result) {
        return {
          isError: true,
          content: [{ type: "text", text: `Circular not found: ${identifier}` }],
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "list_recent_changes",
    {
      title: "List Recent Policy Changes",
      description:
        "List the most recent regulatory policy diffs sorted by publication date or effective_date.",
      inputSchema: {
        regulator: RegulatorSchema.optional().describe(
          "Optional regulator filter: RBI, EPFO, CBDT, SEBI, IRDAI, MCA, CBIC, or TRAI",
        ),
        sort_by: z.enum(["date", "effective_date"]).optional().describe("Sort field (default: date)"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Maximum items to return (default 10)"),
      },
    },
    async (args) => {
      const items = await store.listRecentChanges(args);
      const compact = items.map((item) => ({
        id: item.id,
        resource_uri: `policy://diff/${item.id}`,
        regulator: item.regulator,
        circular_number: item.circular_number,
        title: item.title,
        date: item.date,
        effective_date: item.effective_date,
        what_changed: item.what_changed,
        superseded_circulars: item.superseded_circulars,
        ocr_confidence: item.ocr_confidence,
      }));
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ count: compact.length, changes: compact }, null, 2),
          },
        ],
      };
    },
  );

  server.registerTool(
    "check_rule_supersession",
    {
      title: "Check Rule Supersession Chain",
      description:
        "Check whether a circular has been superseded by newer circulars, and inspect its full forward/backward supersession chain.",
      inputSchema: {
        identifier: z.string().min(1).describe("Circular id or circular_number to check"),
      },
    },
    async ({ identifier }) => {
      const result = await store.checkRuleSupersession(identifier);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "get_compliance_checklist",
    {
      title: "Get Active Compliance Checklist",
      description:
        "Return active (non-superseded by default) regulatory obligations, action_required steps, and effective dates filtered by affected entity, regulator, or since_date.",
      inputSchema: {
        entity: z
          .string()
          .optional()
          .describe("Affected entity substring (e.g. NBFC, Banks, Stock Brokers, Insurers, GST)"),
        regulator: RegulatorSchema.optional().describe("Optional regulator filter"),
        domain: z
          .string()
          .optional()
          .describe("Optional domain tag filter (e.g. lending/digital, gst/einvoice, sms/dlt)"),
        detail: z
          .enum(["compact", "full"])
          .optional()
          .describe("Response verbosity for token budgeting (default: full)"),
        since_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Only include obligations effective on or after YYYY-MM-DD"),
        include_superseded: z
          .boolean()
          .optional()
          .describe("Include superseded circulars (default: false)"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Maximum checklist items (default 25)"),
      },
    },
    async (args) => {
      const result = await store.getComplianceChecklist(args);
      const payload =
        args.detail === "compact"
          ? {
              active_obligations: result.active_obligations,
              excluded_superseded_count: result.excluded_superseded_count,
              items: result.items.map((item) => ({
                id: item.id,
                regulator: item.regulator,
                circular_number: item.circular_number,
                effective_date: item.effective_date,
                actions: item.actions.map((a) => a.action_required),
              })),
            }
          : result;
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      };
    },
  );

  server.registerTool(
    "verify_citation",
    {
      title: "Verify Regulatory Circular Citation",
      description:
        "Anti-hallucination guardrail: verify whether a cited Indian regulatory circular exists in the index and whether it is VERIFIED_ACTIVE, VERIFIED_SUPERSEDED, VERIFIED_AMENDED, or NOT_FOUND_IN_INDEX.",
      inputSchema: {
        identifier: z.string().min(1).describe("Circular ID or circular_number to verify"),
      },
    },
    async ({ identifier }) => {
      const result = await store.verifyCitation(identifier);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "get_rule_timeline",
    {
      title: "Get Chronological Rule & Numeric Threshold Timeline",
      description:
        "Reconstruct the chronological evolution of a rule or topic across supersessions, partial amendments, and numeric threshold changes, optionally evaluated as of a date, Indian Financial Year (fy), or Assessment Year (ay).",
      inputSchema: {
        query: z.string().min(1).describe("Circular number/ID or topic keyword (e.g. 'NBFC risk weight' or 'RBI/2024-25/18')"),
        as_of_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Optional date (YYYY-MM-DD) to determine which rule was in effect on that date"),
        fy: z
          .string()
          .optional()
          .describe("Optional Indian Financial Year (e.g. '2024-25') — evaluates as of March 31 of that FY"),
        ay: z
          .string()
          .optional()
          .describe("Optional Indian Assessment Year (e.g. '2025-26') — maps to preceding FY"),
      },
    },
    async ({ query, as_of_date, fy, ay }) => {
      const result = await store.getRuleTimeline(query, as_of_date, fy, ay);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "audit_citations",
    {
      title: "Batch Audit Circular Citations in Text / Notice / Memo",
      description:
        "Deterministically extract every Indian regulatory circular number from raw notice, email, or memo text and verify each against the index (VERIFIED_ACTIVE, VERIFIED_AMENDED, VERIFIED_SUPERSEDED, or NOT_FOUND_IN_INDEX) in <2ms.",
      inputSchema: {
        text: z.string().min(5).describe("Raw notice, legal memo, CA email, or AI-generated text to audit"),
      },
    },
    async ({ text }) => {
      const result = await store.auditCitationsInText(text);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  // --- MCP Prompts ---

  server.registerPrompt(
    "weekly-compliance-brief",
    {
      title: "Weekly Indian Regulatory Compliance Brief",
      description:
        "Generate an executive weekly briefing of active Indian regulatory changes, upcoming effective dates, and required compliance actions.",
      argsSchema: {
        regulator: z.string().optional().describe("Optional regulator filter (e.g. RBI, SEBI, CBIC)"),
        entity: z.string().optional().describe("Optional affected entity (e.g. NBFC, Banks, Insurers)"),
      },
    },
    ({ regulator, entity }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              "Prepare a concise weekly Indian regulatory compliance brief using the india-policy-diff MCP tools.",
              regulator ? `Focus on regulator: ${regulator}.` : "Cover all tracked regulators.",
              entity ? `Focus on affected entity: ${entity}.` : "",
              "",
              "Steps:",
              "1. Call `get_compliance_checklist` (excluding superseded rules) and `list_recent_changes`.",
              "2. Group findings by urgency (upcoming `effective_date` first).",
              "3. Highlight concrete `action_required` items, cite exact `circular_number` + `source_url`, and flag any `ocr_confidence: low` records.",
            ]
              .filter(Boolean)
              .join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "audit-circular-impact",
    {
      title: "Audit Circular Impact & Supersession",
      description:
        "Produce a clause-by-clause compliance gap analysis and verify whether a circular is still active or superseded.",
      argsSchema: {
        identifier: z.string().min(1).describe("Circular ID or circular_number to audit"),
      },
    },
    ({ identifier }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              `Audit the Indian regulatory circular \`${identifier}\` using the india-policy-diff MCP tools.`,
              "1. Call `check_rule_supersession` first to verify whether it is still active or superseded.",
              "2. Call `get_circular_diff` (with `include_markdown: true`) for the circular — and if superseded, also inspect the latest circular in the chain.",
              "3. Produce a structured table: Clause | Previous Rule | New Rule | Action Required | Provenance (`sha256` & `source_url`).",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "check-codebase-compliance",
    {
      title: "Check Codebase Against Active Indian Regulation",
      description:
        "Scan a software product or PR stack (e.g. digital lending, V-CIP KYC, OTP SMS, GST e-invoicing) against active Indian regulatory requirements.",
      argsSchema: {
        stack_or_domain: z
          .string()
          .min(2)
          .describe("Product domain or feature area (e.g. 'digital lending app + OTP SMS + KYC')"),
      },
    },
    ({ stack_or_domain }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              `Review this codebase/feature area for Indian regulatory compliance: "${stack_or_domain}".`,
              "1. Call `search_circulars` (with `detail: \"compact\"`) and `get_compliance_checklist` for relevant domain tags (`lending/digital`, `kyc/v-cip`, `sms/dlt`, `gst/einvoice`, `markets/t0`, `insurance/health`, `corporate/demat`, `tax/tds`).",
              "2. Verify every cited circular with `verify_citation` so no superseded rules are flagged.",
              "3. List concrete engineering action items (API integrations, data localization, UI disclosures, SLA timers) citing exact `circular_number`, `effective_date`, and `source_url`.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  return { server, store };
}
