import { build } from "esbuild";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const common = {
  absWorkingDir: root, platform: "node", target: "node22", format: "esm",
  bundle: true, packages: "external", charset: "utf8", logLevel: "info",
};

// Both backend.ts and the CLI boot module defer main.ts until after applyEngineEnv.
// Keep that import native: external ESM dependencies execute at module evaluation.
await build({
  ...common, entryPoints: ["electron/src/backend.ts"], outfile: "electron/dist/backend.mjs",
  plugins: [{ name: "defer-server-main", setup(build) {
    build.onResolve({ filter: /\/main\.ts$/ }, args => {
      if (args.kind === "dynamic-import") return { path: "./server-main.mjs", external: true };
    });
  } }],
});
await build({
  ...common, entryPoints: ["server/src/main.ts"], outfile: "electron/dist/server-main.mjs",
  // These search adapters ship as TypeScript inside node_modules.
  alias: {
    "@juicesharp/rpiv-web-tools": join(root, "node_modules/@juicesharp/rpiv-web-tools"),
    "@juicesharp/rpiv-config": join(root, "node_modules/@juicesharp/rpiv-config/index.ts"),
  },
});
await build({
  ...common, entryPoints: ["server/src/lore-entry.mjs"], outfile: "electron/dist/lore-entry.mjs",
  // Lore reads its own package.json to report the extension version.
  define: { "import.meta.url": "loreSourceUrl" },
  banner: { js: 'const loreSourceUrl = new URL("../../vendor/lore-pi-extension/index.ts", import.meta.url).href;' },
});
