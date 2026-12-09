import { useEffect, useMemo, useRef, useState } from "react";
import { REGULATORS, type Regulator, type RuleDiff } from "@india-policy-diff/schema";
import {
  auditTextLocally,
  compactRef,
  formatWhatsAppAdvisory,
  matchesFinancialYear,
  norm,
  REGULATOR_LABELS,
  SAAS_EXPORT_DOMAINS,
  VC_AIF_DOMAINS,
} from "./utils";

type QuickView = "ALL_ACTIVE" | "VC_AIF" | "SAAS_EXPORTS" | "FORMS_PENALTIES" | "SUPERSEDED" | Regulator;

const SAMPLE_NOTICE_TEXT =
  "Dear Sir, pursuant to RBI/2024-25/18 (NBFC Risk Weights), RBI/2022-23/111 (Digital Lending), Notification No. 10/2023-Central Tax (GST e-Invoicing), and RBI/2099-00/404, please confirm your compliance status.";

export function App() {
  const [items, setItems] = useState<RuleDiff[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [fy, setFy] = useState("ALL");
  const [view, setView] = useState<QuickView>("ALL_ACTIVE");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [auditText, setAuditText] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch("/api/v1/latest.json")
      .then((res) => res.json())
      .then((data: { items?: RuleDiff[] }) => {
        setItems(data.items ?? []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  // Global Cmd+K / Ctrl+K shortcut to focus search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "Escape" && drawerOpen) {
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  const { supersededSet, amendedByMap } = useMemo(() => {
    const sup = new Set<string>();
    const amd = new Map<string, RuleDiff[]>();
    for (const item of items) {
      for (const s of item.superseded_circulars) {
        sup.add(norm(s));
        sup.add(compactRef(s));
      }
      for (const a of item.amended_circulars ?? []) {
        const key = compactRef(a);
        const list = amd.get(key) ?? [];
        list.push(item);
        amd.set(key, list);
      }
    }
    return { supersededSet: sup, amendedByMap: amd };
  }, [items]);

  const isItemSuperseded = (item: RuleDiff) =>
    supersededSet.has(norm(item.id)) ||
    supersededSet.has(norm(item.circular_number)) ||
    supersededSet.has(compactRef(item.circular_number));

  const filtered = useMemo(() => {
    const q = norm(query);
    return items.filter((item) => {
      const isSup = isItemSuperseded(item);

      if (view === "SUPERSEDED") {
        if (!isSup) return false;
      } else if (view === "ALL_ACTIVE") {
        if (isSup) return false;
      } else if (view === "VC_AIF") {
        if (isSup) return false;
        if (!(item.domains ?? []).some((d) => VC_AIF_DOMAINS.has(d.toLowerCase()))) return false;
      } else if (view === "SAAS_EXPORTS") {
        if (isSup) return false;
        if (!(item.domains ?? []).some((d) => SAAS_EXPORT_DOMAINS.has(d.toLowerCase()))) return false;
      } else if (view === "FORMS_PENALTIES") {
        if (isSup) return false;
        if (!(item.forms && item.forms.length > 0) && !item.penalty_for_non_compliance) return false;
      } else {
        // Specific regulator
        if (item.regulator !== view) return false;
      }

      if (!matchesFinancialYear(item.effective_date || item.date, fy)) return false;

      if (!q) return true;
      const haystack = norm(
        [
          item.regulator,
          REGULATOR_LABELS[item.regulator],
          item.circular_number,
          item.title,
          item.what_changed,
          item.penalty_for_non_compliance ?? "",
          ...(item.forms ?? []),
          ...(item.affected_entities ?? []),
          ...(item.domains ?? []),
        ].join(" "),
      );
      return haystack.includes(q);
    });
  }, [items, view, fy, query, supersededSet]);

  const auditResults = useMemo(
    () => (auditText.trim() ? auditTextLocally(auditText, items, supersededSet) : []),
    [auditText, items, supersededSet],
  );

  const counts = useMemo(() => {
    const regCounts: Record<string, number> = {};
    for (const r of REGULATORS) regCounts[r] = 0;
    let active = 0;
    let superseded = 0;
    let vcAif = 0;
    let saas = 0;
    let formsPenalties = 0;

    for (const item of items) {
      regCounts[item.regulator] = (regCounts[item.regulator] ?? 0) + 1;
      const sup = isItemSuperseded(item);
      if (sup) {
        superseded += 1;
      } else {
        active += 1;
        if ((item.domains ?? []).some((d) => VC_AIF_DOMAINS.has(d.toLowerCase()))) vcAif += 1;
        if ((item.domains ?? []).some((d) => SAAS_EXPORT_DOMAINS.has(d.toLowerCase()))) saas += 1;
        if ((item.forms && item.forms.length > 0) || item.penalty_for_non_compliance) {
          formsPenalties += 1;
        }
      }
    }
    return { regCounts, active, superseded, vcAif, saas, formsPenalties };
  }, [items, supersededSet]);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a
            href="#top"
            className="brand"
            onClick={(e) => {
              e.preventDefault();
              setView("ALL_ACTIVE");
              setQuery("");
              setFy("ALL");
            }}
          >
            <span className="brand-name">LegalShegal</span>
            <span className="brand-tag">Indian Circulars, Decoded</span>
          </a>
          <div className="topbar-actions">
            <button className="btn" type="button" onClick={() => setDrawerOpen(true)}>
              Check a Notice / Email
            </button>
            <button
              className="btn no-print"
              type="button"
              onClick={() => {
                document.querySelectorAll("details").forEach((d) => d.setAttribute("open", "true"));
                window.print();
              }}
            >
              Print / Save PDF
            </button>
            <a
              className="btn btn-primary"
              href="https://github.com/shivambhotika/india-policy-diff"
              target="_blank"
              rel="noopener noreferrer"
            >
              MCP &amp; GitHub
            </a>
          </div>
        </div>
      </header>

      <div className="disclaimer-strip">
        <div className="disclaimer-strip-inner">
          <span>
            <strong>Independent Public Good — Not Legal or Tax Advice.</strong> Not affiliated with
            RBI, SEBI, CBDT, CBIC, MCA, EPFO, IRDAI, or TRAI. Always verify filings against the
            official govt PDF &amp; a qualified CA/CS/advocate.
          </span>
          <a
            href="https://github.com/shivambhotika/india-policy-diff/issues/new?template=rule-correction.yml"
            target="_blank"
            rel="noopener noreferrer"
          >
            Report a correction
          </a>
        </div>
      </div>

      <div className="layout">
        <aside className="sidebar">
          <div className="sidebar-group">
            <div className="sidebar-heading">Curated Desks</div>
            <div className="nav-list">
              <button
                type="button"
                className={`nav-item ${view === "ALL_ACTIVE" ? "active" : ""}`}
                onClick={() => setView("ALL_ACTIVE")}
              >
                <span>All Active Rules</span>
                <span className="nav-count">{counts.active}</span>
              </button>
              <button
                type="button"
                className={`nav-item ${view === "VC_AIF" ? "active" : ""}`}
                onClick={() => setView("VC_AIF")}
              >
                <span>VC / AIF &amp; Angels</span>
                <span className="nav-count">{counts.vcAif}</span>
              </button>
              <button
                type="button"
                className={`nav-item ${view === "SAAS_EXPORTS" ? "active" : ""}`}
                onClick={() => setView("SAAS_EXPORTS")}
              >
                <span>Global SaaS &amp; Exports</span>
                <span className="nav-count">{counts.saas}</span>
              </button>
              <button
                type="button"
                className={`nav-item ${view === "FORMS_PENALTIES" ? "active" : ""}`}
                onClick={() => setView("FORMS_PENALTIES")}
              >
                <span>Forms &amp; Penalties</span>
                <span className="nav-count">{counts.formsPenalties}</span>
              </button>
              <button
                type="button"
                className={`nav-item ${view === "SUPERSEDED" ? "active" : ""}`}
                onClick={() => setView("SUPERSEDED")}
              >
                <span>Superseded Archive</span>
                <span className="nav-count">{counts.superseded}</span>
              </button>
            </div>
          </div>

          <div className="sidebar-group">
            <div className="sidebar-heading">By Regulator</div>
            <div className="nav-list">
              {REGULATORS.map((reg) => (
                <button
                  key={reg}
                  type="button"
                  className={`nav-item ${view === reg ? "active" : ""}`}
                  onClick={() => setView(reg)}
                >
                  <span>{REGULATOR_LABELS[reg]}</span>
                  <span className="nav-count">{counts.regCounts[reg] ?? 0}</span>
                </button>
              ))}
            </div>
          </div>

          <div
            className="sidebar-group"
            style={{
              marginTop: "1.25rem",
              padding: "0.75rem 0.85rem",
              borderRadius: "8px",
              border: "1px solid var(--border)",
              background: "var(--surface)",
              fontSize: "0.78rem",
              lineHeight: 1.45,
              color: "var(--ink-secondary)",
            }}
          >
            <div
              style={{
                fontWeight: 600,
                color: "var(--ink)",
                marginBottom: "0.25rem",
                display: "flex",
                alignItems: "center",
                gap: "0.35rem",
              }}
            >
              <span aria-hidden="true">🔒</span> Zero Data Egress · CSCRF-Friendly
            </div>
            Static read-only site with no login, cookies, or cloud LLM. Citation checks run 100%
            locally in your browser, and the open-source MCP server runs locally/offline with your
            own approved LLM.
          </div>
        </aside>

        <main>
          <section className="hero">
            <h1>Before vs. After for Indian Regulation</h1>
            <p>
              Plain-English diffs, statutory penalties, form deadlines, and supersession chains
              across 8 Indian regulators — built for founders, CAs, VCs, and AI agents.
            </p>

            <div className="search-bar">
              <div className="search-input-wrap">
                <input
                  ref={searchRef}
                  className="search-input"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search forms, penalties, or topics (CSCRF, FC-GPR, INC-20A, MSME-1, 43B(h), e-invoice, AIF, NBFC)..."
                  aria-label="Search circulars"
                />
                <span className="kbd-hint">⌘K</span>
              </div>

              <select
                className="fy-select"
                value={fy}
                onChange={(e) => setFy(e.target.value)}
                aria-label="Filter by Indian Financial Year"
              >
                <option value="ALL">All Financial Years</option>
                <option value="2026-27">FY 2026-27</option>
                <option value="2025-26">FY 2025-26</option>
                <option value="2024-25">FY 2024-25</option>
                <option value="2023-24">FY 2023-24</option>
                <option value="OLDER">FY 2022-23 &amp; Earlier</option>
              </select>
            </div>
          </section>

          <div className="results-meta">
            <span>
              {loading
                ? "Loading circulars..."
                : `Showing ${filtered.length} of ${items.length} tracked circulars`}
            </span>
            <span>Zero PDFs hosted · SHA-256 provenance · 100% static</span>
          </div>

          {!loading && filtered.length === 0 && (
            <div className="card">
              <p style={{ margin: 0, color: "var(--muted)" }}>
                No circulars match this filter. Try clearing the search or switching to{" "}
                <button
                  type="button"
                  className="btn"
                  style={{ marginLeft: "0.4rem" }}
                  onClick={() => {
                    setQuery("");
                    setFy("ALL");
                    setView("ALL_ACTIVE");
                  }}
                >
                  All Active Rules
                </button>
              </p>
            </div>
          )}

          {filtered.map((item) => {
            const isSup = isItemSuperseded(item);
            const amendedBy = amendedByMap.get(compactRef(item.circular_number)) ?? [];
            const firstAction = item.changes[0]?.action_required;
            const waText = formatWhatsAppAdvisory(item, isSup);
            const citation = `${item.regulator} ${item.circular_number} (Effective ${item.effective_date}) — ${item.source_url}`;

            return (
              <article className="card" key={item.id}>
                <div className="card-badges">
                  <span className="badge badge-reg">{REGULATOR_LABELS[item.regulator]}</span>
                  {isSup ? (
                    <span className="badge badge-superseded">SUPERSEDED — DO NOT USE</span>
                  ) : amendedBy.length > 0 ? (
                    <span className="badge badge-amended">
                      ACTIVE · AMENDED BY {amendedBy[0]?.circular_number}
                    </span>
                  ) : (
                    <span className="badge badge-active">ACTIVE</span>
                  )}
                  {item.review_status === "community_verified" && (
                    <span className="badge badge-verified">Verified Summary</span>
                  )}
                  {item.review_status === "ai_extracted" && (
                    <span className="badge badge-ai">AI Extracted</span>
                  )}
                  <code className="circ-code">{item.circular_number}</code>
                  {(item.forms ?? []).map((form) => (
                    <span className="badge badge-form" key={form}>
                      Form: {form}
                    </span>
                  ))}
                </div>

                <h2 className="card-title">{item.title}</h2>
                <p className="card-summary">{item.what_changed}</p>

                {firstAction && (
                  <div className="callout callout-action">
                    <strong>Action Required:</strong> {firstAction}
                  </div>
                )}

                {item.penalty_for_non_compliance && (
                  <div className="callout callout-penalty">
                    <strong>Statutory Penalty / Consequence:</strong>{" "}
                    {item.penalty_for_non_compliance}
                  </div>
                )}

                {item.numeric_changes && item.numeric_changes.length > 0 && (
                  <table className="num-table">
                    <thead>
                      <tr>
                        <th>Metric / Threshold</th>
                        <th>Before</th>
                        <th>After</th>
                        <th>Unit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {item.numeric_changes.map((n, idx) => (
                        <tr key={`${item.id}-num-${idx}`}>
                          <td>{n.metric}</td>
                          <td className="num-val">{n.previous_value}</td>
                          <td className="num-val">
                            <strong>{n.new_value}</strong>
                          </td>
                          <td>{n.unit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                <div className="card-meta">
                  <span>
                    <strong>Published:</strong> {item.date}
                  </span>
                  <span>
                    <strong>Effective:</strong> {item.effective_date}
                  </span>
                  <span>
                    <strong>Applies To:</strong> {item.affected_entities.join(", ")}
                  </span>
                </div>

                <div className="card-actions">
                  <button
                    type="button"
                    className="btn btn-wa"
                    onClick={() => copyText(`wa:${item.id}`, waText)}
                  >
                    {copiedId === `wa:${item.id}`
                      ? "Copied Client Update!"
                      : "Copy for WhatsApp / Email"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => copyText(`cite:${item.id}`, citation)}
                  >
                    {copiedId === `cite:${item.id}` ? "Copied Citation!" : "Copy Citation"}
                  </button>
                  <a
                    className="btn"
                    href={item.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Official Govt PDF ↗
                  </a>
                  <a
                    className="btn"
                    href={`/api/v1/diffs/${item.id}.json`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    JSON
                  </a>
                </div>

                <details className="clause-details">
                  <summary>Clause-by-Clause Diff &amp; Provenance</summary>
                  {item.changes.map((c, idx) => (
                    <div className="clause-item" key={`${item.id}-clause-${idx}`}>
                      <strong>{c.clause}</strong>
                      <p style={{ margin: "0.25rem 0" }}>
                        <em>Old Rule:</em> {c.previous_rule}
                      </p>
                      <p style={{ margin: "0.25rem 0" }}>
                        <em>New Rule:</em> {c.new_rule}
                      </p>
                      <p style={{ margin: "0.25rem 0" }}>
                        <em>Impact:</em> {c.impact}
                      </p>
                    </div>
                  ))}
                  <p style={{ fontSize: "0.76rem", color: "var(--muted)", marginTop: "0.75rem" }}>
                    SHA-256: <code>{item.sha256.slice(0, 16)}…</code> · OCR: {item.ocr_confidence}
                    {item.superseded_circulars.length > 0 && (
                      <> · Supersedes: {item.superseded_circulars.join(", ")}</>
                    )}
                  </p>
                </details>
              </article>
            );
          })}

          <footer className="footer">
            <strong>For Developers, RSS Readers &amp; AI Agents (Zero-Cost Public API):</strong>
            <div className="footer-chips">
              <a className="chip" href="/llms.txt">
                llms.txt
              </a>
              <a className="chip" href="/llms-full.txt">
                llms-full.txt
              </a>
              <a className="chip" href="/api/v1/latest.json">
                /api/v1/latest.json
              </a>
              <a className="chip" href="/feed.xml">
                RSS: All
              </a>
              <a className="chip" href="/feeds/vc-aif.xml">
                RSS: VC / AIF
              </a>
              <a className="chip" href="/feeds/fintech.xml">
                RSS: FinTech
              </a>
              <a className="chip" href="/feeds/startups.xml">
                RSS: Startups
              </a>
              <a className="chip" href="/feeds/gst-tax.xml">
                RSS: GST &amp; Tax
              </a>
              <a
                className="chip"
                href="https://github.com/shivambhotika/india-policy-diff/blob/main/DISCLAIMER.md"
                target="_blank"
                rel="noopener noreferrer"
              >
                Disclaimer &amp; MIT License
              </a>
            </div>
            <p style={{ margin: 0 }}>
              LegalShegal is powered by open-source{" "}
              <a
                href="https://github.com/shivambhotika/india-policy-diff"
                target="_blank"
                rel="noopener noreferrer"
              >
                india-policy-diff
              </a>
              . Zero cookies, zero tracking, zero user data collected.
            </p>
          </footer>
        </main>
      </div>

      {drawerOpen && (
        <div
          className="drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <div className="drawer" role="dialog" aria-label="Notice and Email Citation Checker">
            <div className="drawer-header">
              <h2>Notice &amp; Email Citation Checker</h2>
              <button type="button" className="btn" onClick={() => setDrawerOpen(false)}>
                Close
              </button>
            </div>
            <p style={{ fontSize: "0.86rem", color: "var(--muted)", margin: "0 0 0.5rem" }}>
              Paste any tax notice, legal memo, or WhatsApp message from a consultant. Runs{" "}
              <strong>100% locally in your browser</strong> — your text never leaves your device.
            </p>
            <button
              type="button"
              className="btn"
              onClick={() => setAuditText(SAMPLE_NOTICE_TEXT)}
            >
              Try Sample Notice
            </button>
            <textarea
              value={auditText}
              onChange={(e) => setAuditText(e.target.value)}
              placeholder="Paste text mentioning circular numbers (e.g. RBI/2024-25/18, Notification No. 10/2023-Central Tax)..."
            />

            {auditText.trim() && auditResults.length === 0 && (
              <p style={{ fontSize: "0.85rem", color: "var(--muted)" }}>
                No standard Indian circular numbers detected yet.
              </p>
            )}

            {auditResults.map((entry) => (
              <div className="audit-row" key={entry.citation}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                  <code className="circ-code">{entry.citation}</code>
                  {entry.status === "VERIFIED_SUPERSEDED" && (
                    <span className="badge badge-superseded">SUPERSEDED</span>
                  )}
                  {entry.status === "VERIFIED_AMENDED" && (
                    <span className="badge badge-amended">PARTIALLY AMENDED</span>
                  )}
                  {entry.status === "VERIFIED_ACTIVE" && (
                    <span className="badge badge-active">VERIFIED ACTIVE</span>
                  )}
                  {entry.status === "NOT_FOUND_IN_INDEX" && (
                    <span className="badge badge-form">NOT IN INDEX</span>
                  )}
                </div>
                {entry.status === "VERIFIED_SUPERSEDED" && entry.supersededBy[0] && (
                  <p style={{ margin: "0.45rem 0 0", color: "var(--danger)" }}>
                    Replaced by <code>{entry.supersededBy[0].circular_number}</code> (effective{" "}
                    {entry.supersededBy[0].effective_date}). Do not rely on the older circular.
                  </p>
                )}
                {entry.status === "VERIFIED_AMENDED" && entry.amendedBy[0] && (
                  <p style={{ margin: "0.45rem 0 0", color: "var(--warn)" }}>
                    Active, but amended by <code>{entry.amendedBy[0].circular_number}</code>{" "}
                    (effective {entry.amendedBy[0].effective_date}).
                  </p>
                )}
                {entry.status === "VERIFIED_ACTIVE" && entry.match && (
                  <p style={{ margin: "0.45rem 0 0", color: "var(--ink-secondary)" }}>
                    {entry.match.title} (effective {entry.match.effective_date}) ·{" "}
                    <a href={entry.match.source_url} target="_blank" rel="noopener noreferrer">
                      Official PDF ↗
                    </a>
                  </p>
                )}
                {entry.status === "NOT_FOUND_IN_INDEX" && (
                  <p style={{ margin: "0.45rem 0 0", color: "var(--muted)" }}>
                    Not in the tracked index yet. Verify directly on the official regulator portal.
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
