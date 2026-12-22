import {
  isSatisfyRspackVersion,
  rspackMinVersion,
} from '../src/helpers/version';

describe('rspack version', () => {
  it('should validate Rspack version compatibility', () => {
    expect(isSatisfyRspackVersion('2.3.7')).toBeFalsy();

    expect(isSatisfyRspackVersion('2.4.0-beta.0')).toBeTruthy();

    expect(isSatisfyRspackVersion(rspackMinVersion)).toBeTruthy();

    expect(isSatisfyRspackVersion('10.0.0')).toBeTruthy();

    expect(
      isSatisfyRspackVersion('0.2.7-canary-efa0dc6-20230817005622'),
    ).toBeFalsy();

    expect(
      isSatisfyRspackVersion(
        `${rspackMinVersion}-canary-efa0dc6-20230817005622`,
      ),
    ).toBeTruthy();
  });
});
