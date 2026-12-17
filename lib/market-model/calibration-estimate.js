import { loadCalibrationProfile } from "./profiles.js";

export function requestCalibrationEstimate({ asset, lookbackDays }, publish) {
  const controller = new AbortController();
  publish({ loading: true, estimate: null, message: "" });
  loadCalibrationProfile({ asset, lookbackDays, signal: controller.signal }).then(estimate => {
    if (!controller.signal.aborted) {
      publish({ loading: false, estimate, message: estimate.status === "ready" ? "" : estimate.message });
    }
  }, error => {
    if (!controller.signal.aborted) {
      publish({ loading: false, estimate: null, message: error.message });
    }
  });
  return () => controller.abort();
}
