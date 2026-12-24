import { parseOptions, PoppyConfigError } from "poppy-core";
import type { PoppyConfig } from "./config.js";

export function parseConfig(input: PoppyConfig) {
  if (!input?.organization) {
    throw new Error(
      "[next-poppy] Set organization.name and organization.domain in createPoppyHandlers",
    );
  }
  const { organization, oauth, hosts, manageOAuthRoute = true, supported_versions } = input;
  try {
    const parsed = parseOptions(
      {
        ...input,
        hosts: supported_versions ? undefined : hosts,
        manageOAuthRoute:
          manageOAuthRoute === false && oauth?.scopes_supported ? true : manageOAuthRoute,
        auth: input.auth ?? (oauth && !oauth.disabled && input.web?.unscoped ? {} : undefined),
      },
      { rootOnly: true, allowPausedScopes: true },
    );
    return {
      ...parsed,
      manageOAuthRoute,
      hosts:
        supported_versions && hosts !== undefined
          ? parseOptions({ organization, hosts }).hosts
          : parsed.hosts,
    };
  } catch (error) {
    if (!(error instanceof PoppyConfigError)) throw error;
    const issues = [error.message.replace(/\[(\d+)\]/g, ".$1")];
    if (error.field === "organization.domain") {
      if (typeof organization.name !== "string" || !organization.name.trim())
        issues.unshift("organization.name: expected non-empty text");
      if (Array.isArray(hosts) && !hosts.length) issues.push("hosts: expected a non-empty array");
    }
    throw new TypeError(`[next-poppy] Invalid config: ${issues.join("\n")}`);
  }
}
