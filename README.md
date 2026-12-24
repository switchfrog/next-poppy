# next-poppy

[Personal Agent Protocol (Poppy 1.0)](https://personalagentprotocol.org/docs/1.0/spec) discovery handlers for Next.js 15 and 16. Publishes `/.well-known/poppy.json` and `/.well-known/oauth-protected-resource` (optional [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) OAuth resource metadata) so personal AI agents can find your site, APIs, and OAuth server.

Dropping a static file into `public/.well-known/poppy.json` almost works, right up until a `*.vercel.app` preview deploy starts advertising itself as `example.com`, or Next's HTML 404 page answers `/.well-known/oauth-protected-resource` where agents expect a JSON `404`. `next-poppy` checks `Host` on each request and returns uncached JSON (`Cache-Control: no-store`). Built on standard Web `Request`/`Response` APIs, it runs on both Node.js and the Edge runtime (not static `output: "export"`).

## Install

```sh
npm install next-poppy
```

## App Router setup

Define your configuration once in `src/poppy.ts` (or `poppy.ts`):

```ts
// src/poppy.ts
import { createPoppyHandlers } from "next-poppy";

export const discovery = createPoppyHandlers({
  organization: { name: "Example Company", domain: "example.com" },
});
```

Re-export `GET` and `HEAD` from two Route Handlers:

```ts
// app/.well-known/poppy.json/route.ts
import { discovery } from "@/poppy";

export const GET = discovery.poppy;
export const HEAD = GET;
```

```ts
// app/.well-known/oauth-protected-resource/route.ts
import { discovery } from "@/poppy";

export const GET = discovery.oauth;
export const HEAD = GET;
```

Mount the second route even when you don't use OAuth. Without an `oauth` block, `discovery.oauth` returns a JSON `404`, which tells agents cleanly that no OAuth server is configured. Skip that file only if your app already serves `/.well-known/oauth-protected-resource` itself.

### Testing locally

Requests only match listed hosts, so hitting `localhost:3000` in dev returns `404`. Run `next dev` and pass your configured `Host` header with `curl`:

```sh
curl -H 'Host: example.com' http://127.0.0.1:3000/.well-known/poppy.json
```

```json
{
  "protocol_version": "1.0",
  "organization": { "name": "Example Company", "domain": "example.com" },
  "web": {}
}
```

To inspect the endpoint in a browser locally, bind Next to `127.0.0.1` and run with `POPPY_HOSTS=127.0.0.1:3000` (Poppy requires a dotted hostname or IPv4 address, so `localhost` is rejected).

## Pages Router, Proxy, and Middleware

On Pages Router—or if you want discovery answered before locale and auth routing—call `discovery.proxy(request)` in `proxy.ts` (Next.js 16) or `middleware.ts` (Next.js 15):

```ts
// proxy.ts (Next.js 16) or middleware.ts (Next.js 15)
import { NextResponse, type NextRequest } from "next/server";
import { createPoppyHandlers } from "next-poppy";

const discovery = createPoppyHandlers({
  organization: { name: "Example Company", domain: "example.com" },
});

export default function proxy(request: NextRequest) {
  return discovery.proxy(request) ?? NextResponse.next();
}

export const config = {
  matcher: ["/.well-known/poppy.json", "/.well-known/oauth-protected-resource"],
};
```

`discovery.proxy(request)` returns a JSON `Response` on managed paths (including a JSON `404` when `enabled: false` or `Host` isn't allowed) and `undefined` everywhere else. Pass `manageOAuthRoute: false` if another handler in your app owns `/.well-known/oauth-protected-resource`.

If you use App Router Route Handlers alongside auth or i18n middleware, exclude both `/.well-known/` paths from that middleware's `matcher` (or call `discovery.proxy(request)` at the top of it) so discovery requests aren't redirected to a login or locale URL.

## Advertising APIs, OAuth, and extensions

```ts
// src/poppy.ts
import { createPoppyHandlers } from "next-poppy";

export const discovery = createPoppyHandlers({
  organization: {
    name: "Example Company",
    domain: "example.com",
    logo_uri: "https://example.com/logo.png",
  },
  web: {
    browser_session_endpoint: "https://example.com/poppy/join",
  },
  apis: [
    { type: "mcp", url: "https://example.com/mcp", description: "Product catalog" },
    { type: "openapi", url: "https://example.com/openapi.json", description: "Orders" },
  ],
  oauth: {
    issuer: "https://auth.example.com",
  },
  auth: {
    scopes: { "orders:read": "Read order history" },
    scope_hints: {
      "orders:read": { changes: "none", personal_data: true },
    },
  },
  extensions: {
    "example.com/gift-wrap": [{ version: "1", endpoint: "https://example.com/gifts" }],
  },
});
```

`oauth` sets `auth.issuer` in `poppy.json` and serves `200` RFC 9728 metadata at `/.well-known/oauth-protected-resource` with `resource: "https://<matched-host>"` and `authorization_servers: [oauth.issuer]`. `auth` publishes human-readable `scopes` and `scope_hints` in `poppy.json` and merges `auth.scopes` keys into `scopes_supported`. Setting `oauth.disabled: true` keeps `200` issuer metadata live on both endpoints while adding `auth.disabled: true` in `poppy.json` (omit `auth.scopes` and `auth.scope_hints` while sign-in is paused).

`web` defaults to `{}` (ordinary signed-out browsing). Add `web.browser_session_endpoint` to advertise a browser join URL. When browser sign-in grants full account access, set `web.unscoped: true`; with active OAuth, `next-poppy` fills in a default full-access description for `poppy:browser-sign-in` in `auth.scopes` and `scopes_supported`. For API-only or agent-only services without a web UI, set `web: { disabled: true }` alongside `apis` or `agent`.

When `hosts` (or `POPPY_HOSTS`) lists multiple domains, each response sets `organization.domain` and the OAuth `resource` to whichever allowed `Host` matched. `supported_versions` (e.g. `{ "0.4": "https://example.com/poppy-0.4.json" }`) must use HTTPS URLs on `organization.domain`; even when multiple hosts are configured, `supported_versions` is shown only on `organization.domain` and omitted on other allowed hosts.

## API and options

`createPoppyHandlers(config)` validates options at startup and throws on malformed `https://` URLs, wildcards, or unknown fields:

```ts
export function createPoppyHandlers(config: PoppyConfig): PoppyHandlers;
export function poppyHeaders(options?: {
  manageOAuthRoute?: boolean;
}): { source: string; headers: { key: string; value: string }[] }[];

interface PoppyHandlers {
  poppy(request: Request): Response;
  oauth(request: Request): Response;
  proxy(request: Request & { nextUrl?: { pathname: string } }): Response | undefined;
}

interface PoppyConfig {
  organization: {
    name: string;
    domain: string;    // e.g. "example.com" or "shop.example.com:8443" (omit :443)
    logo_uri?: string; // https:// URL
  };
  hosts?: readonly string[];      // replaces [organization.domain]; list organization.domain too to keep both
  enabled?: boolean;              // default: true
  manageOAuthRoute?: boolean;     // default: true
  web?: {
    disabled?: boolean;
    unscoped?: boolean;
    browser_session_endpoint?: string; // https:// base URL without trailing slash, query, or fragment
  };
  apis?: readonly {
    type: "openapi" | "mcp";
    url: string;
    description: string;
  }[];
  oauth?: {
    issuer: string;
    disabled?: boolean;
    scopes_supported?: readonly string[];
  };
  auth?: {
    scopes?: Readonly<Record<string, string>>;
    scope_hints?: Readonly<Record<string, {
      changes: "none" | "reversible" | "irreversible";
      personal_data: boolean;
    }>>;
  };
  agent?: {
    protocols: readonly {
      type: string;
      endpoint: string;
      description: string;
      access?: "session" | "signed_in";
    }[];
  };
  tasks?: { endpoint: string };
  extensions?: Readonly<Record<string, readonly {
    version: string;
    endpoint?: string;
    [field: string]: unknown;
  }[]>>;
  supported_versions?: Readonly<Record<string, string>>; // HTTPS URLs on organization.domain; emitted only on organization.domain
}
```

## Companion integrations

`next-poppy` only covers origin discovery and RFC 9728 metadata. If your Next.js app uses Payload CMS, Supabase, Auth.js, or Better Auth, look for the companion integration for that stack—`payload-poppy`, `supabase-poppy`, `authjs-poppy`, or `better-auth-poppy`. When combining `next-poppy` with an auth integration that can also serve discovery routes, let one package own `/.well-known/poppy.json` and `/.well-known/oauth-protected-resource` (or set `manageOAuthRoute: false`) rather than mounting duplicate handlers.

## Deployment notes

### Runtime environment variables

Override the allowed host list or disable discovery per environment with server runtime variables (not build-time `next.config` `env`):

```sh
POPPY_HOSTS=example.com,www.example.com

# or disable discovery on a staging deployment:
POPPY_ENABLED=false
```

`POPPY_HOSTS` takes comma-separated hostnames, and `POPPY_ENABLED` accepts `"true"` or `"false"`. Leave them unset to use your code config; `POPPY_HOSTS=""` or a malformed value fails closed with `404`.

### Reverse proxies, `basePath`, and `next.config` headers

Pass the original `Host` header through your reverse proxy (`X-Forwarded-Host` is ignored).

Agents always query `/.well-known/...` at the origin root. If your Next app sets `basePath: "/store"`, Next won't serve paths outside `/store` on its own—an internal `next.config` rewrite with `basePath: false` cannot catch root requests. Rewrite `/.well-known/poppy.json` and `/.well-known/oauth-protected-resource` internally to `/store/.well-known/...` at your front proxy or platform router instead of returning a redirect.

If wildcard `headers()` rules in `next.config.ts` clobber `Content-Type` or `Cache-Control: no-store` on `/.well-known/*`, spread `poppyHeaders()` last so the exact path rules win:

```ts
// next.config.ts
import type { NextConfig } from "next";
import { poppyHeaders } from "next-poppy";

const nextConfig: NextConfig = {
  async headers() {
    return [
      // ...existing wildcard rules
      ...poppyHeaders(), // pass { manageOAuthRoute: false } if your app owns the OAuth route
    ];
  },
};

export default nextConfig;
```

## Links

- [Poppy Company validator](https://github.com/personal-agent-protocol/personal-agent-protocol/tree/main/kit/company/validate)
- [MIT License](LICENSE)
