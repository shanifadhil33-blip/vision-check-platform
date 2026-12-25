import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vision Check Platform",
  description: "A quick check of your distance vision, using your computer and your phone.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-GB">
      <body className="min-h-full bg-neutral-950 font-sans text-neutral-100 antialiased">{children}</body>
    </html>
  );
}
