type Extension = { version: string; endpoint?: string | undefined; [field: string]: unknown };

/** Public discovery declarations. Never include secrets or credentials. */
export interface PoppyConfig {
  organization: {
    /** Public company name. */
    name: string;
    /** Bare host, including a non-default port. */
    domain: string;
    /** HTTPS URL of the company logo. */
    logo_uri?: string | undefined;
  };
  /** Replaces the default [organization.domain]. Include the primary host to keep it. */
  hosts?: readonly string[] | undefined;
  /** Set false to return 404 on managed routes. Defaults to true. */
  enabled?: boolean | undefined;
  /** Set false to pass OAuth metadata through in proxy mode. Omit the OAuth route file too. */
  manageOAuthRoute?: boolean | undefined;
  /** Only the frozen 1.0 discovery format is supported. */
  protocol_version?: "1.0" | undefined;
  /** Other protocol versions served at same-host HTTPS URLs. */
  supported_versions?: Readonly<Record<string, string>> | undefined;
  /** Defaults to ordinary signed-out browsing. */
  web?:
    | {
        /** Request agent/API-only access instead of browser join. */
        disabled?: boolean | undefined;
        /** Browser sign-in grants full account access. Requires browser join. */
        unscoped?: boolean | undefined;
        /** HTTPS base URL of an existing browser join flow, without a trailing slash. */
        browser_session_endpoint?: string | undefined;
      }
    | undefined;
  /** Existing interfaces that accept Poppy-Session. */
  apis?:
    | readonly {
        /** API description or MCP server. */
        type: "openapi" | "mcp";
        /** HTTPS OpenAPI document or MCP endpoint. */
        url: string;
        /** Tasks this interface supports. */
        description: string;
      }[]
    | undefined;
  /** Conversation channels. Only Poppy protocols can require advance sign-in. */
  agent?:
    | {
        protocols: readonly {
          type: string;
          endpoint: string;
          description: string;
          access?: "session" | "signed_in" | undefined;
        }[];
      }
    | undefined;
  /** Existing HTTPS endpoint for task coverage, skills and feedback. */
  tasks?: { endpoint: string } | undefined;
  /** Protocol or domain-prefixed extension names, each with one entry per major version. */
  extensions?: Readonly<Record<string, readonly Extension[]>> | undefined;
  /** Scope descriptions and impact hints. Set the issuer and sign-in policy under oauth. */
  auth?:
    | {
        scopes?: Readonly<Record<string, string>> | undefined;
        scope_hints?:
          | Readonly<
              Record<
                string,
                {
                  changes: "none" | "reversible" | "irreversible";
                  personal_data: boolean;
                }
              >
            >
          | undefined;
      }
    | undefined;
  /** Omit when there is no issuer. This does not implement sign-in. */
  oauth?:
    | {
        /** Exact HTTPS issuer identifier, including any trailing slash in the server metadata. */
        issuer: string;
        /** Keep the issuer identity but offer agents no sign-in. */
        disabled?: boolean | undefined;
        /** OAuth scope tokens for the protected resource. */
        scopes_supported?: readonly string[] | undefined;
      }
    | undefined;
}
