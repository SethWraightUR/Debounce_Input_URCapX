import { DebouncedInput, InputDebouncerApplicationNodeNode } from '../input-debouncer-application-node/input-debouncer-application-node.node';
import { signalKey } from '../input-debouncer-application-node/input-debouncer.config';

/**
 * The state of a digital value shown in the sidebar. `undefined` means the state is not known (yet).
 */
export type BooleanState = boolean | undefined;

/** One line of the sidebar: an input that is being debounced, with the state of the input and of its variable. */
export interface StatusRow {
    /** Identifies the input's signal, e.g. for tracking rows in the template. */
    key: string;
    signalName: string;
    variableName: string;
    /** State of the physical input, before debouncing. */
    actual: BooleanState;
    /**
     * State of the debounced variable. Unknown while the program is not running (stopped or paused), because the
     * variable then keeps its last value but nothing updates it any more, and while the variable does not exist.
     */
    debounced: BooleanState;
}

/** Program states that mean the program is executing, and so the debounce thread is updating the variables. */
const RUNNING_STATES = new Set(['RUNNING', 'PLAYING']);

/**
 * Program states that mean the program is not executing. Paused, and the states on the way to or from it,
 * count as not running: the variable is not trusted to be current until the program has fully resumed.
 */
const NOT_RUNNING_STATES = new Set(['STOPPED', 'STOPPING', 'PAUSED', 'PAUSING', 'RESUMING', 'IDLE', 'UNDEFINED']);

/** The numeric program states of the robot (`UrProgramStateEnum`), used if the status arrives as a number. */
const NUMERIC_RUNNING_STATE = 2;
const NUMERIC_NOT_RUNNING_STATES = new Set([-1, 0, 1, 3, 4, 5]);

/**
 * Tells from the status reported by the program execution service whether the program is running.
 * Returns `undefined` for a status that is not recognized, so a status that is not understood never hides
 * the debounced state: the sidebar then behaves as if it did not know the program status at all.
 *
 * Text is matched ignoring case, spaces and a `PROGRAM_STATE_` prefix, so "running", "RUNNING" and
 * "PROGRAM_STATE_RUNNING" are the same status. Numbers follow the robot's `UrProgramStateEnum`.
 */
export function isProgramRunning(status: unknown): boolean | undefined {
    if (typeof status === 'number') {
        if (status === NUMERIC_RUNNING_STATE) {
            return true;
        }
        return NUMERIC_NOT_RUNNING_STATES.has(status) ? false : undefined;
    }
    if (typeof status !== 'string') {
        return undefined;
    }
    const text = status
        .trim()
        .toUpperCase()
        .replace(/^PROGRAM_STATE_/, '')
        .replace(/[\s-]+/g, '_');
    if (/^-?\d+$/.test(text)) {
        return isProgramRunning(Number(text));
    }
    if (RUNNING_STATES.has(text)) {
        return true;
    }
    return NOT_RUNNING_STATES.has(text) ? false : undefined;
}

/**
 * The inputs the user has ticked in the application node. Inputs that are unticked, or whose
 * variable has not been created, are not debounced, so they have no status to show.
 */
export function enabledInputs(node: InputDebouncerApplicationNodeNode | undefined): DebouncedInput[] {
    return (node?.inputs ?? []).filter((input) => input.enabled && !!input.variableName);
}

/**
 * Reads a digital state from the text of a PolyScope X variable value, which is "True" or "False"
 * for boolean variables. Anything else is reported as unknown rather than guessed.
 */
export function parseBooleanText(text: unknown): BooleanState {
    if (typeof text !== 'string') {
        return undefined;
    }
    switch (text.trim().toLowerCase()) {
        case 'true':
        case '1':
            return true;
        case 'false':
        case '0':
            return false;
        default:
            return undefined;
    }
}

/**
 * Reads the state carried by a signal event. Digital signals report a boolean (or 0 / 1);
 * events of any other shape are ignored so a different kind of event never changes the display.
 */
export function readSignalEventState(event: { value?: unknown } | undefined | null): BooleanState {
    const value = event?.value;
    if (typeof value === 'boolean') {
        return value;
    }
    if (value === 0 || value === 1) {
        return value === 1;
    }
    return undefined;
}

/**
 * Builds the rows of the sidebar.
 * @param inputs the debounced inputs, in the order they are shown
 * @param actualStates state of each input's signal, by signal key (see `signalKey`)
 * @param variableValues value text of each PolyScope X global variable, by variable name
 * @param programRunning whether the program is running. When `false` the debounced states are unknown, since the
 * variables hold the values of the last run and are no longer updated. `undefined` means it is not known, and
 * the variables are shown as they are.
 */
export function buildStatusRows(
    inputs: readonly DebouncedInput[],
    actualStates: ReadonlyMap<string, boolean>,
    variableValues: ReadonlyMap<string, string>,
    programRunning?: boolean,
): StatusRow[] {
    return inputs.map((input) => {
        const key = signalKey(input);
        return {
            key,
            signalName: input.signalName,
            variableName: input.variableName,
            actual: actualStates.get(key),
            debounced: programRunning === false ? undefined : parseBooleanText(variableValues.get(input.variableName)),
        };
    });
}

/**
 * A string that changes only when the set of debounced inputs, or what is shown for them, changes.
 * Used to tell whether a freshly read application node needs the sidebar to be rebuilt.
 */
export function inputsSignature(inputs: readonly DebouncedInput[]): string {
    return JSON.stringify(inputs.map((input) => [signalKey(input), input.signalName, input.variableName]));
}
