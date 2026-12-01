/** Identifies the build this bundle came from; written to version.json at build time. */
declare const __BUILD_ID__: string;

// Minimal typings for the two Node modules wxt.config.ts uses (@types/node isn't installed).
declare module "node:fs" {
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function writeFileSync(path: string, data: string): void;
}
declare module "node:path" {
  export function join(...parts: string[]): string;
}

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent<object, object, unknown>;
  export default component;
}
