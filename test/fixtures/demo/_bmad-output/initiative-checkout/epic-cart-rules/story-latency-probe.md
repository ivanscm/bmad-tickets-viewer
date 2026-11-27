---
id: 3
type: spike
title: "Discount engine latency probe"
parent: epic-cart-rules
covers: [C1]
after: ["epic-pricing-rules"]
assignee: ""
refined: false
hitl: true
risk: low
---

# Discount engine latency probe

## Description

Measures the discount engine's latency on a production-shaped cart; the epics wait on the answer.

## Acceptance Criteria

`Verify:` a report with p50/p95 latency and a recommendation lands in the epic's Notes.

## Notes

- Unknown: which production cart shape to measure — settle with the user before this starts.
