# ADR 0026: Switch role and numbered workflows, as in the prototype

Date: 1 January 2027. Status: accepted for the demo.

## Decision
- **Switch role** signs in as another demo account from any page. The page stays open when the new person may see it. The button is there only when the server allows demo sign-in.
- **Simulate workflow** lists the prototype's workflows: alert management, the rehab lead's decision, and the ward episode. Each is a part of the walk-through in `walkthrough.ts`. Steps before it are done first, through the same rules and by the person who holds each one.
- **Back plays a new example up to the step before.** A care record cannot be taken back, so nothing is undone. The earlier example is ended and kept.
- The bar shows the prototype's story time. The record keeps the real time.
- **The escalation plan page shows three layers:** the pathway standard from the ward rule, the safety limits signed with that rule, and the patient's own numbers.
- Margaret S.'s example plan is set by Dr K. Rao, her ward doctor. A browser that has the older example gets version 2, and version 1 is kept.

## Not done
- Onboarding, the prototype's first workflow.
- A pathway lead does not approve clinical content yet, and a plan has one signature. Both wait for the product owner.
