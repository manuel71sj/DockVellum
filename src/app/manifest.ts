import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "DockVellum",
    short_name: "DockVellum",
    description: "도면·문서 공유 및 뷰어 워크벤치",
    start_url: "/",
    display: "standalone",
    background_color: "#0F1317",
    theme_color: "#0F1317",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
