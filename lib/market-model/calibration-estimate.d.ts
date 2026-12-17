import type { CalibrationProfile } from "./path.js";

export type CalibrationEstimate = {
  loading: boolean;
  estimate: CalibrationProfile | null;
  message: string;
};

export function requestCalibrationEstimate(
  selection: { asset: string; lookbackDays: number },
  publish: (calibration: CalibrationEstimate) => void,
): () => void;
