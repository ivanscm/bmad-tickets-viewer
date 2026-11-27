---
id: 1
type: story
title: "Pricing contract"
parent: epic-pricing-rules
covers: [P1]
after: []
assignee: ""
refined: true
hitl: false
risk: low
---

# Pricing contract

## Description

One pricing function prices a cart; cart and payment call it instead of computing totals themselves.

## Acceptance Criteria

1. **Cart totals its lines**
   **Given** a cart with two priced lines
   **When** the shopper views the cart
   **Then** the total equals the sum of the line prices
