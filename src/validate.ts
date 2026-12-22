import type { PoppyConfig } from "./config.js";

const authority =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::[1-9]\d{0,4})?$/i;

export function isHost(value: string): boolean {
  if (!authority.test(value) || value.split(":")[0].length > 253) return false;
  const url = `https://${value}`;
  return URL.canParse(url) && new URL(url).host === value.toLowerCase();
}

function isHttps(value: string) {
  const host = /^https:\/\/([^/?#]+)/.exec(value)?.[1];
  return (
    host &&
    isHost(host.replace(/^([^:]+):443$/, "$1")) &&
    !/[\s\\\x00-\x1f\x7f]|%(?![\da-f]{2})/i.test(value) &&
    URL.canParse(value)
  );
}

const extensions = "browser-control disclosures links mediated-sign-in operations ucp".split(" ");
const reserved =
  "grant_type scope client_id client_secret client_assertion client_assertion_type resource sign_in_id one_time_code".split(
    " ",
  );

type Check = (value: unknown, path: string) => void;

export function validate(config: PoppyConfig): void {
  if (!config?.organization) {
    throw new Error(
      "[next-poppy] Set organization.name and organization.domain in createPoppyHandlers",
    );
  }
  const errors: string[] = [];
  function fail(path: string, reason: string) {
    errors.push(`${path.replace(/^config\./, "")}: ${reason}`);
  }
  const optional =
    (check: Check): Check =>
    (value, path) => {
      if (value !== undefined) check(value, path);
    };
  const array =
    (check: Check, min = 1): Check =>
    (value, path) => {
      if (!Array.isArray(value) || value.length < min)
        return fail(path, min ? "use a non-empty array" : "use an array");
      for (const [i, entry] of value.entries()) check(entry, `${path}.${i}`);
    };
  const record =
    (check: (obj: Record<string, unknown>, path: string) => void): Check =>
    (value, path) => {
      if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        Object.prototype.toString.call(value) !== "[object Object]"
      )
        return fail(path, "use an object");
      check(value as Record<string, unknown>, path);
    };
  const fields = (rules: Record<string, Check>) =>
    record((obj, path) => {
      for (const key of Object.keys(obj)) {
        if (!Object.hasOwn(rules, key)) fail(`${path}.${key}`, "unknown option");
      }
      for (const [key, check] of Object.entries(rules)) check(obj[key], `${path}.${key}`);
    });
  const string =
    (test: (s: string) => unknown, message: string): Check =>
    (s, path) => {
      if (typeof s !== "string" || !test(s)) fail(path, message);
    };
  const oneOf = (...items: string[]) =>
    string((s) => items.includes(s), "use " + items.join(" or "));
  const bool: Check = (b, path) => {
    if (typeof b !== "boolean") fail(path, "use true or false");
  };
  const text = string((s) => s.trim(), "add non-empty text");
  const url = string(isHttps, "use an absolute HTTPS URL without credentials");
  const host = string(
    isHost,
    "use a bare domain without scheme, path, wildcard, trailing dot or :443; locally use 127.0.0.1:3118",
  );
  const token = string(
    (s) => /^[\x21\x23-\x5b\x5d-\x7e]+$/.test(s),
    "use an OAuth scope token without spaces, double quotes or backslashes",
  );
  const scopes = (check: Check) =>
    record((obj, path) => {
      for (const [key, value] of Object.entries(obj)) {
        token(key, path);
        check(value, `${path}.${key}`);
      }
    });

  const { oauth, web, agent, apis, organization } = config;
  const signIn = oauth && !oauth.disabled;
  const protocol = record((entry, path) => {
    fields({
      type: text,
      description: text,
      endpoint: url,
      access: optional(oneOf("session", "signed_in")),
    })(entry, path);
    if (entry.access !== undefined && entry.type !== "poppy")
      fail(path + ".access", "only valid for poppy");
    if (entry.access === "signed_in" && !signIn) fail(path + ".access", "enable OAuth sign-in");
  });
  const versions = record((obj, path) => {
    for (const [version, link] of Object.entries(obj)) {
      if (!/^\d+\.\d+$/.test(version) || version === "1.0")
        fail(path, "list another major.minor version");
      if (
        typeof link !== "string" ||
        !isHttps(link) ||
        new URL(link).host !== String(organization.domain).toLowerCase()
      )
        fail(path + "." + version, "use HTTPS on the organization host");
    }
  });
  const extensionList = record((obj, path) => {
    for (const [name, entries] of Object.entries(obj)) {
      const key = path + "." + name;
      if (!extensions.includes(name) && !(/^[^/:]+\/\S+$/.test(name) && isHost(name.split("/")[0])))
        fail(key, "prefix custom names with a domain, e.g. example.com/gift-wrap");
      if (name === "mediated-sign-in" && !signIn) fail(key, "enable OAuth sign-in");
      array(
        record((entry, item) => {
          text(entry.version, item + ".version");
          optional(url)(entry.endpoint, item + ".endpoint");
          if (name !== "mediated-sign-in" || entry.version !== "1") return;
          array(token)(entry.scopes, item + ".scopes");
          const fieldName = string(
            (s) => s.trim() && !reserved.includes(s),
            "use a non-reserved field name",
          );
          array(fields({ name: fieldName, label: text, secret: bool }))(
            entry.fields,
            item + ".fields",
          );
        }),
      )(entries, key);
    }
  });
  const hint = fields({
    changes: oneOf("none", "reversible", "irreversible"),
    personal_data: bool,
  });
  const issuer = string(
    (s) => isHttps(s) && !/[?#]/.test(s),
    "use an HTTPS issuer without query or fragment",
  );
  const join = string(
    (s) => isHttps(s) && !/[?#]|\/$/.test(s),
    "use HTTPS without trailing slash, query or fragment",
  );
  fields({
    organization: fields({ name: text, domain: host, logo_uri: optional(url) }),
    hosts: optional(array(host)),
    enabled: optional(bool),
    manageOAuthRoute: optional(bool),
    protocol_version: optional(oneOf("1.0")),
    supported_versions: optional(versions),
    web: optional(
      fields({
        disabled: optional(bool),
        unscoped: optional(bool),
        browser_session_endpoint: optional(join),
      }),
    ),
    apis: optional(array(fields({ type: oneOf("openapi", "mcp"), url, description: text }), 0)),
    agent: optional(fields({ protocols: array(protocol) })),
    tasks: optional(fields({ endpoint: url })),
    extensions: optional(extensionList),
    oauth: optional(
      fields({ issuer, disabled: optional(bool), scopes_supported: optional(array(token, 0)) }),
    ),
    auth: optional(fields({ scopes: optional(scopes(text)), scope_hints: optional(scopes(hint)) })),
  })(config, "config");
  if (config.auth && !oauth) fail("auth", "configure oauth.issuer to advertise account scopes");
  if (web?.disabled && (web.browser_session_endpoint || (!agent && !apis?.length)))
    fail("web.disabled", "list an agent or API and remove browser join");
  if (web?.unscoped && !web.browser_session_endpoint)
    fail("web.unscoped", "set web.browser_session_endpoint");
  if (errors.length) throw new Error(`[next-poppy] ${errors.join("\n")}`);
}
