import { createChroniclesHandler } from './_lib/chronicles-read.js';
import { getChroniclesPreview } from './_lib/chronicles-preview.js';

import { getChroniclesProduction } from './_lib/chronicles-production.js';

export default createChroniclesHandler({ reader: (getChroniclesProduction() ?? getChroniclesPreview())?.reader });
