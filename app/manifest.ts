import type { MetadataRoute } from "next";

/** What a phone reads when Notique is put on the home screen. It opens in the browser, where she is already signed in. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Notique",
    short_name: "Notique",
    start_url: "/",
    display: "browser",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
