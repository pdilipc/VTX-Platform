/** The whole VTX portal as a hosted demo. Same screens as the staff portal; its API runs in the page. */
import "./globals";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "../src/App";
import { startDemo } from "./server";

const root = createRoot(document.getElementById("root")!);
startDemo().then(() => root.render(<App />), (e: Error) => {
  console.error(e);
  root.render(<p style={{ padding: 24 }}>VTX could not open in this browser. Please use an up-to-date Chrome, Edge, Firefox or Safari.</p>);
});
