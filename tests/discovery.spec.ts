import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPoppyHandlers, poppyHeaders, type PoppyConfig } from "../src/index.js";

const organization = { name: "Example", domain: "example.com" };
const oauth = {
  issuer: "https://auth.example.com",
  disabled: true,
  scopes_supported: ["products"],
};
const poppyPath = "/.well-known/poppy.json";
const oauthPath = "/.well-known/oauth-protected-resource";

function request(host?: string, path = poppyPath, method = "GET") {
  const headers = new Headers({ "X-Forwarded-Host": "example.com" });
  if (host !== undefined) headers.set("host", host);
  return new Request(`https://example.com${path}`, { method, headers });
}

beforeEach(() => {
  vi.stubEnv("POPPY_ENABLED", undefined);
  vi.stubEnv("POPPY_HOSTS", undefined);
});
afterEach(() => vi.unstubAllEnvs());

it("defaults to signed-out browsing with explicit absence of an issuer", async () => {
  const handlers = createPoppyHandlers({ organization });
  expect(await handlers.poppy(request("EXAMPLE.COM:443")).json()).toEqual({
    protocol_version: "1.0",
    organization,
    web: {},
  });
  const missing = handlers.oauth(request("example.com", oauthPath));
  expect(missing.status).toBe(404);
  expect(missing.headers.get("cache-control")).toBe("no-store");
  expect(await missing.json()).toEqual({ statusCode: 404 });
});

it("keeps the Poppy and RFC 9728 declarations consistent without leaking controls", async () => {
  const web = { unscoped: true, browser_session_endpoint: "https://example.com/session" };
  const apis: PoppyConfig["apis"] = [
    { type: "mcp", url: "https://example.com/mcp", description: "Catalog" },
  ];
  const handlers = createPoppyHandlers({
    organization,
    oauth,
    apis,
    web,
    hosts: ["SHOP.example.com:8443"],
  });
  const domain = "shop.example.com:8443";
  expect(await handlers.poppy(request(domain)).json()).toEqual({
    protocol_version: "1.0",
    organization: { ...organization, domain },
    auth: { issuer: oauth.issuer, disabled: true },
    apis,
    web,
  });
  expect(await handlers.proxy(request(domain, oauthPath))?.json()).toEqual({
    resource: `https://${domain}`,
    authorization_servers: [oauth.issuer],
    scopes_supported: oauth.scopes_supported,
  });
  expect(handlers.poppy(request("example.com")).status).toBe(404);
});

it("describes full account access and omits zero-valued RFC 9728 parameters", async () => {
  const handlers = createPoppyHandlers({
    organization,
    web: { unscoped: true, browser_session_endpoint: "https://example.com/join" },
    oauth: { issuer: oauth.issuer, scopes_supported: [] },
  });
  const discovery = await handlers.poppy(request("example.com")).json();
  expect(discovery.auth.scopes?.["poppy:browser-sign-in"]).toContain("full account access");
  expect(await handlers.oauth(request("example.com", oauthPath)).json()).toEqual({
    resource: "https://example.com",
    authorization_servers: [oauth.issuer],
    scopes_supported: ["poppy:browser-sign-in"],
  });
  const empty = createPoppyHandlers({
    organization,
    oauth: { issuer: oauth.issuer, scopes_supported: [] },
  });
  expect(await empty.oauth(request("example.com", oauthPath)).json()).toEqual({
    resource: "https://example.com",
    authorization_servers: [oauth.issuer],
  });
});

it("publishes agent-only discovery and same-host version links without duplicating OAuth scopes", async () => {
  const config = {
    organization: { ...organization, logo_uri: undefined },
    hosts: ["example.com", "www.example.com"],
    web: { disabled: true },
    apis: [],
    supported_versions: { "0.4": "https://example.com/poppy/0.4.json" },
    oauth: { issuer: oauth.issuer, scopes_supported: ["catalog"] },
    auth: {
      scopes: { catalog: "Read the catalog", orders: "Read my orders" },
      scope_hints: { orders: { changes: "none", personal_data: true } },
    },
    agent: {
      protocols: [
        {
          type: "poppy",
          access: "signed_in",
          description: "Orders",
          endpoint: "https://example.com/chat",
        },
      ],
    },
    extensions: {
      "example.com/gift-wrap": [{ version: "1", endpoint: "https://example.com/gifts" }],
    },
    tasks: { endpoint: "https://example.com/tasks" },
  } as const satisfies PoppyConfig;
  const handlers = createPoppyHandlers(config);
  expect(await handlers.poppy(request("example.com")).json()).toEqual({
    protocol_version: "1.0",
    organization,
    web: config.web,
    supported_versions: config.supported_versions,
    agent: config.agent,
    tasks: config.tasks,
    extensions: config.extensions,
    auth: { issuer: oauth.issuer, ...config.auth },
  });
  expect(await handlers.poppy(request("www.example.com")).json()).not.toHaveProperty(
    "supported_versions",
  );
  expect(await handlers.oauth(request("example.com", oauthPath)).json()).toMatchObject({
    scopes_supported: ["catalog", "orders"],
  });
});

it("uses the Next pathname under a basePath and handles optional trailing slashes", () => {
  const { proxy } = createPoppyHandlers({ organization });
  for (const path of [poppyPath, oauthPath]) {
    const req = Object.assign(request("example.com", `/store${path}/`), {
      nextUrl: { pathname: `${path}/` },
    });
    expect(proxy(req)?.status).toBe(path === poppyPath ? 200 : 404);
  }
});

it.each(["GET", "HEAD"])(
  "evaluates If-None-Match only after host and resource checks for %s",
  async (method) => {
    const { poppy, oauth } = createPoppyHandlers({ organization });
    const req = request("example.com", poppyPath, method);
    req.headers.set("if-none-match", "*");
    const response = poppy(req);
    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
    expect(oauth(req).status).toBe(404);
    req.headers.set("host", "preview.vercel.app");
    expect(poppy(req).status).toBe(404);
  },
);

it("reports multiple invalid fields without exposing their values", () => {
  expect(() =>
    createPoppyHandlers({ organization: { name: "", domain: "bad" }, hosts: [] }),
  ).toThrow(/organization\.name.*\norganization\.domain.*\nhosts:/);
});

it.each([
  undefined,
  "",
  "example.com:8443:443",
  "example.com:443:443",
  "example.com:0443",
  "example.com:0",
  "example.com:65536",
  "example.com,preview.vercel.app",
  "example.com.",
  "example.com@preview.vercel.app",
  "branch.vercel.app",
  "branch.workers.dev",
  "branch.pages.dev",
  "branch.netlify.app",
  "www.example.com",
  "staging.example.com",
])("never falls back to the URL or forwarded authority for Host %s", async (host) => {
  const handlers = createPoppyHandlers({
    organization,
    hosts: ["example.com", "example.com:8443"],
    oauth,
  });
  for (const route of [handlers.poppy, handlers.oauth]) {
    const response = route(request(host));
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ statusCode: 404 });
  }
});

it("passes unrelated requests and app-owned OAuth through before applying host policy", () => {
  const { proxy } = createPoppyHandlers({ organization, oauth, manageOAuthRoute: false });
  expect(poppyHeaders({ manageOAuthRoute: false }).map(({ source }) => source)).toEqual([
    poppyPath,
  ]);
  for (const path of [oauthPath, `${poppyPath}/extra`, "/.well-known/other", "/login"]) {
    expect(proxy(request("preview.vercel.app", path))).toBeUndefined();
  }
  expect(proxy(request("example.com", poppyPath, "POST"))?.status).toBe(405);
  expect(proxy(request("example.com", poppyPath, "HEAD"))?.body).toBeNull();
});

it("reads exact runtime overrides after handler creation and fails closed", () => {
  const { proxy } = createPoppyHandlers({ organization, oauth, enabled: false });
  const status = (host: string) => proxy(request(host, oauthPath))?.status;
  expect(status("example.com")).toBe(404);
  vi.stubEnv("POPPY_ENABLED", "true");
  expect(status("example.com")).toBe(200);
  vi.stubEnv("POPPY_ENABLED", "false");
  expect(createPoppyHandlers({ organization }).poppy(request("example.com")).status).toBe(404);
  vi.stubEnv("POPPY_ENABLED", "true");
  vi.stubEnv("POPPY_HOSTS", "other.example.com,shop.example.com");
  expect(status("example.com")).toBe(404);
  expect(status("shop.example.com")).toBe(200);
  vi.stubEnv("POPPY_HOSTS", "example.com, SHOP.example.com ");
  expect(status("shop.example.com")).toBe(200);
  for (const value of ["", "example.com,", "example.com,*", "example.com,invalid"]) {
    vi.stubEnv("POPPY_HOSTS", value);
    expect(status("example.com")).toBe(404);
  }
  vi.stubEnv("POPPY_HOSTS", undefined);
  for (const value of ["false", "1", "", "yes"]) {
    vi.stubEnv("POPPY_ENABLED", value);
    expect(status("example.com")).toBe(404);
  }
});

it("points missing configuration at the two required fields", () => {
  expect(() => createPoppyHandlers({} as PoppyConfig)).toThrow(
    "Set organization.name and organization.domain",
  );
});

it.each([
  [{ protocol_version: "1.1" }, "protocol_version"],
  [{ organization: { ...organization, name: " " } }, "organization.name"],
  [{ organization: { ...organization, logo_uri: "http://example.com" } }, "organization.logo_uri"],
  [{ organization: { ...organization, domain: "example.com:443" } }, "organization.domain"],
  [{ hosts: ["*.example.com"] }, "hosts.0"],
  [{ hosts: [] }, "hosts"],
  [{ hosts: ["999.999.999.999"] }, "hosts.0"],
  [
    { web: { browser_session_endpoint: "https://example.com/join/" } },
    "web.browser_session_endpoint",
  ],
  [{ supported_versions: { "0.4": "https://elsewhere.example/poppy.json" } }, "supported_versions"],
  [{ agent: { protocols: [] } }, "agent.protocols"],
  [
    {
      agent: {
        protocols: [
          {
            type: "poppy",
            description: "Chat",
            endpoint: "https://example.com",
            access: "signed_in",
          },
        ],
      },
    },
    "agent.protocols.0.access",
  ],
  [{ tasks: { endpoint: "http://example.com/tasks" } }, "tasks.endpoint"],
  [{ extensions: { custom: [{ version: "1" }] } }, "extensions.custom"],
  [
    { extensions: { "mediated-sign-in": [{ version: "1" }] }, oauth },
    "extensions.mediated-sign-in",
  ],
  [{ auth: { scopes: { "bad scope": "bad" } }, oauth }, "auth.scopes"],
  [{ auth: { scope_hints: { read: { changes: "none" } } }, oauth }, "personal_data"],
  [{ enabled: "false" }, "enabled"],
  [{ manageOAuthRoute: 0 }, "manageOAuthRoute"],
  [{ oauth: { issuer: "https://example.com?issuer" } }, "oauth.issuer"],
  [{ oauth: { issuer: "https://user@example.com" } }, "oauth.issuer"],
  [{ oauth: { issuer: "https://example.com:8443:443" } }, "oauth.issuer"],
  [{ oauth: { ...oauth, scopes_supported: ["bad scope"] } }, "oauth.scopes_supported"],
  [{ web: { disabled: true }, apis: [] }, "web.disabled"],
  [{ web: { disabled: true, browser_session_endpoint: "https://example.com" } }, "web.disabled"],
  [{ web: { unscoped: true } }, "web.unscoped"],
  [{ web: { browser_session_endpoint: "https://example.com/#" } }, "web.browser_session_endpoint"],
  [{ apis: [{ type: "rest", url: "https://example.com", description: "API" }] }, "apis.0.type"],
  [{ apis: [{ type: "openapi", url: "http://example.com", description: "API" }] }, "apis.0.url"],
  [{ apis: [{ type: "mcp", url: "https://example.com", description: "" }] }, "apis.0.description"],
  [{ web: { disable: true } }, "web"],
  [{ auth: oauth }, "config"],
] as const)("rejects invalid declarations: %j", (options, field) => {
  expect(() => createPoppyHandlers({ organization, ...options } as PoppyConfig)).toThrow(field);
});
