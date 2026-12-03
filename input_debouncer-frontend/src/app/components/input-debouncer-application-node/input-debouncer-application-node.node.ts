import { ApplicationNode, VariableDeclaration } from '@universal-robots/contribution-api';

/** Type of the application node, used to read the node from outside it (e.g. from the sidebar). */
export const APPLICATION_NODE_TYPE = 'com-universal-robots-input-debouncer-input-debouncer-application-node';

/**
 * Identifies a single input signal exposed by PolyScope X through the SourceService.
 */
export interface SignalRef {
    groupId: string;
    sourceId: string;
    signalId: string;
}

/**
 * Debounce configuration for one input signal.
 *
 * Entries are kept when debouncing is switched off so the chosen variable name and
 * debounce time are remembered. `variable` is only present while `enabled` is true,
 * because PolyScope X registers every VariableDeclaration found in an application node.
 */
export interface DebouncedInput extends SignalRef {
    /** Display name of the signal when it was last configured, used if the signal disappears. */
    signalName: string;
    enabled: boolean;
    /** Name used for the variable; mirrors `variable.name` while enabled. */
    variableName: string;
    /** Debounce time in seconds. */
    debounceTime: number;
    variable?: VariableDeclaration;
}

export interface InputDebouncerApplicationNodeNode extends ApplicationNode {
    type: string;
    version: string;
    inputs: DebouncedInput[];
    /**
     * Section keys of the sources whose checkbox is unticked in the source filter. Empty, or missing in
     * programs saved before the filter existed, when every source is shown. Saved so the filter survives reopening.
     */
    hiddenSourceKeys?: string[];
}
