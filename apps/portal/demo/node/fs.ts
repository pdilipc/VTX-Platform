/** The rule files the API reads at start-up, built into the page. */
const files = import.meta.glob("../../../../rules/{released,drafts}/*.json", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const byPath = new Map(Object.entries(files).map(([p, text]) => [p.replace(/^.*\/rules\//, "rules/"), text]));
export const readdirSync = (dir: string) => [...byPath.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1));
export function readFileSync(path: string): string {
  const text = byPath.get(path);
  if (text === undefined) throw new Error(`${path} is not in the demo.`);
  return text;
}
const none = () => { throw new Error("Not available in the demo."); };
export const existsSync = () => false;
export { none as mkdirSync, none as rmSync, none as writeFileSync, none as mkdir, none as writeFile };
