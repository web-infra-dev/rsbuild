# Migrating to the new CSS options

This guide shows how to migrate your existing Rsbuild CSS configuration to the new `css` options.

## Replace `output.emitCss: true`

To emit a separate stylesheet in a web build, use `css.exportType: 'link'`.

```diff title="rsbuild.config.ts"
export default {
-  output: {
-    emitCss: true,
+  css: {
+    exportType: 'link',
   },
};
```
