import {createPerformance} from '../../pose-solver/src/performance/index.mjs';

// Each AP_Handle gets its own runtime and its own performance history.
const perform=createPerformance();
globalThis.advance=request=>JSON.stringify(perform(request));
