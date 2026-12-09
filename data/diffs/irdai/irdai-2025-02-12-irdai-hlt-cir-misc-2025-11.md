# Master Circular on Health Insurance Cashless Claim Turnaround Timelines

| Field | Value |
| --- | --- |
| **ID** | `irdai-2025-02-12-irdai-hlt-cir-misc-2025-11` |
| **Regulator** | IRDAI |
| **Circular Number** | `IRDAI/HLT/CIR/MISC/2025/11` |
| **Date** | 2025-02-12 |
| **Effective Date** | 2025-03-01 |
| **OCR Confidence** | `high` |
| **SHA-256** | `63039b30c8e36bf6d6a1c4bb2725472c0927a8659f640f2b794b76be95839c3f` |
| **Source URL** | https://irdai.gov.in/documents/37343/0/Health_Cashless_TAT_2025.pdf |

## What Changed

Mandated health insurers to decide on cashless pre-authorization requests within 1 hour and final discharge authorization within 3 hours of receiving hospital discharge papers, with mandatory 100% cashless claim settlement readiness.

## Detailed Rule Diff

### 1. Chapter II - Cashless Authorization Service Level Timelines
- **Previous rule:** Insurers had up to 6 hours for discharge authorization and non-uniform pre-authorization SLAs across TPAs.
- **New rule:** Insurers must approve or query pre-authorization within 1 hour and final discharge within 3 hours; any additional hospital charges due to insurer delay must be borne by the insurer.
- **Impact:** Faster hospital discharge for policyholders and stricter automated claims-processing SLAs for insurers and TPAs.
- **Action required:** Upgrade hospital-insurer NHCX/API claim workflows to meet 1-hour and 3-hour SLAs before 2025-03-01.

## Numeric Threshold & Limit Changes

| Metric | Previous | New | Unit | Section | Effective |
| --- | --- | --- | --- | --- | --- |
| Cashless Pre-Authorization Decision TAT | Unstandardized | 1 | hours | Chapter II | 2025-03-01 |
| Cashless Final Discharge Authorization TAT | 6 | 3 | hours | Chapter II | 2025-03-01 |

## Affected Entities

- General Insurers
- Standalone Health Insurers (SAHI)
- Third Party Administrators (TPAs)
- Empanelled Hospitals

## Superseded Circulars

- `IRDAI/HLT/REG/CIR/2020/148`
