import type { Metadata } from "next";
import "./globals.css";
import "./ultimate.css";
import "./online.css";
import "./account.css";
import "./club.css";

export const metadata: Metadata = {
  title: "Ultimate Teddy Chess!",
  description: "Play TeddyChess with Teddy or a friend. Create your UTC account, share a room code, and play online together.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
