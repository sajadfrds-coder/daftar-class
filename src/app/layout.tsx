import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { ThemeProvider } from "next-themes";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const vazirmatn = localFont({
  src: "../fonts/Vazirmatn-Variable.woff2",
  display: "swap",
  variable: "--font-vazir",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "دفتر کلاس — مدیریت کلاس‌های اسپانیایی",
  description:
    "ثبت جلسات و تکالیف کلاس زبان اسپانیایی، ارسال چک‌لیست تکلیف به شاگردها، دریافت تکلیف از درایو و گزارش‌گیری",
  icons: {
    icon: "/logo.svg",
    apple: "/icons/icon-192.png",
  },
  // PWA — نصب روی گوشی مثل اپ
  manifest: "/manifest.webmanifest",
  // لینک‌های شاگردها نباید در موتورهای جستجو ایندکس شوند
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#b3542e",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fa" dir="rtl" suppressHydrationWarning>
      <body
        className={`${vazirmatn.variable} font-sans antialiased bg-background text-foreground`}
      >
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
          {children}
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
