# Migrating to the new CSS options

This guide shows how to migrate your existing Rsbuild CSS configuration to the new `css` options.

## Migrate `output.injectStyles: true`

For web builds, replace `output.injectStyles: true` with `css.exportType: 'style'`.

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

Rename `output.cssModules.namedExport` to `css.modules.namedExports`. Keep `true` for named exports only.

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

Move your class name template to `css.modules.localIdentName`. If it includes a hash, generated class names can change even with the same template.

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

Move `output.cssModules.exportLocalsConvention` to `css.modules.exportsConvention` and update the option value.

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

When migrating either camel-case setting, update any `styles.foo2Bar` references for the CSS class `.foo2bar`.

```diff title="index.js"
 import styles from './style.module.css';
-document.body.className = styles.foo2Bar;
+document.body.className = styles.foo2bar;
```

### Migrating `'dashes'` and `'dashesOnly'`

For a class named `.foo-bar`, these mappings preserve the existing JavaScript keys.

| Old value      | New value           |
| -------------- | ------------------- |
| `'dashes'`     | `'camel-case'`      |
| `'dashesOnly'` | `'camel-case-only'` |

If you keep `'dashes'` or rename `'dashesOnly'` to `'dashes-only'`, `.foo-bar` no longer exports the `fooBar` key. Update any code that reads it.

```diff title="index.js"
 import styles from './style.module.css';
-document.body.className = styles.fooBar;
+document.body.className = styles['foo-bar'];
```

For an existing camel-case class such as `.navItem`, `'dashes'` adds the key `styles['nav-item']`. Switching from `'dashesOnly'` to `'dashes-only'` requires changing `styles.navItem` to `styles['nav-item']`.

## Migrate `output.cssModules.mode`

Move `output.cssModules.mode` to `css.modules.mode` and keep the same value for `'local'`, `'global'`, or `'pure'`.

```diff title="rsbuild.config.ts"
export default {
-  output: {
-    cssModules: {
+  css: {
+    modules: {
       mode: 'pure',
     },
   },
};
```

The legacy `'icss'` value and per-file mode callback have no direct equivalent in `css.modules.mode`.

## Migrate `output.cssModules.auto: false`

Replace `output.cssModules.auto: false` with `css.modules: false` to disable CSS Modules for built-in CSS.

```diff title="rsbuild.config.ts"
export default {
-  output: {
-    cssModules: {
-      auto: false,
-    },
+  css: {
+    modules: false,
  },
};
```

## Migrate custom `output.cssModules.auto` conditions

A regular expression or function in `output.cssModules.auto` replaced the default filename check. Use `css.modules.include` to match additional files while keeping `.module.*` and `.modules.*` as CSS Modules.

For example, to also match files such as `button.scoped.css` and `card.scoped.scss`, specify just the extra pattern.

```diff title="rsbuild.config.ts"
export default {
-  output: {
-    cssModules: {
-      auto: /\.(?:modules?|scoped)\.[^.]+$/,
+  css: {
+    modules: {
+      include: [/\.scoped\.[^.]+$/],
     },
   },
};
```

Strings match path prefixes. To include a directory, use an absolute path with a trailing separator, such as `path.join(import.meta.dirname, 'src/components') + path.sep`. A function receives only the resource path, without the query or fragment.

Use `css.modules.exclude` to treat matching files as ordinary CSS. It takes precedence over both the default filename patterns and `include`. For example, `exclude: [/[\\/]legacy\.module\.css$/]` keeps the original class names in `legacy.module.css`, including when imported with `?inline`.

To enable CSS Modules for all stylesheets outside `node_modules`, combine `include` and `exclude`.

```diff title="rsbuild.config.ts"
export default {
-  output: {
-    cssModules: {
-      auto: (file) => !/[\\/]node_modules[\\/]/.test(file),
+  css: {
+    modules: {
+      include: [/.*/],
+      exclude: [/[\\/]node_modules[\\/]/],
     },
   },
};
```

## Inline CSS Modules

The legacy CSS pipeline kept class names such as `.button` unchanged in the CSS text returned by `.module.css?inline`. With `css: true`, that text uses the same scoped class names as the module's JavaScript export.

**Fixed class names.** If your markup uses `class="button"` and the stylesheet only needs fixed class names, rename `button.module.css` to `button.css` and update the import.

```diff title="index.js"
-import cssText from './button.module.css?inline';
+import cssText from './button.css?inline';
```

**Locally scoped classes.** Keep the `?inline` import for the CSS text and read the class name from the same file without the query.

```diff title="index.js"
 import cssText from './button.module.css?inline';
+import styles from './button.module.css';

 styleElement.textContent = cssText;
-button.className = 'button';
+button.className = styles.button;
```

## Unused local classes in CSS Modules

With the legacy CSS pipeline, importing `./button.module.css` for its side effects kept its local styles in the output. With `css: true`, production builds can remove rules for unused local classes. For example, if an HTML template uses a stable class name such as `button` directly, Rsbuild cannot track that use and may remove the `.button` rule.

If JavaScript sets the class name, use the CSS Module export so Rsbuild can track it.

```diff title="index.js"
-import './button.module.css';
-button.className = 'button';
+import styles from './button.module.css';
+button.className = styles.button;
```

If your templates rely on stable class names, set `removeUnusedLocalIdents` to `false` to preserve those rules and keep the rest of CSS minification enabled.

```ts title="rsbuild.config.ts"
export default {
  css: true,
  output: {
    minify: {
      cssOptions: {
        removeUnusedLocalIdents: false,
      },
    },
  },
};
```
