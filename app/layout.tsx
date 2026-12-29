import type { Metadata, Viewport } from "next";
import { Alegreya, Grenze_Gotisch } from "next/font/google";
import "./globals.css";

const display = Grenze_Gotisch({ variable: "--font-display", subsets: ["latin"], weight: ["400", "600"] });
const text = Alegreya({ variable: "--font-text", subsets: ["latin"] });

const description = "An original dark fantasy action game, played in the browser. Chapter One: The Last Watch.";

// Picture shown when a link to the game is shared.
const images = [
  {
    url: "/og.jpg",
    width: 1200,
    height: 630,
    type: "image/jpeg",
    alt: "A candle-crowned giant stands in a torchlit fort under a cloudy moon, beside the title Tallow.",
  },
];

export const metadata: Metadata = {
  metadataBase: new URL("https://berserk-roan.vercel.app"),
  title: "Tallow",
  description,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: "Tallow",
    locale: "en_US",
    url: "/",
    title: "Tallow: a dark fantasy action game in your browser",
    description,
    images,
  },
  twitter: {
    card: "summary_large_image",
    title: "Tallow: a dark fantasy action game in your browser",
    description,
    images,
  },
};
export const viewport: Viewport = { themeColor: "#070b0e" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable}`}>
      <body>{children}</body>
    </html>
  );
}
