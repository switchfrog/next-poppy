import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { discovery } from "./poppy";

const intl = createMiddleware({ locales: ["en", "de"], defaultLocale: "en" });

export default function middleware(request: NextRequest): Response {
  const { pathname } = request.nextUrl;
  if (process.env.PAGES_ONLY) {
    const response = discovery.proxy(request);
    if (response) return response;
  }
  if (/^\/(?:\.well-known|en|de)\//.test(pathname)) return NextResponse.next();
  if (pathname === "/private") return NextResponse.redirect(new URL("/login", request.url));
  return intl(request);
}

export const config = { matcher: ["/((?!_next|robots.txt|sitemap.xml).*)"] };
