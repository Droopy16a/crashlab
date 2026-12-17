import type { Metadata } from "next";
import "@fontsource-variable/inter/index.css";
import "./globals.css";
import "./motion.css";

export const metadata: Metadata = {
  title: "Safewreck · Markets",
  description:
    "Simulate trades, replay Hyperliquid history and benchmark strategies under stress.",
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
