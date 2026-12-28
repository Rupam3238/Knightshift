import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Knightshift",
  description: "A simple, real-time collaborative Pomodoro room.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
