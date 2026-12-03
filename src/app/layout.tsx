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
    "2D Gaussian KDE utility heatmaps, raycast Operator sightline profiling, DBSCAN signature setup detection, and interactive counter-strat simulation for VALORANT & Game Changers coaches.",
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
      <body className="min-h-[100dvh] bg-[#070b12] text-[#eef4fb] selection:bg-[#00aeef]/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
