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

Built-in CSS supports both default and named imports by default. To keep the named-only behavior of `output.cssModules.namedExport: true`, set `css.modules.namedExports: true`.

```diff title="rsbuild.config.ts"
export default {
-  output: {
-    cssModules: {
-      namedExport: true,
+  css: {
+    modules: {
+      namedExports: true,
     },
   },
};
```

## Replace `output.cssModules.localIdentName`

Use `css.modules.localIdentName` to customize the class name template with built-in CSS.

```diff title="rsbuild.config.ts"
export default {
-  output: {
-    cssModules: {
+  css: {
+    modules: {
       localIdentName: 'app-[local]',
     },
   },
};
```
