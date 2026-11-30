# Migrating to the new CSS options

This guide shows how to migrate your existing Rsbuild CSS configuration to the new `css` options.

## Migrate `output.injectStyles: true`

For web builds that use `output.injectStyles: true` to inject CSS into `<style>` elements, use `css.exportType: 'style'` with built-in CSS.

```diff title="rsbuild.config.ts"
export default {
-  output: {
-    injectStyles: true,
+  css: {
+    exportType: 'style',
   },
};
```

## Migrate `tools.cssLoader.exportType: 'string'`

To import compiled CSS as a string, use `css.exportType: 'text'` with built-in CSS.

```diff title="rsbuild.config.ts"
export default {
-  tools: {
-    cssLoader: {
-      exportType: 'string',
-    },
+  css: {
+    exportType: 'text',
   },
};
```
