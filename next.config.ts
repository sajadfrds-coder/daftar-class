import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    // دور ۲۱ — خطاهای تایپ دیگر از بیلد رد نمی‌شوند
    ignoreBuildErrors: false,
  },
  reactStrictMode: false,
  // هدر X-Powered-By لازم نیست؛ صفحه کمی سبک‌تر می‌شود
  poweredByHeader: false,
  // مرحلهٔ ۱ (ارتقا) — سرصفحه‌های امنیتی پایه برای همهٔ مسیرها:
  //  • nosniff      → مرورگر نوع محتوا را حدس نمی‌زند (ضد XSS از مسیر آپلود)
  //  • X-Frame-Options → صفحه در iframe سایت دیگر باز نمی‌شود (ضد کلیک‌جکینگ)
  //  • Referrer-Policy → توکن‌های لینک (?s=…) به سایت دیگر درز نمی‌کنند
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(self), geolocation=(), payment=()",
          },
        ],
      },
    ];
  },
  // دسترسی رسمی مرورگر از دامنهٔ پیش‌نمایش پلتفرم (space-z.ai) به dev server
  allowedDevOrigins: [
    "preview-chat-1c3f995e-8ffd-493f-bc0c-5258ceda5a5d.space-z.ai",
    "*.space-z.ai",
  ],
};

export default nextConfig;
