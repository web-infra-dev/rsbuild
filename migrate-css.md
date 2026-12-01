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

## Migrate `output.cssModules.exportLocalsConvention`

Use `css.modules.exportsConvention` to control the keys a CSS Module exports to JavaScript. The new default, `'camel-case'`, exposes `.foo-bar` as both `styles['foo-bar']` and `styles.fooBar`, just like the old `'camelCase'` default. To keep only the original spelling, change `'asIs'` to `'as-is'`.

```diff title="rsbuild.config.ts"
export default {
-  output: {
-    cssModules: {
-      exportLocalsConvention: 'camelCaseOnly',
+  css: {
+    modules: {
+      exportsConvention: 'camel-case-only',
     },
   },
};
```

- **Names containing digits.** For `.foo2bar`, the old `'camelCase'` and `'camelCaseOnly'` options exposed `styles.foo2Bar`. With `'camel-case'` or `'camel-case-only'`, use `styles.foo2bar`.
- **Projects using `'dashes'` or `'dashesOnly'`.** The old options converted dash-separated names to camel case (`foo-bar` → `fooBar`). The new `'dashes'` and `'dashes-only'` options convert names to kebab case (`fooBar` → `foo-bar`). Both versions of `'dashes'` also keep the original key. If your CSS uses dash-separated names and your JavaScript uses camel-case keys, use `'camel-case'` or `'camel-case-only'`.
