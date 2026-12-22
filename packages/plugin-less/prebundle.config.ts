import { join } from 'node:path';
import { replaceFileContent } from '@scripts/config/prebundle';
import type { Config } from 'prebundle';

export default {
  prettier: true,
  dependencies: [
    // prebundle less types
    {
      name: 'less',
      dtsOnly: true,
      // bundle namespace child (hoisting) not supported yet
      beforeBundle: () => {
        replaceFileContent(
          join(process.cwd(), 'node_modules/@types/less/index.d.ts'),
          (content) =>
            `${content.replace(/declare module "less" {\s+export = less;\s+}/, 'export = Less;')}`,
        );
      },
    },
  ],
} satisfies Config;
