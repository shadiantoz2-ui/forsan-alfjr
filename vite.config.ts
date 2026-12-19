// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// Never allow a secret key pasted into VITE_SUPABASE_PUBLISHABLE_KEY to reach the browser bundle or break auth.
if (
  process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]?.startsWith("sb_secret_") &&
  process.env["SUPABASE_PUBLISHABLE_KEY"]?.startsWith("sb_publishable_")
) {
  process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] = process.env["SUPABASE_PUBLISHABLE_KEY"];
}

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
    router: {
      codeSplittingOptions: {
        // Keep errorComponent, pendingComponent, and notFoundComponent inline with the route so
        // error boundaries never fail on a lazy ?tsr-split=errorComponent network import.
        defaultBehavior: [["component"]],
      },
    },
  },
  nitro: {
    preset: "node-server",
  },
  vite: {
    server: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
    },
    resolve: {
      dedupe: [
        "@tanstack/react-router",
        "@tanstack/router-core",
        "@tanstack/react-start",
        "@tanstack/react-start-client",
      ],
    },
    optimizeDeps: {
      include: [
        "@tanstack/react-router",
        "@tanstack/react-query",
        "firebase/app",
        "firebase/auth",
        "firebase/firestore",
        "sonner",
        "clsx",
        "tailwind-merge",
        "class-variance-authority",
        "zod",
        "@radix-ui/react-alert-dialog",
        "@radix-ui/react-dialog",
        "@radix-ui/react-label",
        "@radix-ui/react-slot",
        "@radix-ui/react-switch",
      ],
    },
  },
});
