import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const outDir = path.join(ROOT, "apps", "web", "desk-ui");
fs.mkdirSync(outDir, { recursive: true });

const watch = process.argv.includes("--watch");

// Patch glisse pointer event guard for environments without native PointerEvent
// (e.g. jsdom where synthetic MouseEvent has pointerId === undefined === gesture?.id)
const glisseGuardPlugin = {
  name: "glisse-pointer-guard",
  setup(build) {
    build.onLoad({ filter: /node_modules[\\/]glisse[\\/]dist[\\/]index\.js$/ }, async (args) => {
      let contents = await fs.promises.readFile(args.path, "utf8");
      contents = contents.replace(
        /if\s*\(event\.pointerId\s*!==\s*gesture\?\.id\)\s*return;/g,
        "if (!gesture || event.pointerId !== gesture.id) return;"
      );
      return { contents, loader: "js" };
    });
  },
};

const options = {
  entryPoints: [path.join(ROOT, "desk-src", "main.tsx")],
  bundle: true,
  format: "iife",
  target: ["es2022"],
  outfile: path.join(outDir, "desk.js"),
  jsx: "automatic",
  minify: !watch,
  sourcemap: false,
  define: {
    "process.env.NODE_ENV": JSON.stringify(watch ? "development" : "production"),
  },
  loader: {
    ".css": "css",
  },
  plugins: [glisseGuardPlugin],
  logLevel: "info",
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log("Watching desk-src/...");
} else {
  await esbuild.build(options);
}
