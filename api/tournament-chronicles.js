import { createChroniclesHandler } from './_lib/chronicles-read.js';

// The canonical reader is wired at the server composition boundary after PostgreSQL QA.
export default createChroniclesHandler();
