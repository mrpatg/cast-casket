/// <reference types="astro/client" />

/* Worker module imports (bundled by the Cloudflare Vite plugin), used by src/lib/og.ts: .bin is an ArrayBuffer, .wasm?module a compiled module. */
declare module '*.bin' {
  const data: ArrayBuffer;
  export default data;
}
declare module '*.wasm?module' {
  const mod: WebAssembly.Module;
  export default mod;
}
