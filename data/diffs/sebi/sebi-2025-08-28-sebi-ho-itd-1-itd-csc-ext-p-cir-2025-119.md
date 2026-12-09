# Technical Clarifications to SEBI CSCRF — Principle of Exclusivity, Equivalence, Market-SOC Exemption & Final Adoption Deadline

| Field | Value |
| --- | --- |
| **ID** | `sebi-2025-08-28-sebi-ho-itd-1-itd-csc-ext-p-cir-2025-119` |
| **Regulator** | SEBI |
| **Circular Number** | `SEBI/HO/ITD-1/ITD_CSC_EXT/P/CIR/2025/119` |
| **Date** | 2025-08-28 |
| **Effective Date** | 2025-08-31 |
| **OCR Confidence** | `high` |
| **SHA-256** | `b88eed40302130f7acc27f8b5745377e5226da8467547e3efefa7df9d5aeb18d` |
| **Source URL** | https://www.sebi.gov.in/legal/circulars/aug-2025/technical-clarifications-to-cybersecurity-and-cyber-resilience-framework-cscrf-for-sebi-regulated-entities-res-_96329.html |
| **Domains** | `vc/aif`, `sebi/aif`, `fintech/cybersecurity`, `saas/compliance` |
| **Forms** | `CSCRF-Compliance-Report`, `VAPT-Report`, `Market-SOC-Onboarding` |
| **Review Status** | `community_verified` |

## What Changed

Issued key technical clarifications to SEBI CSCRF introducing the 'Principle of Exclusivity' (scoping CSCRF strictly to systems used for SEBI-regulated activities), the 'Principle of Equivalence' (recognizing equivalent RBI/other-regulator cyber frameworks), exempting Self-Certification REs with fewer than 100 clients from mandatory Market-SOC onboarding, and aligning broad adoption with the August 31, 2025 final deadline.

## Statutory Penalty / Non-Compliance Consequence

Full SEBI supervisory and enforcement action under Section 15HB of the SEBI Act, 1992 applies post the August 31, 2025 broad CSCRF compliance deadline.

## Detailed Rule Diff

### 1. Principle of Exclusivity, Principle of Equivalence & Small AIF Market-SOC Relief
- **Previous rule:** Broad reading of CSCRF risked pulling non-SEBI corporate systems into full CSCRF scope, forced dual cyber compliance on RBI+SEBI regulated groups, and required even small boutique AIFs to onboard Market-SOC.
- **New rule:** Under the Principle of Exclusivity, CSCRF applies only to IT systems/infrastructure used for SEBI-regulated functions (properly segmented from non-regulated systems); under the Principle of Equivalence, compliance with equivalent RBI/sectoral frameworks is recognized; Self-Certification REs with fewer than 100 clients are exempt from mandatory Market-SOC onboarding.
- **Impact:** Major relief for boutique Indian VC/Angel funds (< 100 LPs/clients) and multi-entity groups, while confirming that any SaaS/AI tool touching SEBI-regulated fund/LP data must still pass CSCRF third-party controls unless isolated or run locally with zero data egress.
- **Action required:** Document network/system segmentation under the Principle of Exclusivity, confirm whether the AIF qualifies for the < 100-client Market-SOC exemption, and enforce CSCRF vendor sign-off for all tools handling regulated fund data.

## Numeric Threshold & Limit Changes

| Metric | Previous | New | Unit | Section | Effective |
| --- | --- | --- | --- | --- | --- |
| Broad CSCRF Adoption Deadline | 2025-03-31 / 2025-06-30 | 2025-08-31 | final adoption date | Timeline | 2025-08-31 |
| Market-SOC Exemption Client Cap (Self-Certification REs) | Mandatory Market-SOC for all tiers | < 100 | clients (exempt from Market-SOC) | SOC Requirements | 2025-08-31 |

## Affected Entities

- Venture Capital Funds (Cat I/II/III AIFs)
- AIF Investment Managers
- Stock Brokers
- Portfolio Managers
- Multi-Regulated Financial Groups
- SaaS & AI Vendors serving SEBI REs

## Superseded Circulars

- None

## Partially Amended Circulars

- `SEBI/HO/ITD-1/ITD_CSC_EXT/P/CIR/2024/113`
