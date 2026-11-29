import { toCanvas } from 'html-to-image';
import { exportChartToPng } from '../../../../lib/export-png.js';

// Preserve the visible page's layout and whitespace for both clipboard and PNG.
export async function exportViewportToPng({ filename, onBlob, onError } = {}) {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const { scrollX, scrollY } = window;
  const pixelRatio = 2;
  const background = getComputedStyle(document.body).backgroundColor;
  try {
    await document.fonts.ready;
    const page = await toCanvas(document.body, {
      width: Math.max(width, document.body.scrollWidth),
      height: Math.max(height, document.body.scrollHeight),
      pixelRatio,
      backgroundColor: background,
    });
    const viewport = document.createElement('canvas');
    viewport.width = width * pixelRatio;
    viewport.height = height * pixelRatio;
    const context = viewport.getContext('2d');
    if (!context) throw new Error('Could not create the screenshot.');
    context.fillStyle = background;
    context.fillRect(0, 0, viewport.width, viewport.height);
    context.drawImage(page, -scrollX * pixelRatio, -scrollY * pixelRatio);
    exportChartToPng({ element: viewport, filename, onBlob, onError, scale: 1, padding: 0, background });
  } catch (error) {
    onError?.(error);
  }
}
