import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier/flat";
import globals from "globals";

export default defineConfig([
  globalIgnores(["tmp/", "apps-script/GeneratedConfig.js"]),
  js.configs.recommended,
  {
    files: ["*.config.mjs", "{scripts,tests}/**/*.mjs"],
    languageOptions: { globals: globals.nodeBuiltin },
    rules: { "no-unused-vars": ["error", { ignoreRestSiblings: true }] },
  },
  {
    files: ["app/**/*.js"],
    ignores: ["app/service-worker.js"],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["app/appearance.js"],
    languageOptions: { sourceType: "script" },
  },
  {
    files: ["app/service-worker.js"],
    languageOptions: { globals: globals.serviceworker, sourceType: "script" },
  },
  {
    files: ["apps-script/**/*.js"],
    languageOptions: { sourceType: "script" },
    // Apps Script supplies service globals and calls top-level functions across files.
    rules: { "no-undef": "off", "no-unused-vars": ["error", { vars: "local" }] },
  },
  prettier,
]);
