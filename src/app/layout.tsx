import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Self-hosted variable fonts (SIL OFL, licenses next to the files) so builds need no network.
const spaceGrotesk = localFont({
  src: "./fonts/space-grotesk-latin-wght-normal.woff2",
  weight: "300 700",
  variable: "--font-space-grotesk",
  display: "swap",
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-latin-wght-normal.woff2",
  weight: "100 800",
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Sightline | VALORANT & Game Changers Tactical Scouting Workbench",
  description:
    "VALORANT and Game Changers tactical scouting workbench built on GRID match data: test counter-smokes against recorded Operator duels, compare stage habits, and export sample-backed scouting reports.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${spaceGrotesk.variable} ${jetbrainsMono.variable} dark`}
    >
      <body className="min-h-[100dvh] bg-[#0a0b0e] text-[#edf1f7] selection:bg-[#00aeef]/30 selection:text-[#edf1f7]">
        {children}
      </body>
    </html>
  );
}
