import { request } from "node:http";
import { describe, expect, it } from "vitest";

const port = process.env.NEXT_POPPY_TEST_PORT;
const issuer = process.env.TEST_ISSUER;
const paths = ["/.well-known/poppy.json", "/.well-known/oauth-protected-resource"];

function get(path: string, host = "example.com", method = "GET") {
  return new Promise<{
    status: number | undefined;
    headers: Record<string, unknown>;
    body: string;
  }>((resolve, reject) => {
    request(
      {
        hostname: "127.0.0.1",
        port,
        path: (process.env.BASE_PATH ?? "") + path,
        method,
        headers: { host, "X-Forwarded-Host": "example.com" },
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () =>
          resolve({ status: response.statusCode, headers: response.headers, body }),
        );
      },
    )
      .on("error", reject)
      .end();
  });
}

describe("production Next.js fixture", () => {
  it.each([
    ["example.com", "example.com"],
    ["EXAMPLE.COM", "example.com"],
    ["example.com:443", "example.com"],
    ["example.com:8443", "example.com:8443"],
  ])("binds both documents to %s without caching or redirecting", async (host, domain) => {
    for (const path of paths) {
      const metadata = path === paths[1];
      const response = await get(path, host);
      expect(response.status).toBe(metadata && !issuer ? 404 : 200);
      expect(response.headers).toMatchObject({
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "vercel-cdn-cache-control": "no-store",
        "cloudflare-cdn-cache-control": "no-store",
        "netlify-cdn-cache-control": "no-store",
        "x-frame-options": "DENY",
      });
      expect(JSON.parse(response.body)).toEqual(
        metadata
          ? issuer
            ? { resource: `https://${domain}`, authorization_servers: [issuer] }
            : { statusCode: 404 }
          : {
              protocol_version: "1.0",
              organization: { name: "Example", domain },
              web: {},
              ...(issuer && { auth: { issuer } }),
            },
      );
      expect(await get(path, host, "HEAD")).toMatchObject({
        status: response.status,
        headers: {
          "cache-control": "no-store",
          "content-type": response.headers["content-type"],
        },
        body: "",
      });
    }
  });

  it.each([
    "www.example.com",
    "staging.example.com",
    "branch.vercel.app",
    "branch.pages.dev",
    "branch.workers.dev",
    "branch.netlify.app",
    "example.com.",
    "example.com:8443:443",
    "example.com:bad",
  ])("rejects %s despite a trusted-looking forwarded host", async (host) => {
    for (const path of paths) {
      expect(await get(path, host)).toMatchObject({
        status: 404,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        body: '{"statusCode":404}',
      });
    }
  });

  it("preserves locale and login redirects, catch-all HTML, robots and sitemap", async () => {
    expect((await get("/shop")).headers.location).toMatch(/\/en\/shop$/);
    expect((await get("/private")).headers.location).toMatch(/\/login$/);
    expect((await get("/en/shop")).body).toContain("Catch-all HTML");
    expect((await get("/robots.txt")).body).toContain("User-agent:");
    expect((await get("/sitemap.xml")).body).toContain("<urlset");
  });
});
