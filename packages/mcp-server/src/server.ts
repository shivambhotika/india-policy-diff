import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { RegulatorSchema, renderRuleDiffMarkdown } from "@india-policy-diff/schema";
import { z } from "zod";
import { PolicyDiffStore } from "./store.js";

export function createPolicyDiffServer(dataDir: string): {
  server: McpServer;
  store: PolicyDiffStore;
} {
  const store = new PolicyDiffStore(dataDir);
  const server = new McpServer({
    name: "india-policy-diff",
    version: "0.2.0",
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
      const compact = ranked.map(({ diff, score, is_superseded }) => ({
        id: diff.id,
        resource_uri: `policy://diff/${diff.id}`,
        regulator: diff.regulator,
        circular_number: diff.circular_number,
        title: diff.title,
        date: diff.date,
        effective_date: diff.effective_date,
        what_changed: diff.what_changed,
        affected_entities: diff.affected_entities,
        ocr_confidence: diff.ocr_confidence,
        is_superseded,
        score,
        source_url: diff.source_url,
      }));
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ count: compact.length, results: compact }, null, 2),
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

  return { server, store };
}
