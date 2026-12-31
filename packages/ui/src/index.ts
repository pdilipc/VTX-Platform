/** Verada plum palette (decision D3). */
export const plum = {
  900: "#4A1030", // primary dark: headers, nav
  600: "#C2185B", // primary action
  300: "#F48FB1", // accent, focus ring
  50: "#FDF3F7",  // tinted surface
  25: "#F7F2F5",  // page background
} as const;

/** Clinical status colours are reserved for alert tiers and always shown with an icon and label. */
export const status = {
  red: "#B3261E",
  amber: "#B26A00",
  green: "#2E7D32",
  hold: "#5F6368",
} as const;
