import type { Metadata, Viewport } from "next";
import { Alegreya, Grenze_Gotisch } from "next/font/google";
import "./globals.css";

const display = Grenze_Gotisch({ variable: "--font-display", subsets: ["latin"], weight: ["400", "600"] });
const text = Alegreya({ variable: "--font-text", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Tallow",
  description: "An original dark fantasy action game, played in the browser. Chapter One: The Last Watch.",
};
export const viewport: Viewport = { themeColor: "#070b0e" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable}`}>
      <body>{children}</body>
    </html>
  );
}
