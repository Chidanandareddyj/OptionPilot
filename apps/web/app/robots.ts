import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/dashboard", "/account/", "/organization/"] },
    sitemap: "https://www.optionpilot.tech/sitemap.xml",
  };
}
