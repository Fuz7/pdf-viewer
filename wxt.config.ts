import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineConfig } from "wxt";

// Optional, not committed: set OUT_DIR to build somewhere else, such as a
// Windows folder when developing in WSL.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

// pdf.js loads these at runtime, so they ship as plain files under pdfjs/.
const PDFJS = resolve("node_modules/pdfjs-dist");
const PDFJS_FOLDERS = ["cmaps", "standard_fonts", "wasm", "iccs"];
const PDFJS_FILES = ["LICENSE", "build/pdf.worker.min.mjs"];

// Reads the text on scanned pages, also loaded at runtime.
const TESSERACT_FILES = {
  "LICENSE": "tesseract.js-core/LICENSE",
  "worker.min.js": "tesseract.js/dist/worker.min.js",
  "core.wasm.js": "tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
  "eng.traineddata.gz": "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
};

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  outDir: process.env.OUT_DIR || ".output",
  webExt: { disabled: true }, // load the build in Chrome yourself
  manifest: {
    name: "PDF Resume",
    permissions: ["storage", "unlimitedStorage", "declarativeNetRequest", "webNavigation"],
    host_permissions: ["<all_urls>"],
    icons: { 16: "icons/16.png", 32: "icons/32.png", 48: "icons/48.png", 128: "icons/128.png" },
    action: {
      default_title: "PDF Resume",
      default_icon: { 16: "icons/16.png", 32: "icons/32.png", 48: "icons/48.png" },
    },
    content_security_policy: {
      // pdf.js decodes some image formats with WebAssembly.
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
    // Chrome only redirects web pages to extension pages listed here.
    web_accessible_resources: [{ resources: ["viewer.html"], matches: ["<all_urls>"] }],
  },
  hooks: {
    "build:publicAssets": (_wxt, files) => {
      const paths = [
        ...PDFJS_FILES,
        ...PDFJS_FOLDERS.flatMap((dir) => readdirSync(join(PDFJS, dir)).map((f) => `${dir}/${f}`)),
      ];
      for (const path of paths) {
        files.push({ absoluteSrc: join(PDFJS, path), relativeDest: `pdfjs/${path}` });
      }
      for (const [name, source] of Object.entries(TESSERACT_FILES)) {
        files.push({ absoluteSrc: resolve("node_modules", source), relativeDest: `tesseract/${name}` });
      }
    },
  },
});
