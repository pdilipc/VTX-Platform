# ADR 0013: Sign-in screen and demo roles

Status: accepted for development, 1 Jan 2027

- The sign-in screen lists the roles from the V3.1 MDT prototype (`apps/portal/src/signin/roles.ts`). That list only describes roles. Permissions come from the account on the server (`DEV_STAFF`, `rbac.ts`).
- A role can sign in only when it has screens. The others say "Screens not built yet" or "Planned role", so a gap is not mistaken for a fault. When a module adds the screens, give the role an account in `DEV_STAFF`, a place in the demo team, and the state `READY`.
- Healthcare assistants and community nurses sign in here and see their own visits only (Vidhya, 1 Jan 2027, changing the first version of this ADR). HAZ-VTX-009 is about staff on the public patient links, and that control is unchanged. They have one permission, `task:own`. Role queues, the MDT, plans, the team directory and governance refuse them, and the directory can give their sign-in visiting roles only.
- Readings are still recorded in the VTX HCA app, which checks the barcode. VTX-FRD-004 section 2.1 lists visiting staff on the app only, so it needs updating.
- Live staff sign-in will use Keycloak (Vidhya, 1 Jan 2027), with NHS Care Identity connected through it. VTX keeps its own roles and permissions. Not built yet.
- People with work of their own start on Today. Officers, authors and administrators start on their own first page.
- The Care Coordinator was "planned" in the prototype. It is ready here. The Pathway Author is new: the person who signs a rule must not be its author.
- The password box is filled in and checks nothing, and the screen says so. Production still refuses this sign-in until staff single sign-on exists.
- Earlier test accounts keep their user ids. They are under "Other test accounts".
