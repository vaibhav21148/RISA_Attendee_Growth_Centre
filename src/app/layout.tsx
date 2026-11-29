import type { Metadata } from "next";
import "@fontsource-variable/archivo/wdth.css";
import "@fontsource/archivo-narrow/500.css";
import "@fontsource/archivo-narrow/700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "CampusFest Growth Center",
  description: "Attendee growth command center with an AI growth copilot",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full">
      <body className="h-full">{children}</body>
    </html>
  );
}
