# Clarifications to SEBI CSCRF — AIF Investment Manager-Level Categorisation & Annual Corpus Thresholds

| Field | Value |
| --- | --- |
| **ID** | `sebi-2025-04-30-sebi-ho-itd-1-itd-csc-ext-p-cir-2025-60` |
| **Regulator** | SEBI |
| **Circular Number** | `SEBI/HO/ITD-1/ITD_CSC_EXT/P/CIR/2025/60` |
| **Date** | 2025-04-30 |
| **Effective Date** | 2025-04-30 |
| **OCR Confidence** | `high` |
| **SHA-256** | `d53cc1cca8b9bada67bdbe3df11df4686dcbcadb3bb3240959599a288661178d` |
| **Source URL** | https://www.sebi.gov.in/legal/circulars/apr-2025/clarifications-to-cybersecurity-and-cyber-resilience-framework-cscrf-for-sebi-regulated-entities-res-_93734.html |
| **Domains** | `vc/aif`, `sebi/aif`, `fintech/cybersecurity` |
| **Forms** | `CSCRF-Compliance-Report` |
| **Review Status** | `community_verified` |

## What Changed

Rationalized CSCRF entity categorisation criteria and confirmed that for Alternative Investment Funds (AIFs), CSCRF tiering is determined at the Investment Manager level (aggregating corpus across all managed AIFs and VCFs) and fixed annually at the start of each Financial Year based on previous-year data.

## Statutory Penalty / Non-Compliance Consequence

Misclassification into a lower CSCRF tier exposes the Investment Manager to SEBI inspection findings and Section 15HB monetary penalties for missed VAPT/SOC obligations.

## Detailed Rule Diff

### 1. Investment Manager-Level Aggregation & Annual FY Categorisation Lock
- **Previous rule:** Ambiguity existed over whether multi-fund VC firms had to classify each AIF scheme separately under CSCRF and how mid-year corpus fluctuations affected tier obligations.
- **New rule:** AIF categorisation is assessed at the Investment Manager level using the combined corpus of all managed AIFs/VCFs (Qualified RE: ≥ ₹10,000 Cr; Mid-size RE: > ₹3,000 Cr to < ₹10,000 Cr; Small-size / Self-Certification RE below thresholds), and an RE's category is locked for the full Financial Year based on prior-FY data.
- **Impact:** Prevents multi-fund Indian VCs from fragmenting compliance across individual fund vehicles while providing predictable full-FY tier stability for budgeting VAPT, cyber audits, and SaaS vendor compliance.
- **Action required:** Compute aggregate managed corpus across all AIF/VCF schemes as of March 31 each year to lock the Investment Manager's CSCRF tier for the new Financial Year.

## Numeric Threshold & Limit Changes

| Metric | Previous | New | Unit | Section | Effective |
| --- | --- | --- | --- | --- | --- |
| Qualified RE AIF Manager Corpus Threshold | Scheme-level ambiguity | 10000 | INR crore (combined corpus >= ₹10,000 Cr) | Categorisation Matrix | 2025-04-30 |
| Mid-Size RE AIF Manager Corpus Threshold | Scheme-level ambiguity | 3000-10000 | INR crore (> ₹3,000 Cr and < ₹10,000 Cr) | Categorisation Matrix | 2025-04-30 |

## Affected Entities

- Venture Capital Funds (Cat I/II/III AIFs)
- AIF Investment Managers
- Portfolio Managers
- Merchant Bankers
- Depository Participants

## Superseded Circulars

- None

## Partially Amended Circulars

- `SEBI/HO/ITD-1/ITD_CSC_EXT/P/CIR/2024/113`
