import postcssrc from 'postcss-load-config';
import { createRsbuild } from '../src';

rs.mock('postcss-load-config', () => ({
  default: rs.fn(() => Promise.resolve({ plugins: [] })),
}));

it('should load the PostCSS config once per instance across CSS modes', async () => {
  const init = async () => {
    const rsbuild = await createRsbuild({
      config: {
        environments: {
          legacy: { css: false },
          builtin: { css: true },
        },
      },
    });
    await rsbuild.initConfigs();
  };

  await init();
  expect(postcssrc).toHaveBeenCalledTimes(1);
  await init();
  expect(postcssrc).toHaveBeenCalledTimes(2);
});
