# next-poppy

Publish [Poppy 1.0](https://personalagentprotocol.org/docs/1.0/spec) discovery from Next.js 15 or 16. Let Personal Agents find your company without advertising preview deployments.

```sh
npm install next-poppy
```

## App Router

Create `app/poppy.ts` (or `src/app/poppy.ts`):

```ts
import { createPoppyHandlers } from "next-poppy";

export const discovery = createPoppyHandlers({
  organization: { name: "Example Company", domain: "example.com" },
});
```

Add two Route Handlers:

```ts
// app/.well-known/poppy.json/route.ts
import { discovery } from "../../poppy";

export const GET = discovery.poppy;
export const HEAD = GET;
```

```ts
// app/.well-known/oauth-protected-resource/route.ts
import { discovery } from "../../poppy";

export const GET = discovery.oauth;
export const HEAD = GET;
```

```sh
POPPY_HOSTS=127.0.0.1:3118 npx next dev -H 127.0.0.1 -p 3118
```

**Without the override, local requests return 404.** Use `127.0.0.1:3118`, not `localhost`: Poppy requires a dotted host. Keep the override local to this command.

In another terminal:

```sh
curl -i http://127.0.0.1:3118/.well-known/poppy.json                 # 200 JSON
curl -i http://127.0.0.1:3118/.well-known/oauth-protected-resource   # 404 JSON
curl -i -H 'Host: branch.vercel.app' http://127.0.0.1:3118/.well-known/poppy.json  # 404
```

```json
{
  "protocol_version": "1.0",
  "organization": { "name": "Example Company", "domain": "127.0.0.1:3118" },
  "web": {}
}
```

`web: {}` means signed-out browsing. Keep the OAuth route even without an issuer: [§3.2](https://personalagentprotocol.org/docs/1.0/spec) distinguishes 404 from invalid metadata, including catch-all HTML. If your app already serves OAuth metadata, keep its file instead and pass `manageOAuthRoute: false` to the proxy and header helpers.

## Pages Router

Instead of Route Handlers, put the same `poppy.ts` beside your proxy:

```ts
// proxy.ts (Next 16) or middleware.ts (Next 15)
import { NextResponse, type NextRequest } from "next/server";
import { discovery } from "./poppy";

export default function proxy(request: NextRequest) {
  return discovery.proxy(request) ?? NextResponse.next();
}

export const config = {
  matcher: ["/.well-known/poppy.json", "/.well-known/oauth-protected-resource"],
};
```

Keep existing matchers and replace `NextResponse.next()` with your normal locale/auth handler. Discovery must run first. For App Router instead, exclude both paths from redirects and middleware. With TypeScript `isolatedDeclarations`, annotate `discovery: PoppyHandlers` and `GET`/`HEAD` as `PoppyHandlers["poppy"]` or `PoppyHandlers["oauth"]` using the exported type.

## Options

| Option | Default | Purpose |
| --- | --- | --- |
| `organization` | Required | Display `name`, bare `domain`, optional HTTPS `logo_uri` |
| `hosts` | `[organization.domain]` | Replace the allowlist, e.g. `["example.com", "www.example.com"]` |
| `enabled` | `true` | Return 404 when false |
| `manageOAuthRoute` | `true` | Let the proxy handle OAuth metadata |
| `protocol_version` | `"1.0"` | Fixed discovery version |
| `supported_versions` | Omitted | Other versions mapped to same-host HTTPS URLs, primary host only |
| `web` | `{}` | Browser join or `disabled: true` with an agent or API |
| `apis` | Omitted | OpenAPI or MCP entries with type, URL and description |
| `agent` | Omitted | Conversation `protocols` with type, endpoint, description and optional Poppy access hint |
| `tasks` | Omitted | Task coverage `endpoint` |
| `extensions` | Omitted | Extension names mapped to arrays of versioned declarations |
| `oauth` | Omitted | Existing issuer, optional `disabled` and `scopes_supported` |
| `auth` | Omitted | OAuth scope descriptions and `scope_hints` |

## Advertising existing services

```ts
import { createPoppyHandlers } from "next-poppy";

export const discovery = createPoppyHandlers({
  organization: { name: "Example Company", domain: "example.com" },
  apis: [{ type: "mcp", url: "https://example.com/mcp", description: "Catalog" }],
  oauth: { issuer: "https://auth.example.com" },
  auth: { scopes: { "products:read": "Read the catalog" } },
});
```

- `oauth` publishes `auth.issuer` and [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) metadata. Described scopes join `scopes_supported`. The issuer must list each `https://<host>` in `protected_resources`, without a trailing slash. App-owned metadata must agree. Use `oauth.disabled: true` to keep issuer identity without offering sign-in.
- Use a clean HTTPS `web.browser_session_endpoint` without a trailing slash, query or fragment. With sign-in enabled, `web.unscoped: true` declares full account access for `poppy:browser-sign-in`. Direct and Device Sign-In must ask users to approve it.
- Only advertise implemented services. APIs must accept `Poppy-Session`. Use domain-prefixed custom extension names like `example.com/gift-wrap` and validate their specific payloads yourself. Everything is public. No tracking, Session verification or sign-in flow is installed.

## Deployment

Use a Next server over HTTPS, not static export. Preserve the original `Host`; forwarded hosts are ignored. Matching ignores case and default HTTPS port only. Include non-default ports, never wildcards or trailing dots. Each host gets its own domain and OAuth resource.

To replace the allowlist at runtime:

```sh
POPPY_HOSTS=example.com,www.example.com
```

To disable managed routes instead:

```sh
POPPY_ENABLED=false
```

Use server variables, not build-time `next.config` env. Empty or malformed overrides fail closed. Only `true` and `false` are valid flags.

With `basePath: "/store"`, forward root discovery paths internally to `/store/.well-known/…` at the front proxy. Do not redirect or use a Next internal rewrite with `basePath: false`. Next prefixes header rules automatically.

Keep static files, forced ISR and CDN cache rules off both paths. If wildcard headers override JSON or `no-store`, merge this into `next.config.ts` or `.mjs`, appending exact rules **last**:

```ts
import { poppyHeaders } from "next-poppy";

export default {
  async headers() {
    return [...poppyHeaders()];
  },
};
```

Check a production build after `next build && next start`:

```sh
curl -i -H 'Host: example.com' http://127.0.0.1:3000/.well-known/poppy.json
```

## Troubleshooting

- **404:** Check the incoming host, port and overrides. OAuth-only 404 is expected without an issuer.
- **HTML or redirect:** Check matchers, catch-all rewrites and stale CDN entries.
- **429:** Check upstream limits and honor `Retry-After`.

[Official validator](https://github.com/personal-agent-protocol/personal-agent-protocol/tree/main/kit/company/validate) · [MIT](LICENSE)
