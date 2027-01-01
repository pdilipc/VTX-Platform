# ADR 0009: Portal design

Date: 31 December 2026. Applies to every module. Decided by Vidhya after seeing a first version in full magenta: "clear and plain like Huma and OTH".

1. **Plain.** White page, white side menu, dark grey text, thin grey lines. No gradients, shadows, glass, tinted backgrounds or decorative icons.
2. **Dark Verada magenta (#4A1030) only for** the main action, links, the current page and focus. One main action per screen, or per row in a list.
3. **One font:** Inter, bundled, so no page calls a font service.
4. **Show less.** A list has only what a person needs to pick the right row. Hashes, hazards and change notes belong on the detail screen.
5. **Clinical status is separate from brand.** Magenta is close to red, so red, amber, green and hold always carry a word or an icon.
6. **Features still come from the VTX UI mockups v1.4,** without their colours, badges or density. No "DCB0129 compliant" badge, because that is not yet true.
7. **Where to change it.** Values are in `packages/ui/src/tokens.css` and repeated in the `@theme` block of `apps/portal/src/styles.css`. Screens use the shared names (`plum-600`, `line`, `soft`) and the parts in `ui.tsx`.
8. Add a screen in the `routes` array in `App.tsx`, with a `section`.
9. The logo is `apps/portal/src/assets/verada-logo.png`. It needs a white background.
10. Vidhya chose #4A1030 on 1 January 2027. It is the button colour of the V3.1 MDT prototype, and it replaces #AE0070 everywhere. Hover is #300A1F, a selected row is #F7EEF3.
