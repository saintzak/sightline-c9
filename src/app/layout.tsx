import type { Metadata } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-space-grotesk",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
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
