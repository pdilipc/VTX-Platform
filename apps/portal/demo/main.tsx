/** The whole VTX portal as a hosted demo. Same screens as the staff portal; its API runs in the page. */
import "./globals";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "../src/App";
import { startDemo } from "./server";

const root = createRoot(document.getElementById("root")!);
const Waiting = () => (
  <main className="mx-auto max-w-xl space-y-3 p-6" role="status">
    <h1 className="text-2xl font-semibold">VTX is already open in another tab</h1>
    <p>Your saved work is safe. Only one tab can use it at a time.</p>
    <p>Go back to that tab, or close it. This page then opens by itself.</p>
  </main>
);
const NotKept = () => <p role="alert" className="border-b border-line px-4 py-3 text-sm"><b>! Nothing will be saved.</b> VTX could not open the saved work in this browser, so this is a fresh demo. Use a normal window, not a private one, and refresh the page.</p>;

startDemo(() => root.render(<Waiting />)).then(({ kept }) => root.render(<>{!kept && <NotKept />}<App /></>), (e: Error) => {
  console.error(e);
  root.render(<p style={{ padding: 24 }}>VTX could not open in this browser. Please use an up-to-date Chrome, Edge, Firefox or Safari.</p>);
});
