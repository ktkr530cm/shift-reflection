"use client";

import React, { useEffect } from "react";

export function Providers({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // 開発環境やHTTP環境での登録失敗は無視
      });
    }
  }, []);

  return <>{children}</>;
}
