import { createResponder, discoveryPath, metadataPath, parseOptions, type Host } from "poppy-core";
import type { PoppyConfig } from "./config.js";
import { parseConfig } from "./validate.js";

export type { PoppyConfig } from "./config.js";

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  "Cloudflare-CDN-Cache-Control": "no-store",
  "Netlify-CDN-Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

/** Append after wildcard headers in next.config to override existing CDN cache rules. */
export function poppyHeaders({
  manageOAuthRoute = true,
}: Pick<PoppyConfig, "manageOAuthRoute"> = {}) {
  const paths = manageOAuthRoute ? [discoveryPath, metadataPath] : [discoveryPath];
  return paths.map((source) => ({
    source,
    headers: Object.entries(headers).map(([key, value]) => ({ key, value })),
  }));
}

export interface PoppyHandlers {
  /** App Route Handler for /.well-known/poppy.json. */
  poppy(request: Request): Response;
  /** App Route Handler for /.well-known/oauth-protected-resource. */
  oauth(request: Request): Response;
  /** Next.js Proxy or Middleware. Returns undefined for paths owned by the app. */
  proxy(request: Request & { nextUrl?: { pathname: string } | undefined }): Response | undefined;
}

/** Bind GET and HEAD to App Router files, or call proxy before locale/auth fallbacks.
 * @param config Public declarations and deployment policy, checked once at startup.
 */
export function createPoppyHandlers(config: PoppyConfig): PoppyHandlers {
  const parsed = parseConfig(config);
  const primary = config.organization.domain.toLowerCase();
  const organization = { ...parsed.organization, domain: primary };
  function compile(hosts: readonly Host[]) {
    return new Map(
      hosts.map((domain) => {
        const document =
          domain === primary
            ? parsed.document
            : { ...parsed.document, supported_versions: undefined };
        return [
          String(domain),
          createResponder({
            ...parsed,
            document,
            enabled: true,
            resources: [{ domain, paths: [] }],
          }).respond,
        ];
      }),
    );
  }
  const defaults = compile(parsed.hosts);
  let override: string | undefined;
  let handlers = defaults;

  function serve(request: Request, path: string) {
    const env = globalThis.process?.env;
    const enabled =
      env?.POPPY_ENABLED === undefined ? parsed.enabled : env.POPPY_ENABLED === "true";
    if (env?.POPPY_HOSTS !== override) {
      override = env?.POPPY_HOSTS;
      try {
        const hosts = override?.split(",").map((item) => item.trim());
        handlers = hosts ? compile(parseOptions({ organization, hosts }).hosts) : defaults;
      } catch {
        handlers = new Map();
      }
    }
    const host = request.headers
      .get("host")
      ?.toLowerCase()
      .replace(/^([^:]+):443$/, "$1");
    const result =
      enabled && host
        ? handlers.get(host)?.({
            path,
            host,
            method: request.method,
            ifNoneMatch: request.headers.get("if-none-match"),
          })
        : undefined;
    const status = result?.status ?? 404;
    const body = status >= 400 ? JSON.stringify({ statusCode: status }) : result?.body;
    return new Response(request.method === "HEAD" ? null : body, {
      status,
      headers: { ...result?.headers, ...headers },
    });
  }
  return {
    poppy: (request) => serve(request, discoveryPath),
    oauth: (request) => serve(request, metadataPath),
    proxy(request) {
      const pathname = (request.nextUrl?.pathname ?? new URL(request.url).pathname).replace(
        /\/$/,
        "",
      );
      if (pathname === discoveryPath || (parsed.manageOAuthRoute && pathname === metadataPath))
        return serve(request, pathname);
    },
  };
}
