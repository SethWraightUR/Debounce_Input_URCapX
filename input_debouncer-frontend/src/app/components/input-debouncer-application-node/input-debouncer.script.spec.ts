import { VariableDeclaration } from '@universal-robots/contribution-api';
import { DebouncedInput, SignalRef } from './input-debouncer-application-node.node';
import { formatSeconds, generateDebounceScript, resolveInputs } from './input-debouncer.script';

function declaration(name: string): VariableDeclaration {
    return {
        id: `id-${name}`,
        name,
        valueType: 'boolean',
        _IDENTIFIER: 'VariableDeclaration',
    };
}

function input(signalId: string, overrides: Partial<DebouncedInput> = {}): DebouncedInput {
    const name = `db_in${signalId}`;
    return {
        groupId: 'robot',
        sourceId: 'standard',
        signalId,
        signalName: `digital_in[${signalId}]`,
        enabled: true,
        variableName: name,
        debounceTime: 0.01,
        variable: declaration(name),
        ...overrides,
    };
}

describe('input-debouncer.script', () => {
    describe('formatSeconds', () => {
        it('writes plain decimal literals', () => {
            expect(formatSeconds(0.01)).toBe('0.01');
            expect(formatSeconds(0.25)).toBe('0.25');
            expect(formatSeconds(2)).toBe('2.0');
            expect(formatSeconds(0)).toBe('0.0');
        });

        it('never uses exponent notation', () => {
            expect(formatSeconds(0.0000001)).toBe('0.0');
            expect(formatSeconds(0.000002)).toBe('0.000002');
        });
    });

    describe('resolveInputs', () => {
        const reader = async (signal: SignalRef) => `get_standard_digital_in(${signal.signalId})`;

        it('resolves only enabled inputs that have a variable', async () => {
            const result = await resolveInputs(
                [input('0'), input('1', { enabled: false, variable: undefined }), input('2', { variable: undefined })],
                reader,
            );
            expect(result.available).toEqual([
                {
                    variableName: 'db_in0',
                    readScript: 'get_standard_digital_in(0)',
                    debounceTime: 0.01,
                },
            ]);
            expect(result.unavailable).toEqual([]);
        });

        it('uses the name of the variable declaration', async () => {
            const result = await resolveInputs(
                [
                    input('0', {
                        variableName: 'stale',
                        variable: declaration('renamed'),
                    }),
                ],
                reader,
            );
            expect(result.available[0].variableName).toBe('renamed');
        });

        it('reports inputs whose signal cannot be read', async () => {
            const result = await resolveInputs([input('0'), input('1')], async (signal) => {
                if (signal.signalId === '0') {
                    throw new Error('missing source');
                }
                return '   ';
            });
            expect(result.available).toEqual([]);
            expect(result.unavailable).toEqual([
                { variableName: 'db_in0', signalName: 'digital_in[0]' },
                { variableName: 'db_in1', signalName: 'digital_in[1]' },
            ]);
        });
    });

    describe('generateDebounceScript', () => {
        it('generates nothing when no inputs are debounced', () => {
            expect(generateDebounceScript({ available: [], unavailable: [] }).getScript()).toBe('');
        });

        it('declares the variable and runs a timer-based debounce thread', () => {
            const script = generateDebounceScript({
                available: [
                    {
                        variableName: 'db_in0',
                        readScript: 'get_standard_digital_in(0)',
                        debounceTime: 0.01,
                    },
                ],
                unavailable: [],
            }).getScript();

            expect(script).toBe(
                [
                    '# Input Debouncer: debounced input variables',
                    'global db_in0 = get_standard_digital_in(0)',
                    'thread input_debouncer_thread():',
                    '  local idb_timer_0 = 0.0',
                    '  local idb_previous_0 = db_in0',
                    '  local idb_current_0 = db_in0',
                    '  while (True):',
                    '    idb_current_0 = get_standard_digital_in(0)',
                    '    if (idb_current_0 != idb_previous_0):',
                    '      idb_timer_0 = 0.0',
                    '      idb_previous_0 = idb_current_0',
                    '    elif (idb_timer_0 < 0.01):',
                    '      idb_timer_0 = idb_timer_0 + get_steptime()',
                    '    end',
                    '    if (idb_timer_0 >= 0.01):',
                    '      db_in0 = idb_current_0',
                    '    end',
                    '    sync()',
                    '  end',
                    'end',
                    'input_debouncer_thread_handle = run input_debouncer_thread()',
                ].join('\n'),
            );
        });

        it('handles several inputs in a single thread with their own times', () => {
            const script = generateDebounceScript({
                available: [
                    {
                        variableName: 'db_a',
                        readScript: 'get_standard_digital_in(0)',
                        debounceTime: 0.01,
                    },
                    {
                        variableName: 'db_b',
                        readScript: 'get_tool_digital_in(1)',
                        debounceTime: 0.5,
                    },
                ],
                unavailable: [],
            }).getScript();

            expect(script).toContain('global db_a = get_standard_digital_in(0)');
            expect(script).toContain('global db_b = get_tool_digital_in(1)');
            expect(script).toContain('elif (idb_timer_1 < 0.5):');
            expect(script).toContain('db_b = idb_current_1');
            expect(script.match(/^thread /gm)?.length).toBe(1);
            expect(script.match(/^\s*sync\(\)$/gm)?.length).toBe(1);
        });

        it('balances every block', () => {
            const script = generateDebounceScript({
                available: [
                    { variableName: 'db_a', readScript: 'a()', debounceTime: 1 },
                    { variableName: 'db_b', readScript: 'b()', debounceTime: 2 },
                ],
                unavailable: [],
            }).getScript();
            const lines = script.split('\n');
            const openers = lines.filter((line) => /^\s*(thread|while|if) /.test(line)).length;
            const ends = lines.filter((line) => line.trim() === 'end').length;
            expect(ends).toBe(openers);
            expect(lines[lines.length - 1]).toBe('input_debouncer_thread_handle = run input_debouncer_thread()');
        });

        it('comments on inputs whose signal is unavailable', () => {
            const script = generateDebounceScript({
                available: [],
                unavailable: [{ variableName: 'db_x', signalName: 'Gone' }],
            }).getScript();
            expect(script).toBe('# Input Debouncer: signal "Gone" is unavailable, "db_x" is not defined');
        });
    });
});
