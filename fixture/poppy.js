import { createPoppyHandlers } from "next-poppy";

export const discovery = createPoppyHandlers({
  organization: { name: "Example", domain: "example.com" },
  oauth: process.env.TEST_ISSUER ? { issuer: process.env.TEST_ISSUER } : undefined,
});
