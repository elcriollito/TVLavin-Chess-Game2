import { createScannerPublicRecognitionService } from '../../_lib/scanner-public-recognition-service.js';

// Construct once per warm instance, including the admission controller.
export function createRecognitionHandler(options) {
  const service = createScannerPublicRecognitionService(options);
  return (req, res) => service.recognize(req, res);
}

export default createRecognitionHandler();
