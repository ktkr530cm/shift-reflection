import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  title: "ファミシフト AI | 異なる勤務表画像を読み取って家族で共有するシフトアプリ",
  description:
    "病院・店舗・バイトなどバラバラな形式の勤務表画像をGemini AIで解析し、任意の人のシフトを抽出して家族全員の共通カレンダーに反映・共有できます。",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ja">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
