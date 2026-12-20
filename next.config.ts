import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Keep a running comparison build intact while developing a new local version.
  distDir: process.env.PZ_DIST_DIR || '.next',
};

export default nextConfig;
