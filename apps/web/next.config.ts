import type { NextConfig } from "next";
const config: NextConfig = {
  devIndicators: false,
  distDir:
    process.env.APP_MODE === "pilot" && process.env.NODE_ENV === "development"
      ? ".next-pilot"
      : ".next",
  async headers() {
    return [
      {
        source: "/app/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
    ];
  },
};
export default config;
