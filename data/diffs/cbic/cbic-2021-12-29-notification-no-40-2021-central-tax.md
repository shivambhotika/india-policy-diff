# Mandatory 100% GSTR-2B Matching for Input Tax Credit under Rule 36(4)

| Field | Value |
| --- | --- |
| **ID** | `cbic-2021-12-29-notification-no-40-2021-central-tax` |
| **Regulator** | CBIC |
| **Circular Number** | `Notification No. 40/2021-Central Tax` |
| **Date** | 2021-12-29 |
| **Effective Date** | 2022-01-01 |
| **OCR Confidence** | `high` |
| **SHA-256** | `3f71dfc7723ab17ebc58b22d4d4596c3565071d89211426385649e32b278dce3` |
| **Source URL** | https://taxinformation.cbic.gov.in/view-pdf/1003084/ENG/Notifications/notfctn-40-central-tax-english-2021.pdf |
| **Domains** | `gst/itc`, `gst/gstr-2b`, `tax/indirect` |

## What Changed

Eliminated the 5% provisional Input Tax Credit (ITC) buffer under Rule 36(4) of CGST Rules, mandating that taxpayers can claim ITC in GSTR-3B strictly to the extent supplier invoices appear in auto-drafted GSTR-2B.

## Detailed Rule Diff

### 1. Rule 36(4) & Section 16(2)(aa) - Strict GSTR-2B ITC Restriction
- **Previous rule:** Recipients could claim up to 5% extra provisional ITC over invoices reflected in GSTR-2A/2B.
- **New rule:** Effective 2022-01-01, provisional ITC allowance is 0%; only invoices furnished by suppliers in GSTR-1/IFF and communicated in recipient's GSTR-2B are eligible for ITC.
- **Impact:** Forces strict vendor GST compliance checks before releasing vendor GST payments.
- **Action required:** Automate monthly GSTR-2B vs. purchase register reconciliation and hold GST portion of non-compliant vendor invoices.

## Numeric Threshold & Limit Changes

| Metric | Previous | New | Unit | Section | Effective |
| --- | --- | --- | --- | --- | --- |
| Provisional Unmatched ITC Buffer (Rule 36(4)) | 5 | 0 | % | Rule 36(4) | 2022-01-01 |

## Affected Entities

- GST Registered Taxpayers
- Chartered Accountants
- Accounts Payable Teams
- ERP Vendors

## Superseded Circulars

- None
