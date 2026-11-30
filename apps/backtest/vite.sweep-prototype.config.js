// Throwaway design study. Real app shell, data loading and circular sweep.
import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config.js';
export default mergeConfig(base, defineConfig({
  plugins: [{ name: 'sweep-design-prototype', apply: 'serve', enforce: 'pre',
    transform(source, id) {
      if (!id.endsWith('/src/App.vue')) return;
      const start = source.indexOf('    <div class="main">');
      const end = source.indexOf('    <CycleHoverPanel', start);
      source = source.slice(0, start) + `<SweepBlendPrototype :rows="sweepResults" :busy="sweepRunning" :progress="sweepProgress" :error="state.error" />\n` + source.slice(end);
      return source.replace('<script setup>', `<script setup>\nimport SweepBlendPrototype from './components/SweepBlendPrototype.vue';`)
        .replace('onMounted(() => {', 'onMounted(() => {\n  switchMode("sweep");');
    }
  }]
}));
