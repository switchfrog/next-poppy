# next-poppy

Next.js 15 and 16 handlers for [Personal Agent Protocol (Poppy 1.0)](https://personalagentprotocol.org/docs/1.0/spec) discovery, letting personal AI agents find your site, APIs, and OAuth server. It serves `/.well-known/poppy.json` and `/.well-known/oauth-protected-resource` (for optional [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) OAuth resource metadata).

A static `public/.well-known/poppy.json` file almost works, until a preview deploy on `*.vercel.app` starts claiming to be `example.com`, or Next's HTML 404 / catch-all route answers `/.well-known/oauth-protected-resource` where agents expect a JSON `404`. `next-poppy` checks the `Host` header per request and returns uncached JSON (`Cache-Control: no-store`). It uses standard Web `Request`/`Response` APIs, so it runs on both Node.js and the Next.js Edge runtime (not static `output: "export"`).

## Install

```sh
npm install next-poppy
```

## App Router setup

Create a shared config module, e.g. `poppy.ts` (or `src/poppy.ts`):

```ts
import { createPoppyHandlers } from "next-poppy";

export const discovery = createPoppyHandlers({
  organization: { name: "Example Company", domain: "example.com" },
});
```

Export `GET` and `HEAD` from two Route Handlers:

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

Mount that second route even if you don't use OAuth. Without an `oauth` config, `discovery.oauth` returns a JSON `404`, telling agents cleanly that no OAuth server is configured. If your app already serves its own `/.well-known/oauth-protected-resource` handler, skip creating the second file.

### Testing locally

Requests only succeed when `Host` matches an allowed domain, so hitting `localhost:3000` directly returns `404`. Start `next dev` as usual and pass your configured `Host` header to `curl`:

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

If you want to open the endpoint directly in a browser during local dev, bind Next to `127.0.0.1` and set `POPPY_HOSTS=127.0.0.1:3000` (Poppy requires a dotted hostname or IPv4 address, so `localhost` is rejected).

## Pages Router (or Proxy / Middleware)

On Pages Router, or if you want discovery handled before routing, call `discovery.proxy(request)` from `proxy.ts` (Next.js 16) or `middleware.ts` (Next.js 15):

```ts
import { NextResponse, type NextRequest } from "next/server";
import { discovery } from "@/poppy";

export default function proxy(request: NextRequest) {
  return discovery.proxy(request) ?? NextResponse.next();
}

export const config = {
  matcher: ["/.well-known/poppy.json", "/.well-known/oauth-protected-resource"],
};
```

`discovery.proxy(request)` returns a JSON `Response` on managed paths (including a JSON `404` when `enabled: false` or the host isn't allowed) and `undefined` on every other URL. Pass `manageOAuthRoute: false` to `createPoppyHandlers` if another handler in your app owns `/.well-known/oauth-protected-resource`.

If you run auth or locale middleware alongside App Router Route Handlers, exclude both `/.well-known/` paths from your middleware `matcher` (or call `discovery.proxy(request)` first) so discovery requests aren't redirected.

## API and options

`createPoppyHandlers(config)` validates options when called and throws on malformed `https://` URLs, wildcards, or unknown fields:

```ts
export function createPoppyHandlers(config: PoppyConfig): PoppyHandlers;
export function poppyHeaders(options?: { manageOAuthRoute?: boolean }): NextHeaderRule[];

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
  supported_versions?: Readonly<Record<string, string>>;
}
```

## Advertising APIs, OAuth, and extensions

```ts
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

### OAuth (`oauth` and `auth`)

`oauth` sets `auth.issuer` in `poppy.json` and serves `200` RFC 9728 metadata at `/.well-known/oauth-protected-resource` with `resource: "https://<matched-host>"` and `authorization_servers: [oauth.issuer]`. `auth` adds human-readable `scopes` and `scope_hints` to `poppy.json`, and any scope keys in `auth.scopes` are automatically merged into `scopes_supported` on the RFC 9728 document.

Setting `oauth.disabled: true` keeps `200` issuer metadata live on both endpoints and adds `auth.disabled: true` in `poppy.json` (useful when pausing agent sign-in or serving RFC 9728 metadata only for non-Poppy clients).

### Browser sessions and multi-host behavior

`web` defaults to `{}` (ordinary signed-out browsing). Add `web.browser_session_endpoint` to advertise a browser join URL. When browser sign-in grants full account access, set `web.unscoped: true`; if OAuth sign-in is active, `next-poppy` automatically populates a full-access description for `poppy:browser-sign-in` under `auth.scopes` and `scopes_supported`. For API-only or agent-only services with no web UI, set `web: { disabled: true }` alongside `apis` or `agent`.

When multiple `hosts` are configured, each response rewrites `organization.domain` (and the OAuth `resource`) to whichever allowed `Host` matched the request. `supported_versions` (e.g. `{ "0.4": "https://example.com/poppy-0.4.json" }`) is only allowed on single-host configs and is omitted if a runtime `POPPY_HOSTS` override serves a different domain.

## Deployment notes

### Runtime environment variables

Override the allowed host list or disable discovery per environment with server runtime variables (not build-time `next.config` `env`):

```sh
POPPY_HOSTS=example.com,www.example.com

# or disable discovery on a staging deployment:
POPPY_ENABLED=false
```

`POPPY_HOSTS` takes comma-separated hostnames, and `POPPY_ENABLED` accepts `"true"` or `"false"`. Leave them unset to use your code config; an empty string (`POPPY_HOSTS=""`) or malformed value fails closed with `404`.

### Reverse proxies, `basePath`, and `next.config` headers

Preserve the original `Host` header at your reverse proxy (`X-Forwarded-Host` is ignored).

Agents always request `/.well-known/...` at the origin root. If your Next app sets `basePath: "/store"`, Next won't serve paths outside `/store` on its own, so an internal `next.config` rewrite with `basePath: false` cannot catch root requests. Forward `/.well-known/poppy.json` and `/.well-known/oauth-protected-resource` internally to `/store/.well-known/...` at your front proxy or platform router instead of redirecting.

If wildcard `headers()` rules in `next.config.ts` clobber `Content-Type` or `Cache-Control: no-store` on `/.well-known/*`, append `poppyHeaders()` last so the exact rules win:

```ts
import { poppyHeaders } from "next-poppy";

export default {
  async headers() {
    return [
      // ...existing wildcard rules
      ...poppyHeaders(), // pass { manageOAuthRoute: false } if your app owns the OAuth route
    ];
  },
};
```

## Links

- [Poppy Company validator](https://github.com/personal-agent-protocol/personal-agent-protocol/tree/main/kit/company/validate)
- [MIT License](LICENSE)
