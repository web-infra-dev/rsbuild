import { createRsbuild, type RsbuildPlugin } from '@rsbuild/core';
import { matchRules } from '@scripts/test-helper';
import { pluginTailwindcss } from '../src';

describe('plugin-tailwindcss', () => {
  it('should add tailwindcss loader to CSS rule', async () => {
    const rsbuild = await createRsbuild({
      config: {
        plugins: [pluginTailwindcss()],
      },
    });

    const rspackConfigs = await rsbuild.initConfigs();
    expect(matchRules(rspackConfigs[0], 'a.css')).toMatchSnapshot();
  });

  it('should run after rsbuild:less and rsbuild:sass plugins', async () => {
    const executionOrder: string[] = [];

    const mockPlugin = (id: string, name: string): RsbuildPlugin => ({
      name,
      setup(api) {
        api.modifyBundlerChain((chain, { CHAIN_ID }) => {
          executionOrder.push(id);
          const cssMainRule = chain.module
            .rule(CHAIN_ID.RULE.CSS)
            .oneOf(CHAIN_ID.ONE_OF.CSS_MAIN);
          expect(cssMainRule.uses.has('tailwindcss')).toBe(false);
        });
      },
    });

    const rsbuild = await createRsbuild({
      config: {
        plugins: [
          pluginTailwindcss(),
          mockPlugin('less', 'rsbuild:less'),
          mockPlugin('sass', 'rsbuild:sass'),
        ],
        tools: {
          bundlerChain(chain, { CHAIN_ID }) {
            executionOrder.push('user');
            const cssMainRule = chain.module
              .rule(CHAIN_ID.RULE.CSS)
              .oneOf(CHAIN_ID.ONE_OF.CSS_MAIN);
            expect(cssMainRule.uses.has('tailwindcss')).toBe(true);
          },
        },
      },
    });

    await rsbuild.initConfigs();
    expect(executionOrder).toEqual(['less', 'sass', 'user']);
  });
});
