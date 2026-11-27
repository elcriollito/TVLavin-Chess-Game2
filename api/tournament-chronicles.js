import { createChroniclesHandler } from './_lib/chronicles-read.js';
import { getChroniclesPreview } from './_lib/chronicles-preview.js';

export default createChroniclesHandler({ reader: getChroniclesPreview()?.reader });
