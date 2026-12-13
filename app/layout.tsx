import type { Metadata } from "next";
import "@fontsource-variable/inter/index.css";
import "./globals.css";
import "./motion.css";

export const metadata: Metadata = {
  title: "MarketCrashLab · Markets",
  description:
    "Follow Binance Spot markets or practice with synthetic replay.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

