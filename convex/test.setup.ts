/// <reference types="vite/client" />
// Every Convex module for convex-test (tests and type declarations excluded).
export const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
