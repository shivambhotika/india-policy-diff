import { McpServer } from "@modelcontextprotocol/server";
import { RegulatorSchema } from "@india-policy-diff/schema";
import { z } from "zod";
import { PolicyDiffStore } from "./store.js";

export function createPolicyDiffServer(dataDir: string): {
  server: McpServer;
  store: PolicyDiffStore;
} {
  const store = new PolicyDiffStore(dataDir);
  const server = new McpServer({
    name: "india-policy-diff",
    version: "0.1.0",
  });

  server.registerTool(
    "search_circulars",
    {
      title: "Search Indian Regulatory Circulars",
      description:
        "Search tracked RBI, EPFO, CBDT, and SEBI circular diffs by keyword, regulator, affected entity, or date range.",
      inputSchema: {
        query: z.string().optional().describe("Free-text keyword to search across circular titles, numbers, and diffs"),
        regulator: RegulatorSchema.optional().describe("Filter by regulator: RBI, EPFO, CBDT, or SEBI"),
        affected_entity: z.string().optional().describe("Filter by affected entity substring (e.g. NBFC, Banks, Mutual Funds)"),
        from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inclusive start date (YYYY-MM-DD)"),
        to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Inclusive end date (YYYY-MM-DD)"),
        limit: z.number().int().min(1).max(50).optional().describe("Maximum results to return (default 20)"),
      },
    },
    async (args) => {
      const results = await store.searchCirculars(args);
      const compact = results.map((item) => ({
        id: item.id,
        regulator: item.regulator,
        circular_number: item.circular_number,
        title: item.title,
        date: item.date,
        effective_date: item.effective_date,
        what_changed: item.what_changed,
        affected_entities: item.affected_entities,
        ocr_confidence: item.ocr_confidence,
        source_url: item.source_url,
      }));
      return {
        content: [{ type: "text", text: JSON.stringify({ count: compact.length, results: compact }, null, 2) }],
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
        include_markdown: z.boolean().optional().describe("Include rendered Markdown summary alongside JSON"),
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
        regulator: RegulatorSchema.optional().describe("Optional regulator filter: RBI, EPFO, CBDT, or SEBI"),
        sort_by: z.enum(["date", "effective_date"]).optional().describe("Sort field (default: date)"),
        limit: z.number().int().min(1).max(50).optional().describe("Maximum items to return (default 10)"),
      },
    },
    async (args) => {
      const items = await store.listRecentChanges(args);
      const compact = items.map((item) => ({
        id: item.id,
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
        content: [{ type: "text", text: JSON.stringify({ count: compact.length, changes: compact }, null, 2) }],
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
