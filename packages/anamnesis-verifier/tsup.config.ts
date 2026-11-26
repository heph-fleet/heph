import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      crypto: "src/crypto.ts",
      types: "src/types.ts",
      verify: "src/verify.ts",
    },
    format: ["esm"],
    target: "es2022",
    platform: "neutral",
    dts: true,
    clean: true,
    sourcemap: false,
    external: ["viem"],
  },
  {
    entry: { cli: "bin/anamnesis.ts" },
    format: ["esm"],
    target: "node22",
    platform: "node",
    dts: false,
    clean: false,
    sourcemap: false,
    external: ["viem"],
  },
]);
