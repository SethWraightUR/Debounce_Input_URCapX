import { DebouncedInput, InputDebouncerApplicationNodeNode } from '../input-debouncer-application-node/input-debouncer-application-node.node';
import { signalKey } from '../input-debouncer-application-node/input-debouncer.config';
import { buildStatusRows, enabledInputs, inputsSignature, isProgramRunning, parseBooleanText, readSignalEventState } from './input-debouncer-sidebar.status';

function input(signalId: string, overrides: Partial<DebouncedInput> = {}): DebouncedInput {
    return {
        groupId: 'robot',
        sourceId: 'standard',
        signalId,
        signalName: `name_${signalId}`,
        enabled: true,
        variableName: `db_${signalId}`,
        debounceTime: 0.05,
        ...overrides,
    };
}

function node(inputs: DebouncedInput[]): InputDebouncerApplicationNodeNode {
    return { type: 'node', version: '1.0.0', inputs };
}

describe('input debouncer sidebar status', () => {
    describe('enabledInputs', () => {
        it('keeps only the inputs that are ticked', () => {
            const ticked = input('in0');
            const unticked = input('in1', { enabled: false });
            expect(enabledInputs(node([ticked, unticked]))).toEqual([ticked]);
        });

        it('skips inputs without a variable name', () => {
            expect(enabledInputs(node([input('in0', { variableName: '' })]))).toEqual([]);
        });

        it('returns nothing when there is no node or the node has no inputs', () => {
            expect(enabledInputs(undefined)).toEqual([]);
            expect(enabledInputs({ type: 'node', version: '1.0.0' } as InputDebouncerApplicationNodeNode)).toEqual([]);
        });
    });

    describe('parseBooleanText', () => {
        it('reads True and False in any letter case', () => {
            expect(parseBooleanText('True')).toBeTrue();
            expect(parseBooleanText(' false ')).toBeFalse();
            expect(parseBooleanText('TRUE')).toBeTrue();
        });

        it('reads 1 and 0', () => {
            expect(parseBooleanText('1')).toBeTrue();
            expect(parseBooleanText('0')).toBeFalse();
        });

        it('reports anything else as unknown', () => {
            expect(parseBooleanText('p[0,0,0,0,0,0]')).toBeUndefined();
            expect(parseBooleanText('')).toBeUndefined();
            expect(parseBooleanText(undefined)).toBeUndefined();
            expect(parseBooleanText(true)).toBeUndefined();
        });
    });

    describe('readSignalEventState', () => {
        it('reads boolean values', () => {
            expect(readSignalEventState({ value: true })).toBeTrue();
            expect(readSignalEventState({ value: false })).toBeFalse();
        });

        it('reads 0 and 1', () => {
            expect(readSignalEventState({ value: 1 })).toBeTrue();
            expect(readSignalEventState({ value: 0 })).toBeFalse();
        });

        it('ignores events that carry no digital value', () => {
            expect(readSignalEventState({ value: 2.5 })).toBeUndefined();
            expect(readSignalEventState({ value: 'CURRENT' })).toBeUndefined();
            expect(readSignalEventState({})).toBeUndefined();
            expect(readSignalEventState(undefined)).toBeUndefined();
            expect(readSignalEventState(null)).toBeUndefined();
        });
    });

    describe('isProgramRunning', () => {
        it('is true only while the program runs, in any letter case', () => {
            expect(isProgramRunning('RUNNING')).toBeTrue();
            expect(isProgramRunning('running')).toBeTrue();
            expect(isProgramRunning(' Playing ')).toBeTrue();
            expect(isProgramRunning('PROGRAM_STATE_RUNNING')).toBeTrue();
        });

        it('is false when the program is stopped or paused, or on the way to either', () => {
            for (const status of ['STOPPED', 'stopping', 'PAUSED', 'Pausing', 'RESUMING', 'PROGRAM_STATE_PAUSED', 'idle']) {
                expect(isProgramRunning(status)).withContext(status).toBeFalse();
            }
        });

        it('reads the numeric states of the robot', () => {
            expect(isProgramRunning(2)).toBeTrue();
            expect(isProgramRunning('2')).toBeTrue();
            for (const status of [-1, 0, 1, 3, 4, 5, '1', '4']) {
                expect(isProgramRunning(status)).withContext(String(status)).toBeFalse();
            }
        });

        it('is unknown for a status that is not recognized', () => {
            expect(isProgramRunning('SOMETHING_NEW')).toBeUndefined();
            expect(isProgramRunning('')).toBeUndefined();
            expect(isProgramRunning(7)).toBeUndefined();
            expect(isProgramRunning(undefined)).toBeUndefined();
            expect(isProgramRunning({ state: 'RUNNING' })).toBeUndefined();
        });
    });

    describe('buildStatusRows', () => {
        it('hides the debounced state while the program is not running, but not the actual state', () => {
            const first = input('in0');
            const rows = buildStatusRows([first], new Map([[signalKey(first), true]]), new Map([['db_in0', 'True']]), false);
            expect(rows[0].actual).toBeTrue();
            expect(rows[0].debounced).toBeUndefined();
        });

        it('shows the debounced state while the program runs or when that is not known', () => {
            const values = new Map([['db_in0', 'True']]);
            expect(buildStatusRows([input('in0')], new Map(), values, true)[0].debounced).toBeTrue();
            expect(buildStatusRows([input('in0')], new Map(), values, undefined)[0].debounced).toBeTrue();
            expect(buildStatusRows([input('in0')], new Map(), values)[0].debounced).toBeTrue();
        });

        it('joins the actual state and the variable value of each input', () => {
            const first = input('in0');
            const second = input('in1');
            const rows = buildStatusRows(
                [first, second],
                new Map([[signalKey(first), true]]),
                new Map([
                    ['db_in0', 'False'],
                    ['db_in1', 'True'],
                ]),
            );

            expect(rows).toEqual([
                { key: signalKey(first), signalName: 'name_in0', variableName: 'db_in0', actual: true, debounced: false },
                { key: signalKey(second), signalName: 'name_in1', variableName: 'db_in1', actual: undefined, debounced: true },
            ]);
        });

        it('leaves the debounced state unknown while the variable does not exist', () => {
            const [row] = buildStatusRows([input('in0')], new Map(), new Map());
            expect(row.actual).toBeUndefined();
            expect(row.debounced).toBeUndefined();
        });

        it('keeps the order of the inputs and returns nothing for no inputs', () => {
            const rows = buildStatusRows([input('b'), input('a')], new Map(), new Map());
            expect(rows.map((row) => row.variableName)).toEqual(['db_b', 'db_a']);
            expect(buildStatusRows([], new Map(), new Map())).toEqual([]);
        });
    });

    describe('inputsSignature', () => {
        it('is the same for the same inputs and changes when an input or its names change', () => {
            expect(inputsSignature([input('in0')])).toBe(inputsSignature([input('in0')]));
            expect(inputsSignature([input('in0')])).not.toBe(inputsSignature([input('in1')]));
            expect(inputsSignature([input('in0')])).not.toBe(inputsSignature([input('in0', { variableName: 'other' })]));
            expect(inputsSignature([input('in0')])).not.toBe(inputsSignature([input('in0', { signalName: 'other' })]));
        });

        it('ignores the debounce time, which the sidebar does not show', () => {
            expect(inputsSignature([input('in0')])).toBe(inputsSignature([input('in0', { debounceTime: 1 })]));
        });
    });
});
