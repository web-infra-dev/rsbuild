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

## Replace `output.cssModules.namedExport`

Use `css.namedExports` to enable named imports for CSS Modules with built-in CSS.

```diff title="rsbuild.config.ts"
export default {
-  output: {
-    cssModules: {
-      namedExport: true,
-    },
+  css: {
+    namedExports: true,
   },
};
```
