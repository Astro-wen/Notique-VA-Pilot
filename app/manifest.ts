import type { MetadataRoute } from "next";

/**
 * What a phone reads when Notique is put on the home screen. It opens by itself, without the bar of the browser, because
 * an iPhone shows notices only for an app that does. There it keeps its own sign in, so she signs in once more.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Notique",
    short_name: "Notique",
    start_url: "/",
    display: "standalone",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
