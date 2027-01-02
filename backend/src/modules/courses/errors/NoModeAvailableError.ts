import {HttpError} from 'routing-controllers';
import type {NoModeNode} from '../utils/modeAvailability.js';

/** How many nodes a NO_MODE_AVAILABLE refusal lists. */
export const NO_MODE_NODES_LISTED = 20;

/**
 * 409 for a mode change that would leave a module, section or item in
 * neither study nor strict mode (spec backend/study-mode "Every node keeps at
 * least one mode"). Sent as `name: 'NO_MODE_AVAILABLE'`, with the first 20
 * such nodes in `details.nodes` so the apps can name them.
 */
export class NoModeAvailableError extends HttpError {
  readonly details: {nodes: NoModeNode[]};

  constructor(nodes: NoModeNode[]) {
    super(
      409,
      'This change would leave content available in neither study mode nor strict mode.',
    );
    Object.setPrototypeOf(this, NoModeAvailableError.prototype);
    this.name = 'NO_MODE_AVAILABLE';
    this.details = {nodes: nodes.slice(0, NO_MODE_NODES_LISTED)};
  }
}
