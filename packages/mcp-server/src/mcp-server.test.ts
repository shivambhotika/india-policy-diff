import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createPolicyDiffServer } from "./server.js";
import { PolicyDiffStore } from "./store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const SEED_DATA_DIR = path.join(REPO_ROOT, "data");

describe("@india-policy-diff/mcp-server", () => {
  const store = new PolicyDiffStore(SEED_DATA_DIR);

  it("searches circulars by keyword, regulator, and affected entity", async () => {
    const nbfcResults = await store.searchCirculars({
      query: "NBFC",
      regulator: "RBI",
    });
    expect(nbfcResults.length).toBeGreaterThanOrEqual(2);
    expect(nbfcResults.every((r) => r.regulator === "RBI")).toBe(true);

    const sebiResults = await store.searchCirculars({
      affected_entity: "Stock Brokers",
    });
    expect(sebiResults.length).toBeGreaterThanOrEqual(1);
    expect(sebiResults.some((r) => r.regulator === "SEBI")).toBe(true);
  });

  it("fetches a circular diff by id or circular_number with optional Markdown", async () => {
    const byNumber = await store.getCircularDiff("SEBI/HO/MRD/TPD/CIR/P/2025/29", true);
    expect(byNumber).not.toBeNull();
    expect(byNumber?.diff.regulator).toBe("SEBI");
    expect(byNumber?.markdown).toContain("Optional T+0 Rolling Settlement Cycle");

    const byId = await store.getCircularDiff(byNumber!.diff.id);
    expect(byId?.diff.circular_number).toBe("SEBI/HO/MRD/TPD/CIR/P/2025/29");

    const missing = await store.getCircularDiff("NON-EXISTENT-999");
    expect(missing).toBeNull();
  });

  it("lists recent changes sorted by date or effective_date", async () => {
    const byDate = await store.listRecentChanges({ limit: 3 });
    expect(byDate).toHaveLength(3);
    expect(byDate[0]!.date >= byDate[1]!.date).toBe(true);
    expect(byDate[1]!.date >= byDate[2]!.date).toBe(true);

    const cbdtOnly = await store.listRecentChanges({ regulator: "CBDT" });
    expect(cbdtOnly.length).toBeGreaterThanOrEqual(1);
    expect(cbdtOnly.every((r) => r.regulator === "CBDT")).toBe(true);
  });

  it("resolves direct and transitive rule supersession chains", async () => {
    // Direct supersession: RBI/2024-25/18 -> superseded by RBI/2025-26/42
    const direct = await store.checkRuleSupersession("RBI/2024-25/18");
    expect(direct.found).toBe(true);
    expect(direct.is_superseded).toBe(true);
    expect(direct.superseded_by.map((c) => c.circular_number)).toEqual(["RBI/2025-26/42"]);
    expect(direct.supersedes).toEqual(["RBI/2023-24/85"]);
    expect(direct.latest_in_chain?.circular_number).toBe("RBI/2025-26/42");

    // Transitive supersession: RBI/2023-24/85 -> RBI/2024-25/18 -> RBI/2025-26/42
    const transitive = await store.checkRuleSupersession("RBI/2023-24/85");
    expect(transitive.found).toBe(true);
    expect(transitive.is_superseded).toBe(true);
    expect(transitive.superseded_by.map((c) => c.circular_number)).toEqual([
      "RBI/2024-25/18",
      "RBI/2025-26/42",
    ]);
    expect(transitive.latest_in_chain?.circular_number).toBe("RBI/2025-26/42");

    // Latest circular in chain is not superseded
    const latest = await store.checkRuleSupersession("RBI/2025-26/42");
    expect(latest.found).toBe(true);
    expect(latest.is_superseded).toBe(false);
    expect(latest.supersedes).toEqual(["RBI/2024-25/18"]);
  });

  it("ranks search results using BM25 and surfaces is_superseded status", async () => {
    const cashless = await store.searchCircularsRanked({ query: "cashless hospital discharge" });
    expect(cashless.length).toBeGreaterThanOrEqual(1);
    expect(cashless[0]?.diff.regulator).toBe("IRDAI");
    expect(cashless[0]!.score).toBeGreaterThan(0);
    expect(cashless[0]?.is_superseded).toBe(false);

    const sms = await store.searchCircularsRanked({ query: "PE-TM SMS DLT" });
    expect(sms[0]?.diff.regulator).toBe("TRAI");

    const gst = await store.searchCircularsRanked({ query: "GSTR-2B IMS" });
    expect(gst[0]?.diff.regulator).toBe("CBIC");

    const demat = await store.searchCircularsRanked({ query: "Rule 9B PAS-6 dematerialisation" });
    expect(demat[0]?.diff.regulator).toBe("MCA");

    // Exact circular_number boost + superseded flag surfaced directly in search
    const oldRbi = await store.searchCircularsRanked({ query: "RBI/2024-25/18" });
    expect(oldRbi[0]?.diff.circular_number).toBe("RBI/2024-25/18");
    expect(oldRbi[0]?.is_superseded).toBe(true);
  });

  it("supports fuzzy circular numbers, regulatory synonyms, and active compliance checklists", async () => {
    // Fuzzy circular number lookup without slashes
    const fuzzy = await store.getCircularDiff("RBI 2025 26 42");
    expect(fuzzy?.diff.circular_number).toBe("RBI/2025-26/42");

    // Domain synonym expansion
    const demat = await store.searchCircularsRanked({ query: "demat" });
    expect(demat[0]?.diff.regulator).toBe("MCA");

    const epf = await store.searchCircularsRanked({ query: "provident fund" });
    expect(epf[0]?.diff.regulator).toBe("EPFO");

    // Compliance checklist excludes superseded RBI/2024-25/18 by default
    const checklist = await store.getComplianceChecklist({ entity: "NBFC" });
    expect(checklist.excluded_superseded_count).toBe(1);
    expect(checklist.active_obligations).toBeGreaterThanOrEqual(3);
    expect(checklist.items.some((i) => i.circular_number === "RBI/2025-26/42")).toBe(true);
    expect(checklist.items.some((i) => i.circular_number === "RBI/2022-23/111")).toBe(true);

    // Domain filtering for codebase compliance checks
    const digitalLending = await store.searchCircularsRanked({ domain: "lending/digital" });
    expect(digitalLending.length).toBeGreaterThanOrEqual(2);
    expect(digitalLending.some((r) => r.diff.circular_number === "RBI/2022-23/111")).toBe(true);
    expect(digitalLending.some((r) => r.diff.circular_number === "RBI/2023-24/41")).toBe(true);

    const einvoice = await store.getComplianceChecklist({ domain: "gst/einvoice" });
    expect(einvoice.active_obligations).toBeGreaterThanOrEqual(2);
    expect(
      einvoice.items.some((i) => i.circular_number === "Notification No. 10/2023-Central Tax"),
    ).toBe(true);

    // VC / AIF & Angel Fund compliance checklist
    const vcChecklist = await store.getComplianceChecklist({ domain: "vc/aif" });
    expect(vcChecklist.active_obligations).toBeGreaterThanOrEqual(6);
    expect(vcChecklist.items.some((i) => i.circular_number === "RBI/FED/2015-16/13")).toBe(true);
    expect(
      vcChecklist.items.some((i) => i.circular_number === "SEBI/HO/AFD/AFD-POD-1/P/CIR/2024/175"),
    ).toBe(true);
  });

  it("supports zero-clone remote snapshot mode via remoteBaseUrl", async () => {
    const localAll = await store.loadAllDiffs();
    const localManifest = await store.loadManifest();
    const mockFetch = async (url: string | URL | Request) => {
      const s = String(url);
      if (s.endsWith("/api/v1/latest.json")) {
        return new Response(JSON.stringify({ count: localAll.length, items: localAll }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (s.endsWith("/api/v1/manifest.json")) {
        return new Response(JSON.stringify(localManifest), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const remoteStore = new PolicyDiffStore({
      remoteBaseUrl: "https://example.github.io/india-policy-diff",
      fetchImpl: mockFetch as typeof globalThis.fetch,
    });
    const remoteResults = await remoteStore.searchCircularsRanked({ query: "V-CIP" });
    expect(remoteResults[0]?.diff.circular_number).toBe("RBI/DBR/2015-16/18");
    const remoteManifest = await remoteStore.loadManifest();
    expect(remoteManifest.entries.length).toBeGreaterThanOrEqual(13);
  });

  it("verifies citations as VERIFIED_ACTIVE, VERIFIED_SUPERSEDED, or NOT_FOUND_IN_INDEX", async () => {
    const active = await store.verifyCitation("RBI/2025-26/42");
    expect(active.status).toBe("VERIFIED_ACTIVE");
    expect(active.circular?.sha256).toMatch(/^[a-f0-9]{64}$/);

    const superseded = await store.verifyCitation("RBI/2024-25/18");
    expect(superseded.status).toBe("VERIFIED_SUPERSEDED");
    expect(superseded.latest_in_chain?.circular_number).toBe("RBI/2025-26/42");

    const amended = await store.verifyCitation("RBI/2022-23/111");
    expect(amended.status).toBe("VERIFIED_AMENDED");
    expect(amended.amended_by.map((a) => a.circular_number)).toContain("RBI/2023-24/41");

    const missing = await store.verifyCitation("RBI/2099-00/999");
    expect(missing.status).toBe("NOT_FOUND_IN_INDEX");
    expect(missing.advisory).toContain("Do not assume non-existence");
  });

  it("reconstructs chronological rule & numeric threshold timelines as of any date", async () => {
    const jan2025 = await store.getRuleTimeline("RBI/2024-25/18", "2025-01-01");
    expect(jan2025.events.map((e) => e.circular_number)).toEqual([
      "RBI/2024-25/18",
      "RBI/2025-26/42",
    ]);
    expect(jan2025.active_event_as_of?.circular_number).toBe("RBI/2024-25/18");
    expect(jan2025.active_event_as_of?.numeric_changes.length).toBeGreaterThanOrEqual(1);

    const jun2025 = await store.getRuleTimeline("RBI/2024-25/18", "2025-06-01");
    expect(jun2025.active_event_as_of?.circular_number).toBe("RBI/2025-26/42");

    // Indian Financial Year (FY) and Assessment Year (AY) resolution
    const fy2425 = await store.getRuleTimeline("RBI/2024-25/18", undefined, "2024-25");
    expect(fy2425.as_of_date).toBe("2025-03-31");
    expect(fy2425.active_event_as_of?.circular_number).toBe("RBI/2024-25/18");
  });

  it("audits multiple circular citations in raw notice/memo text and supports form lookup", async () => {
    const sampleNotice =
      "Pursuant to RBI/2024-25/18 and RBI/2022-23/111, as well as Notification No. 10/2023-Central Tax and RBI/2099-00/888, please submit compliance proof.";
    const audit = await store.auditCitationsInText(sampleNotice);
    expect(audit.total_citations_found).toBe(4);
    expect(audit.superseded_count).toBe(1);
    expect(audit.amended_count).toBe(1);
    expect(audit.active_count).toBe(1);
    expect(audit.not_found_count).toBe(1);

    const inc20a = await store.searchCircularsRanked({ form: "INC-20A" });
    expect(inc20a).toHaveLength(1);
    expect(inc20a[0]?.diff.penalty_for_non_compliance).toContain("50,000");
  });

  it("loads manifest for policy://manifest resource and registers server cleanly", async () => {
    const manifest = await store.loadManifest();
    expect(manifest.entries.length).toBeGreaterThanOrEqual(13);

    const { server } = createPolicyDiffServer(SEED_DATA_DIR);
    expect(server).toBeDefined();
  });
});
