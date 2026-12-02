import type { Metadata } from "next";
import { Anton, JetBrains_Mono, Inter } from "next/font/google";
import "./globals.css";
import Navbar from "@/components/Navbar";
import { SITE_NAME } from "@/lib/pageTitle";

const anton = Anton({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-anton",
});

const jetbrainsMono = JetBrains_Mono({
  weight: ["400", "700", "800"],
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
});

const inter = Inter({
  weight: ["400", "500", "700"],
  subsets: ["latin"],
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  description: "UFC fight analysis and betting recommendations",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${anton.variable} ${jetbrainsMono.variable} ${inter.variable}`}
    >
      <body className="font-body bg-ufc-black text-white antialiased">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-white focus:text-ufc-black focus:px-4 focus:py-2 focus:font-mono focus:text-label-md"
        >
          SKIP TO CONTENT
        </a>
        <Navbar />
        <main id="main" tabIndex={-1} className="max-w-6xl mx-auto px-4 sm:px-7 py-7 focus:outline-none">
          {children}
        </main>
      </body>
    </html>
  );
}
