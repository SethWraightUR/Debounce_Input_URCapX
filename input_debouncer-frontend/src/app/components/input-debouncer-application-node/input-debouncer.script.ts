import { ScriptBuilder } from '@universal-robots/contribution-api';
import { DebouncedInput, SignalRef } from './input-debouncer-application-node.node';

export const DEBOUNCE_THREAD_NAME = 'input_debouncer_thread';
export const DEBOUNCE_THREAD_HANDLE = 'input_debouncer_thread_handle';

/** URScript literals must not use exponent notation, so times are written with a fixed number of decimals. */
const SECONDS_DECIMALS = 6;

/**
 * A debounced input whose URScript read expression has been resolved.
 */
export interface ResolvedDebouncedInput {
    variableName: string;
    readScript: string;
    debounceTime: number;
}

/**
 * An enabled input whose signal could not be resolved to a read expression.
 */
export interface UnavailableDebouncedInput {
    variableName: string;
    signalName: string;
}

export interface ResolvedInputs {
    available: ResolvedDebouncedInput[];
    unavailable: UnavailableDebouncedInput[];
}

/** Returns the URScript expression that reads a signal, e.g. `get_standard_digital_in(0)`. */
export type SignalScriptReader = (signal: SignalRef) => Promise<string>;

/**
 * Formats a time in seconds as a URScript float literal, e.g. 0.01 -> "0.01", 2 -> "2.0".
 */
export function formatSeconds(seconds: number): string {
    const fixed = seconds.toFixed(SECONDS_DECIMALS).replace(/0+$/, '');
    return fixed.endsWith('.') ? `${fixed}0` : fixed;
}

/**
 * Resolves the read expression for every enabled input. Inputs whose signal no longer
 * exists (or returns no script) are reported as unavailable instead of failing the preamble.
 */
export async function resolveInputs(inputs: DebouncedInput[], readSignal: SignalScriptReader): Promise<ResolvedInputs> {
    const result: ResolvedInputs = { available: [], unavailable: [] };
    for (const input of inputs) {
        if (!input.enabled || !input.variable?.name) {
            continue;
        }
        let readScript = '';
        try {
            readScript = (await readSignal(input)).trim();
        } catch {
            readScript = '';
        }
        if (readScript) {
            result.available.push({
                variableName: input.variable.name,
                readScript,
                debounceTime: input.debounceTime,
            });
        } else {
            result.unavailable.push({
                variableName: input.variable.name,
                signalName: input.signalName,
            });
        }
    }
    return result;
}

/**
 * Generates the preamble that declares one global boolean per debounced input and starts a
 * thread implementing a timer-based debounce: a variable only takes the input's new state once
 * the input has been steady for its debounce time.
 *
 * Helper variables are declared `local` so they never clash with program variables.
 */
export function generateDebounceScript(resolved: ResolvedInputs): ScriptBuilder {
    const builder = new ScriptBuilder();
    for (const missing of resolved.unavailable) {
        builder.comment(`Input Debouncer: signal "${missing.signalName}" is unavailable, "${missing.variableName}" is not defined`);
    }
    const inputs = resolved.available;
    if (inputs.length === 0) {
        return builder;
    }

    builder.comment('Input Debouncer: debounced input variables');
    for (const input of inputs) {
        builder.globalVariable(input.variableName, input.readScript);
    }

    builder.defineThread(DEBOUNCE_THREAD_NAME);
    inputs.forEach((input, index) => {
        const names = helperNames(index);
        builder.localVariable(names.timer, '0.0');
        builder.localVariable(names.previous, input.variableName);
        builder.localVariable(names.current, input.variableName);
    });
    builder.beginWhileTrue();
    inputs.forEach((input, index) => {
        const names = helperNames(index);
        const time = formatSeconds(input.debounceTime);
        builder.assign(names.current, input.readScript);
        builder.ifCondition(`${names.current} != ${names.previous}`);
        builder.assign(names.timer, '0.0');
        builder.assign(names.previous, names.current);
        builder.endBlock();
        builder.elseIfCondition(`${names.timer} < ${time}`);
        builder.assign(names.timer, `${names.timer} + get_steptime()`);
        builder.end();
        builder.ifCondition(`${names.timer} >= ${time}`);
        builder.assign(input.variableName, names.current);
        builder.end();
    });
    builder.sync();
    builder.end();
    builder.end();
    builder.runThread(DEBOUNCE_THREAD_HANDLE, DEBOUNCE_THREAD_NAME);
    return builder;
}

function helperNames(index: number) {
    return {
        timer: `idb_timer_${index}`,
        previous: `idb_previous_${index}`,
        current: `idb_current_${index}`,
    };
}
