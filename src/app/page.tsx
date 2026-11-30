import { Suspense } from "react";
import App from "@/components/app";

export default function Page() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-background">
          <div className="text-center space-y-3">
            <div className="w-10 h-10 rounded-full border-4 border-primary border-t-transparent animate-spin mx-auto" />
            <p className="text-muted-foreground text-sm">در حال بارگذاری دفتر کلاس…</p>
          </div>
        </div>
      }
    >
      <App />
    </Suspense>
  );
}
