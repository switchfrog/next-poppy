import { poppyHeaders } from "next-poppy";

export default {
  basePath: process.env.BASE_PATH ?? "",
  ...(process.env.TEST_CACHE_COMPONENTS && { cacheComponents: true, partialPrefetching: true }),
  experimental: { cpus: 2 },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Cache-Control", value: "public, s-maxage=600" },
          { key: "Vercel-CDN-Cache-Control", value: "public, s-maxage=600" },
          { key: "Cloudflare-CDN-Cache-Control", value: "public, s-maxage=600" },
          { key: "Netlify-CDN-Cache-Control", value: "public, s-maxage=600" },
        ],
      },
      ...poppyHeaders(),
    ];
  },
};
