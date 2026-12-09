# 30-Day Time Limit for Reporting e-Invoices on IRP for Taxpayers with AATO >= INR 10 Crore

| Field | Value |
| --- | --- |
| **ID** | `cbic-2024-11-05-gstn-advisory-30-day-e-invoice-reporting-limit` |
| **Regulator** | CBIC |
| **Circular Number** | `GSTN Advisory — 30-Day e-Invoice Reporting Limit` |
| **Date** | 2024-11-05 |
| **Effective Date** | 2025-04-01 |
| **OCR Confidence** | `high` |
| **SHA-256** | `e2ef343265864c8f1c5404e958fcc5350a78e1f20009a7332af0b9bb58d9382a` |
| **Source URL** | https://www.gst.gov.in/newsandupdates/read/548 |
| **Domains** | `gst/einvoice`, `tax/indirect` |

## What Changed

Extended the mandatory 30-day IRP reporting window for e-Invoices (previously applicable only to INR 100 Crore+ taxpayers) to all GST taxpayers with Aggregate Annual Turnover (AATO) of INR 10 Crore and above starting 2025-04-01.

## Detailed Rule Diff

### 1. IRP Validation Rule - 30-Day Invoice Age Cap
- **Previous rule:** The 30-day reporting cap on IRP applied only to businesses with AATO >= INR 100 Crore; INR 10–100 Crore taxpayers had no hard age limit.
- **New rule:** Effective 2025-04-01, IRP portals reject any e-Invoice, credit note, or debit note dated more than 30 days prior to reporting for taxpayers with AATO >= INR 10 Crore.
- **Impact:** Late-reported B2B invoices cannot get an IRN, risking ITC denial for buyers and Section 122 penalties.
- **Action required:** Configure real-time or daily automated IRP invoice generation in ERP/billing systems for all entities with turnover >= INR 10 Crore.

## Numeric Threshold & Limit Changes

| Metric | Previous | New | Unit | Section | Effective |
| --- | --- | --- | --- | --- | --- |
| 30-Day e-Invoice IRP Applicability Threshold | 100 | 10 | INR Crore | IRP Validation Rule | 2025-04-01 |
| Maximum Delay to Report e-Invoice on IRP | Unlimited | 30 | days | IRP Validation Rule | 2025-04-01 |

## Affected Entities

- GST Taxpayers (AATO >= 10 Crore)
- ERP & Billing Teams
- Chartered Accountants

## Superseded Circulars

- None
