import "@fontsource/instrument-serif/latin-400.css";
import "@fontsource/instrument-serif/latin-400-italic.css";
import "@fontsource-variable/manrope/index.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "./style.css";
import Client from "../features/client";
export const metadata = {
  title: "neoma. — Inteligensi rapat",
  manifest: "/manifest.webmanifest",
  icons: { apple: "/apple.png", icon: "/192.png" },
};
export const viewport = { themeColor: "#D7DACE", viewportFit: "cover" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body>
        <Client />
        {children}
      </body>
    </html>
  );
}
