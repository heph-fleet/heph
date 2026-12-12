import { defineConfig } from "tsup";

// Bundles the private workspace package @heph/shared (chains, ABIs, addresses) into the output,
// so the published package has no workspace-only dependency. viem stays external.
export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      "keystore/index": "src/keystore/index.ts",
      "types/index": "src/types/index.ts",
    },
    format: ["esm"],
    target: "node22",
    platform: "node",
    dts: true,
    clean: true,
    sourcemap: false,
    noExternal: ["@heph/shared"],
    external: ["viem"],
  },
  {
    entry: { forge: "bin/forge.ts" },
    format: ["esm"],
    target: "node22",
    platform: "node",
    dts: false,
    clean: false,
    noExternal: ["@heph/shared"],
    external: ["viem"],
  },
]);
