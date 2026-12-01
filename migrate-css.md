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

Move the setting to `css.modules.exportsConvention`.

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

| Old value               | New value                | JavaScript keys for `.foo-bar`          |
| ----------------------- | ------------------------ | --------------------------------------- |
| `'asIs'`                | `'as-is'`                | `styles['foo-bar']`                     |
| `'camelCase'` (default) | `'camel-case'` (default) | `styles['foo-bar']` and `styles.fooBar` |
| `'camelCaseOnly'`       | `'camel-case-only'`      | `styles.fooBar`                         |

### Class names containing digits

The new camel-case options preserve the lowercase `b` in `.foo2bar`.

```diff title="index.js"
 import styles from './style.module.css';
-document.body.className = styles.foo2Bar;
+document.body.className = styles.foo2bar;
```

### Projects using `'dashes'` or `'dashesOnly'`

The old options turned `foo-bar` into `fooBar`. The new options turn `fooBar` into `foo-bar`. Both versions of `'dashes'` also export the original key.

If you switch from `'dashesOnly'` to `'dashes-only'`, update how you access `.foo-bar`.

```diff title="index.js"
 import styles from './style.module.css';
-document.body.className = styles.fooBar;
+document.body.className = styles['foo-bar'];
```

To keep using `styles.fooBar` for `.foo-bar`, choose `'camel-case'` or `'camel-case-only'`.
