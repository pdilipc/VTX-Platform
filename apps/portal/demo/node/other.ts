/** Server-only modules that are imported but never called in the demo. */
export const join = (...parts: string[]) => parts.join("/");
export const resolve = join;
export const devNull = "";
export const promisify = <T,>(f: T) => f;
const none = () => { throw new Error("Not available in the demo."); };
export { none as execFile, none as execFileSync };
export default { Pool: none };
