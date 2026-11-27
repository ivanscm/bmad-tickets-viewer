---
type: initiative
title: "Shoppers check out"
parent: none
covers: [P1, C1]
after: []
assignee: ""
risk: medium
status: in-progress
---

# Shoppers check out

## Description

A shopper can buy what is in the cart: pricing rules apply, discount codes work, and the total reaches payment.

## Outcome

For the storefront team, checkout completes end to end, shown by the order record matching the cart.

## Requirements

- P1 — Pricing rules price every cart line.
- C1 — Cart and totals behave across quantity changes.

## Done when

- A shopper with items pays the displayed total.
- An invalid discount code refuses with its reason.

## Boundaries

- Touch point: payment — the total sent to payment; owner: epic-cart-rules
