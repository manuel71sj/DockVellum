import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: process.env.DOCKERVELLUM_STANDALONE === "1" ? "standalone" : undefined,
};

export default nextConfig;
