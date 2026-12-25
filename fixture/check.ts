import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

const [major, router] = process.argv.slice(2);
if ((major !== "15" && major !== "16") || (router !== "app" && router !== "pages")) {
  throw new Error("Usage: node fixture/check.ts <15|16> <app|pages>");
}

const cwd = mkdtempSync(join(tmpdir(), "next-poppy-"));
const port = process.env.NEXT_POPPY_TEST_PORT ?? "3118";
const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: "1",
  NEXT_POPPY_TEST_PORT: port,
  PAGES_ONLY: router === "pages" ? "1" : "",
  BASE_PATH: router === "pages" ? "/store" : "",
  TEST_CACHE_COMPONENTS: major === "16" && router === "app" ? "1" : "",
  TEST_ISSUER: "",
  POPPY_ENABLED: "false",
  POPPY_HOSTS: "example.com, example.com:8443",
};
const next = join(cwd, "node_modules/next/dist/bin/next");

try {
  for (const name of ["pages", "public", "next.config.ts", "poppy.ts"]) {
    cpSync(`fixture/${name}`, join(cwd, name), { recursive: true });
  }
  if (router === "app") cpSync("fixture/app", join(cwd, "app"), { recursive: true });
  cpSync("fixture/middleware.ts", join(cwd, major === "16" ? "proxy.ts" : "middleware.ts"));
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
  writeFileSync(join(cwd, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true } }));
  const filename = execFileSync(
    "npm",
    ["pack", "--foreground-scripts=false", "--silent", "--pack-destination", cwd],
    { encoding: "utf8" },
  ).trim();
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      `./${filename}`,
      `next@${major}`,
      "react@19",
      "react-dom@19",
      "next-intl@4",
      "typescript@5.9.3",
      "@types/node@24",
      "@types/react@19",
    ],
    { cwd, env, stdio: "inherit" },
  );
  execFileSync(process.execPath, [next, "build"], { cwd, env, stdio: "inherit" });
  env.POPPY_ENABLED = "true";
  for (const issuer of ["", "https://auth.example.com"]) {
    env.TEST_ISSUER = issuer;
    const server = spawn(process.execPath, [next, "start", "-H", "127.0.0.1", "-p", port], {
      cwd,
      env,
      stdio: "inherit",
    });
    try {
      const deadline = Date.now() + 15000;
      while (server.exitCode === null) {
        if (Date.now() > deadline) throw new Error("Next.js did not become ready");
        const response = await fetch(`http://127.0.0.1:${port}${env.BASE_PATH}/robots.txt`).catch(
          () => null,
        );
        if (response?.ok) break;
        await setTimeout(100);
      }
      if (server.exitCode !== null) throw new Error("Next.js exited before startup");
      execFileSync(
        process.execPath,
        ["node_modules/vitest/vitest.mjs", "run", "--no-fsModuleCache", "fixture/live.spec.ts"],
        { env, stdio: "inherit" },
      );
    } finally {
      if (server.kill()) await once(server, "exit");
    }
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
