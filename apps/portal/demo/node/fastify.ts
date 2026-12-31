/**
 * Runs the API's own routes inside the page. It does what those routes use from Fastify and no more:
 * path parameters, body and query checks with Fastify's settings, cookies and the error handler.
 */
import Ajv from "ajv";

interface Schema { body?: object; querystring?: object }
type Handler = (req: Record<string, unknown>, reply: Reply) => unknown;
class Reply {
  status = 200; payload: unknown;
  constructor(private readonly jar: Map<string, string>) {}
  code(n: number) { this.status = n; return this; }
  send(v: unknown) { this.payload = v; return this; }
  setCookie(name: string, value: string) { this.jar.set(name, value); return this; }
  clearCookie(name: string) { this.jar.delete(name); return this; }
}

export default function fastify() {
  const ajv = new Ajv({ logger: false,  coerceTypes: "array", useDefaults: true, removeAdditional: true, allErrors: false, strict: false });
  const jar = new Map<string, string>();
  const routes: { method: string; parts: string[]; check: { body?: ReturnType<Ajv["compile"]>; querystring?: ReturnType<Ajv["compile"]> }; handler: Handler }[] = [];
  let onError: (e: unknown, req: unknown, reply: Reply) => unknown = (e) => { throw e; };
  const add = (method: string) => (path: string, options: { schema?: Schema } | Handler, handler?: Handler) => {
    const schema = typeof options === "function" ? {} : options.schema ?? {};
    routes.push({ method, parts: path.split("/"), handler: (handler ?? options) as Handler, check: { ...(schema.body ? { body: ajv.compile(schema.body) } : {}), ...(schema.querystring ? { querystring: ajv.compile(schema.querystring) } : {}) } });
  };
  /** A fixed path wins over one with a parameter, as in Fastify. */
  const find = (method: string, parts: string[]) => routes
    .filter((r) => r.method === method && r.parts.length === parts.length && r.parts.every((p, i) => p.startsWith(":") || p === parts[i]))
    .sort((a, b) => a.parts.filter((p) => p.startsWith(":")).length - b.parts.filter((p) => p.startsWith(":")).length)[0];
  return {
    get: add("GET"), post: add("POST"), put: add("PUT"), patch: add("PATCH"), delete: add("DELETE"),
    register: async (plugin: (app: unknown, o: unknown) => unknown, o?: unknown) => { await plugin(null, o); },
    addHook: () => undefined, // only used to stop timers when the server closes
    setErrorHandler: (f: typeof onError) => { onError = f; },
    async answer(method: string, url: string, body: unknown): Promise<{ status: number; payload: unknown }> {
      const u = new URL(url, "http://demo");
      const parts = u.pathname.split("/");
      const route = find(method, parts);
      if (!route) return { status: 404, payload: { error: "NOT_FOUND", message: "This does not exist." } };
      const req = {
        body, query: Object.fromEntries(u.searchParams), cookies: Object.fromEntries(jar), headers: {},
        params: Object.fromEntries(route.parts.flatMap((p, i) => (p.startsWith(":") ? [[p.slice(1), decodeURIComponent(parts[i]!)]] : []))),
      };
      const reply = new Reply(jar);
      try {
        for (const [part, name] of [["body", "body"], ["querystring", "query"]] as const) {
          const check = route.check[part];
          if (check && !check(req[name])) throw Object.assign(new Error(`${part}${check.errors![0]!.instancePath} ${check.errors![0]!.message}`), { statusCode: 400 });
        }
        const out = await route.handler(req, reply);
        if (out !== reply && out !== undefined) reply.payload = out;
      } catch (e) { await onError(e, req, reply); }
      return { status: reply.status, payload: reply.payload };
    },
  };
}
