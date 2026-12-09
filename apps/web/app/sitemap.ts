import type { MetadataRoute } from "next";

const SITE_URL = "https://www.optionpilot.tech";

export default function sitemap(): MetadataRoute.Sitemap {
  return [`${SITE_URL}/`, `${SITE_URL}/privacy`, `${SITE_URL}/auth/sign-in`, `${SITE_URL}/auth/sign-up`].map((url) => ({ url }));
}
