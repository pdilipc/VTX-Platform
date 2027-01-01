# ADR 0018: Today page, shift handover and walk-throughs

Date: 1 Jan 2027. Status: accepted for the test version.

- **Today** follows the V3.1 prototype: tiles, Needs you, With others, Your tasks today, Handover. Every number is counted from stored records. The prototype's "missed check-ins yesterday" and "alerts in the last 12 h" need data VTX does not store yet, so those tiles show patients urgent or to review, and patients with overdue work.
- **Handover** passes open work to one named colleague who is on duty and may do it, with a note for each item. All of it moves or none of it does. Nothing moves by itself at the end of a shift.
- **Walk-throughs** ("Simulate workflow") run on the real care loop, not on a copy. Next signs in as the person who holds the step and sends the example answers through the same routes and checks as real work. The script is `packages/mod-01-mdt/src/walkthrough.ts`, and a test runs all three to the end.
- **No Back button.** Steps are stored and cannot be undone. Start again ends the open example, keeps it on record, and raises the signal as a new episode. The server refuses to end a loop that is not a made-up example.
- **Demo only.** The button and the two routes behind it exist only with demo sign-in, which is refused in production.
- **Not built yet.** The prototype's other walk-throughs: onboarding, the rehab decision, and the ward episode to discharge. They come with those screens.
