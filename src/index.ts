import type { PoppyConfig } from "./config.js";
import { isHost, validate } from "./validate.js";

export type { PoppyConfig } from "./config.js";

const discoveryPath = "/.well-known/poppy.json";
const metadataPath = "/.well-known/oauth-protected-resource";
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

function allowedHost(request: Request, hosts: string[], enabled: boolean) {
  const host = request.headers.get("host")?.replace(/^([^:]+):443$/, "$1");
  const env = globalThis.process?.env;
  const flag = env?.POPPY_ENABLED;
  if (!host || (flag === undefined ? !enabled : flag !== "true")) return;
  const domain = host.toLowerCase();
  const override = env?.POPPY_HOSTS?.split(",").map((entry) => entry.trim());
  if (!override) return hosts.includes(domain) ? domain : undefined;
  if (override.every(isHost) && override.some((entry) => entry.toLowerCase() === domain))
    return domain;
}

function respond(request: Request, body: object, status = 200) {
  if (status === 200 && request.headers.get("if-none-match") === "*") status = 304;
  return new Response(request.method === "HEAD" || status === 304 ? null : JSON.stringify(body), {
    status,
    headers: {
      ...headers,
      ...(status === 405 && { Allow: "GET, HEAD" }),
    },
  });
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
  validate(config);
  const {
    organization,
    hosts: allowed = [organization.domain],
    enabled = true,
    manageOAuthRoute = true,
    oauth,
    auth,
    web = {},
    apis,
    supported_versions,
    agent,
    tasks,
    extensions,
  } = structuredClone(config);
  const hosts = allowed.map((entry) => entry.toLowerCase());
  const scopes = { ...auth?.scopes };
  if (web.unscoped && oauth && !oauth.disabled) {
    scopes["poppy:browser-sign-in"] =
      "Browse the website with full account access, including everything you can see or do there.";
  }
  const supported = [...new Set([...(oauth?.scopes_supported ?? []), ...Object.keys(scopes)])];
  const discovery = {
    protocol_version: "1.0",
    web,
    apis: apis?.length ? apis : undefined,
    agent,
    tasks,
    extensions,
    auth: oauth && {
      issuer: oauth.issuer,
      disabled: oauth.disabled,
      scopes: Object.keys(scopes).length ? scopes : undefined,
      scope_hints: auth?.scope_hints,
    },
  };

  function serve(request: Request, metadata: boolean) {
    const domain = allowedHost(request, hosts, enabled);
    if (!domain || (metadata && (!manageOAuthRoute || !oauth))) {
      return respond(request, { statusCode: 404 }, 404);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return respond(request, { statusCode: 405 }, 405);
    }
    if (metadata && oauth) {
      return respond(request, {
        resource: `https://${domain}`,
        authorization_servers: [oauth.issuer],
        scopes_supported: supported.length ? supported : undefined,
      });
    }
    return respond(request, {
      ...discovery,
      organization: { ...organization, domain },
      supported_versions:
        domain === organization.domain.toLowerCase() ? supported_versions : undefined,
    });
  }

  return {
    poppy: (request: Request) => serve(request, false),
    oauth: (request: Request) => serve(request, true),
    proxy(request) {
      const pathname = (request.nextUrl?.pathname ?? new URL(request.url).pathname).replace(
        /\/$/,
        "",
      );
      if (pathname === discoveryPath) return serve(request, false);
      if (manageOAuthRoute && pathname === metadataPath) {
        return serve(request, true);
      }
    },
  };
}
