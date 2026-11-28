import { simulateBootstrap } from './bootstrap.js';

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ result: simulateBootstrap(data.values, data.options) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
