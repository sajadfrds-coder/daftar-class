import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // هدر X-Powered-By لازم نیست؛ صفحه کمی سبک‌تر می‌شود
  poweredByHeader: false,
  // دسترسی رسمی مرورگر از دامنهٔ پیش‌نمایش پلتفرم (space-z.ai) به dev server
  allowedDevOrigins: [
    "preview-chat-1c3f995e-8ffd-493f-bc0c-5258ceda5a5d.space-z.ai",
    "*.space-z.ai",
  ],
};

export default nextConfig;
