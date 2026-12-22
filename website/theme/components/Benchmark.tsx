import { useI18n } from '@rspress/core/runtime';
import {
  Benchmark as BaseBenchmark,
  type BenchmarkData,
} from '@rstackjs/doc-ui/benchmark';
import {
  containerStyle,
  descStyle,
  innerContainerStyle,
  titleAndDescStyle,
  titleStyle,
} from '@rstackjs/doc-ui/section-style';

// Cold startup, cold build, and HMR times in seconds.
// https://github.com/rstackjs/build-tools-performance/blob/950164f9274da08ce24c86d20bf9382252f70342/README.md#react-dashboard
const BENCHMARK_DATA: BenchmarkData = {
  rspack: {
    label: 'Rsbuild',
    metrics: [
      {
        time: 3.538,
        desc: 'dev',
      },
      {
        time: 8.928,
        desc: 'build',
      },
      {
        time: 0.118,
        desc: 'hmr',
      },
    ],
  },
  vite: {
    label: 'Vite',
    metrics: [
      {
        time: 10.802,
        desc: 'dev',
      },
      {
        time: 5.635,
        desc: 'build',
      },
      {
        time: 0.127,
        desc: 'hmr',
      },
    ],
  },
  webpack: {
    label: 'webpack',
    metrics: [
      {
        time: 11.257,
        desc: 'dev',
      },
      {
        time: 70.185,
        desc: 'build',
      },
      {
        time: 0.573,
        desc: 'hmr',
      },
    ],
  },
};

export function BenchmarkGraph() {
  return <BaseBenchmark data={BENCHMARK_DATA} />;
}

export function Benchmark() {
  const t = useI18n<typeof import('i18n')>();
  return (
    <section className={containerStyle}>
      <div className={innerContainerStyle}>
        <div className={titleAndDescStyle}>
          <h1 className={titleStyle}>{t('benchmarkTitle')}</h1>
          <p className={descStyle}>{t('benchmarkDesc')}</p>
        </div>
        <BenchmarkGraph />
      </div>
    </section>
  );
}
