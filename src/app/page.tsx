import { Suspense } from "react";
import App from "@/components/app";

export default function Page() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-background">
          <div className="text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-primary flex items-center justify-center mx-auto">
              <div className="w-7 h-7 rounded-full border-[3px] border-white/30 border-t-white animate-spin" />
            </div>
            <p className="text-muted-foreground text-sm">در حال بارگذاری…</p>
          </div>
        </div>
      }
    >
      <App />
    </Suspense>
  );
}
