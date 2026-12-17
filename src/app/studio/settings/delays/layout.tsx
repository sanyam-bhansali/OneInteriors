import { gated } from '../../PilotGate';

/** Full software only (studio/pilot.ts): delay reasons are for running projects. */
export default gated('projects');
