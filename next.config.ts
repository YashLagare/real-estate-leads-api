import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep API responses clean and avoid trailing-slash redirects on webhooks
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
