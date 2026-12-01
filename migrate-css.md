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

Set `css.modules.exportsConvention` to choose which keys a CSS Module exports. For example, `'camel-case-only'` exposes `.foo-bar` as `styles.fooBar`.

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

For a class named `.foo2bar`, the old camel-case settings capitalized the letter after the digit. Built-in CSS leaves it lowercase.

```diff title="index.js"
 import styles from './style.module.css';
-document.body.className = styles.foo2Bar;
+document.body.className = styles.foo2bar;
```

### Migrating `'dashes'` and `'dashesOnly'`

To keep using `styles.fooBar` for `.foo-bar`, choose the camel-case setting that matches your existing code.

- Choose `'camel-case'` to keep both `styles.fooBar` and `styles['foo-bar']`.
- Choose `'camel-case-only'` if you only need `styles.fooBar`.

With built-in CSS, `'dashes'` and `'dashes-only'` produce dash-separated keys. If you choose either setting, access `.foo-bar` by its CSS spelling.

```diff title="index.js"
 import styles from './style.module.css';
-document.body.className = styles.fooBar;
+document.body.className = styles['foo-bar'];
```

The two settings differ when the CSS name uses camel case. For `.fooBar`, `'dashes'` exports both `styles.fooBar` and `styles['foo-bar']`. With `'dashes-only'`, use `styles['foo-bar']`.

## Migrate `output.cssModules.mode`

Move `'local'`, `'global'`, or `'pure'` to `css.modules.mode`. The default is `'local'`.

In `'global'` mode, use `:local(...)` for classes that should stay locally scoped.
In `'pure'` mode, every selector in a CSS Module must contain a local class or ID. For example, `.button :global(.icon)` is valid, while `body` alone fails the build.

```diff title="rsbuild.config.ts"
export default {
-  output: {
-    cssModules: {
+  css: {
+    modules: {
       mode: 'global',
     },
   },
};
```
