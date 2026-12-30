import type { Metadata } from "next";
import { Geist, Geist_Mono, Outfit } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import { MotionConfig } from "motion/react";
import { SessionCacheGuard } from "@/components/providers/session-cache-guard";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/** Headings and figures only (architecture/brand-assets.md). */
const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
  weight: "600",
});

const DESCRIPTION = "Omnitarget reads your Shopify store, shows what brings new customers in, and writes ad briefs from the facts in your own shop.";

export const metadata: Metadata = {
  // Resolves the relative asset URLs below to absolute ones for crawlers,
  // anchored to wherever this deployment is actually served.
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "https://app.omnitarget.co"),
  // Every page names itself; this is the frame around that name.
  title: { default: "Omnitarget", template: "%s | Omnitarget" },
  description: DESCRIPTION,
  icons: {
    icon: [{ url: "/brand/favicon/favicon.svg", type: "image/svg+xml" }, { url: "/brand/favicon/favicon.ico", sizes: "any" }],
    apple: "/brand/favicon/apple-touch-icon.png",
  },
  openGraph: {
    title: "Omnitarget",
    description: DESCRIPTION,
    url: "https://omnitarget.co",
    siteName: "Omnitarget",
    images: [{ url: "/brand/social/omnitarget-og-image-1200x630.jpg", width: 1200, height: 630, alt: "Omnitarget" }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Omnitarget",
    description: DESCRIPTION,
    images: ["/brand/social/omnitarget-og-image-1200x630.jpg"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <ClerkProvider>
      <html
        lang="en"
        className={`${geistSans.variable} ${geistMono.variable} ${outfit.variable} h-full antialiased`}
      >
        <body className="min-h-full flex flex-col bg-background text-foreground antialiased">
          {/* Respect the OS "reduce motion" setting across every motion component.
              `user` keeps opacity fades but disables transform/layout animation. */}
          <SessionCacheGuard />
          <MotionConfig reducedMotion="user">{children}</MotionConfig>
        </body>
      </html>
    </ClerkProvider>
  );
}
