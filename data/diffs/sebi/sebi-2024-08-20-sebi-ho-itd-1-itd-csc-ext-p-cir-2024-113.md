# Cybersecurity and Cyber Resilience Framework (CSCRF) for SEBI Regulated Entities (REs) — Including AIFs & VCs

| Field | Value |
| --- | --- |
| **ID** | `sebi-2024-08-20-sebi-ho-itd-1-itd-csc-ext-p-cir-2024-113` |
| **Regulator** | SEBI |
| **Circular Number** | `SEBI/HO/ITD-1/ITD_CSC_EXT/P/CIR/2024/113` |
| **Date** | 2024-08-20 |
| **Effective Date** | 2025-01-01 |
| **OCR Confidence** | `high` |
| **SHA-256** | `8eb8854658d3eb74e043f1582c2118a539ce46e2ef36ed10075715d41dea1650` |
| **Source URL** | https://www.sebi.gov.in/legal/circulars/aug-2024/cybersecurity-and-cyber-resilience-framework-cscrf-for-sebi-regulated-entities-res-_85964.html |
| **Domains** | `vc/aif`, `sebi/aif`, `fintech/cybersecurity`, `saas/compliance`, `startups/fundraising` |
| **Forms** | `CSCRF-Compliance-Report`, `VAPT-Report`, `CERT-In-6Hr-Incident-Report`, `Cyber-Capability-Index` |
| **Review Status** | `community_verified` |

## What Changed

Introduced a unified, NIST- and CERT-In-aligned Cybersecurity and Cyber Resilience Framework (CSCRF) across all SEBI Regulated Entities — bringing Alternative Investment Funds (AIFs / Venture Capital Funds) under mandatory SEBI cybersecurity, third-party SaaS/cloud vendor governance, VAPT, SOC monitoring, and 6-hour CERT-In cyber incident reporting rules for the first time, while superseding older fragmented intermediary cybersecurity circulars.

## Statutory Penalty / Non-Compliance Consequence

Regulatory and enforcement action under Section 15HB of the SEBI Act, 1992 (monetary penalty up to ₹1 crore) plus supervisory restrictions or audit observations for non-compliant REs.

## Detailed Rule Diff

### 1. Unified CSCRF Governance, Third-Party SaaS/Cloud Vendor Risk, VAPT & SOC Mandate
- **Previous rule:** Fragmented cybersecurity circulars existed only for select intermediaries (MIIs, Stock Brokers, DPs, AMCs, KRAs); Category I/II/III AIFs and Venture Capital Funds had no uniform SEBI cybersecurity or SaaS vendor risk-assessment mandate.
- **New rule:** All SEBI REs (including AIFs) must comply with graded CSCRF controls based on size tier: board-approved cyber policy, third-party / SaaS / cloud vendor security due diligence (data governance, encryption, RBAC/MFA, audit logs, termination/data-deletion clauses, Indian data residency where applicable), periodic VAPT by CERT-In empanelled auditors, Market-SOC / SOC onboarding, Software Bill of Materials (SBOM) for critical systems, and 6-hour cyber incident reporting.
- **Impact:** Directly blocks Indian VCs/AIFs from adopting third-party SaaS or AI tools whose public privacy/security policies fail CSCRF vendor checks, unless the tool runs locally with zero data egress or offers a CSCRF-compliant enterprise deployment.
- **Action required:** Classify the AIF Investment Manager into the applicable CSCRF tier, audit all third-party SaaS/AI tools against CSCRF vendor controls, schedule CERT-In empanelled VAPT, and verify 6-hour incident reporting SOPs.

## Numeric Threshold & Limit Changes

| Metric | Previous | New | Unit | Section | Effective |
| --- | --- | --- | --- | --- | --- |
| Cyber Incident Reporting Window | Best-effort / fragmented | 6 | hours (to CERT-In & SEBI) | Incident Response | 2025-01-01 |
| RE Compliance Tiers | Ad-hoc by intermediary type | 5 | graded tiers (MII, Qualified, Mid-size, Small-size, Self-Certification) | Categorisation | 2025-01-01 |

## Affected Entities

- Venture Capital Funds (Cat I/II/III AIFs)
- Investment Managers
- Stock Brokers
- Depository Participants
- Portfolio Managers
- Mutual Funds / AMCs
- SaaS Vendors serving SEBI REs
- CISOs & IT Teams

## Superseded Circulars

- `SEBI/HO/MIRSD/CIR/PB/2018/147`

## Notes

Subsequently clarified and amended by SEBI circulars CIR/2024/184 (forbearance), CIR/2025/60 (AIF Manager-level categorisation), and CIR/2025/119 (Principle of Exclusivity, Principle of Equivalence, Market-SOC exemption, and Aug 31, 2025 adoption deadline).
