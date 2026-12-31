/** Stand-alone page with only the pathway configurator, for sharing a preview without the API. */
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@vtx/ui/tokens.css";
import { Pathways } from "../src/pathways";

createRoot(document.getElementById("root")!).render(<Pathways />);
