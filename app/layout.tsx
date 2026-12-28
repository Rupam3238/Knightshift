import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BetterPomo — Shared focus room",
  description: "A simple, real-time collaborative Pomodoro room.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
