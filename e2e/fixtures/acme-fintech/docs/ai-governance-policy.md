# Acme Fintech AI Governance Policy

Version: 1.0
Effective date: 2026-07-21
Owner: Chief AI Ethics Officer

## 1. Purpose and scope

This policy defines the human oversight processes, accountability structure, and key performance indicators (KPIs) for AI systems developed or operated by Acme Fintech. It applies to all high-risk and limited-risk AI systems that affect customers, employees, or third parties, including the credit-decision assistant.

## 2. Accountability and roles

- **Board of Directors**: approves the AI strategy and receives quarterly risk reports.
- **Chief AI Ethics Officer (CAIEO)**: designated accountable owner for each AI system; empowered to suspend deployment.
- **AI Risk Committee**: cross-functional group (legal, compliance, engineering, product, data science) reviewing new AI use cases before production.
- **System owners**: named individuals responsible for day-to-day operation, monitoring, and incident escalation.

## 3. Human oversight processes

### 3.1 Decision rights
- High-risk automated decisions (e.g., credit scoring, fraud blocking) require human review before finalizing any adverse action.
- The system must surface explainable reasons for every recommendation to the reviewer.
- Human reviewers can override the AI output and log the rationale.

### 3.2 KPIs
- **Human review rate**: 100 % of adverse decisions reviewed within 4 hours.
- **Override rate**: tracked monthly; spikes trigger a model review.
- **Mean time to suspend**: target < 15 minutes from anomaly detection to system suspension.
- **Audit finding closure**: 100 % of critical findings closed within 30 days.

### 3.3 Escalation and fallback
- Any AI system that falls below defined accuracy, fairness, or safety thresholds is automatically escalated to the CAIEO and may be suspended.
- Fallback procedures route decisions to a human-led process until the issue is resolved.

## 4. Training and awareness

All staff involved in AI design, operation, or review complete annual AI ethics training covering SDAIA principles, PDPL obligations, and this policy.

## 5. Review

This policy is reviewed at least annually and after any serious AI incident.
