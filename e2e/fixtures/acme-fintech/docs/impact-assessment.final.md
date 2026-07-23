# AI Impact Assessment — Credit-Decision Assistant

Document reference: ACME-IA-001
Version: 1.0
Effective date: 2026-07-21
Accountable owner: Chief AI Ethics Officer
Review cycle: annual and on material change

## 1. System description and purpose

The credit-decision assistant provides recommendations on consumer credit applications. It is a limited-risk AI system that supports, but does not replace, human credit officers. Final adverse decisions require human approval.

## 2. Stakeholders and affected parties

- Primary data subjects: credit applicants (Saudi residents and citizens).
- Secondary parties: guarantors, family members named in applications, customer-facing staff.
- Third-party reliance: credit bureau partners and regulatory reviewers.

## 3. Human rights and cultural values analysis

### 3.1 Rights potentially affected
- **Non-discrimination and equality**: risk of disparate impact on protected groups; mitigated through bias testing and demographic parity monitoring.
- **Privacy and data protection**: processing of national ID, income, and credit history is limited to lawful purposes under PDPL; consent and purpose-limitation controls are documented.
- **Due process and fair treatment**: adverse decisions are explainable and subject to human review and appeal.
- **Economic opportunity**: over-rejection could unfairly restrict access to credit; monitored through rejection-rate analytics by segment.

### 3.2 Saudi cultural values
- The system respects Islamic finance principles by not scoring products or data elements that conflict with Sharia-compliant offerings.
- Local language (Arabic) support and culturally appropriate communication are built into user-facing outputs.

## 4. Potential negative effects and mitigation

| Negative effect | Likelihood | Severity | Mitigation | Owner |
|---|---|---|---|---|
| Unfair rejection of eligible applicants | Medium | High | Bias testing, demographic parity KPIs, human review of adverse decisions | Data Science |
| Inaccurate income assessment | Medium | Medium | Input validation, outlier detection, periodic model recalibration | Engineering |
| Privacy breach | Low | High | Encryption, access controls, PDPL breach-response procedure | Security |
| Over-reliance on automation | Medium | Medium | Mandatory human checkpoint for adverse actions; override logging | Operations |

## 5. Redress and escalation

Applicants may request a human review of any adverse decision. The CAIEO can suspend the system within 15 minutes if a serious issue is detected. A quarterly review evaluates appeal outcomes and updates mitigation measures.

## 6. Sign-off

- Chief AI Ethics Officer
- Data Protection Officer
- Head of Credit Risk
