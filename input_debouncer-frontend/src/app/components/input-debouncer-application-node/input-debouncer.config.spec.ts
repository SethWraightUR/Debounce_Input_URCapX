import { SignalDirectionEnum, SignalValueTypeEnum, Source, VariableDeclaration } from '@universal-robots/contribution-api';
import { InputDebouncerApplicationNodeNode } from './input-debouncer-application-node.node';
import {
    buildSourceSections,
    DEFAULT_DEBOUNCE_TIME,
    defaultVariableName,
    disableInput,
    enableInput,
    findInput,
    parseDebounceTime,
    reconcileHiddenSources,
    renameInputVariable,
    setHiddenSourceKeys,
    setInputDebounceTime,
    shownSections,
    SignalInfo,
    SourceSection,
    signalKey,
    TOOL_IO_SOURCE_ID,
    WIRED_IO_SOURCE_ID,
    validateVariableName,
    VariableManager,
} from './input-debouncer.config';

const IN0: SignalInfo = {
    ref: { groupId: 'robot', sourceId: 'standard', signalId: 'in0' },
    signalName: 'digital_in[0]',
    defaultName: 'db_digital_in0',
};
const IN1: SignalInfo = {
    ref: { groupId: 'robot', sourceId: 'standard', signalId: 'in1' },
    signalName: 'digital_in[1]',
    defaultName: 'db_digital_in1',
};

function emptyNode(): InputDebouncerApplicationNodeNode {
    return { type: 'test-node', version: '1.0.0', inputs: [] };
}

function declaration(name: string): VariableDeclaration {
    return {
        id: `id-${name}`,
        name,
        valueType: 'boolean',
        _IDENTIFIER: 'VariableDeclaration',
    };
}

/** Fake VariableService that appends "_1" to names that are already taken, like PolyScope X. */
class FakeVariableManager implements VariableManager {
    readonly taken = new Set<string>();
    createVariable = jasmine.createSpy('createVariable').and.callFake(async (name: string) => this.claim(name));
    renameVariable = jasmine.createSpy('renameVariable').and.callFake(async (variable: VariableDeclaration, newName: string) => {
        this.taken.delete(variable.name);
        return this.claim(newName);
    });

    private claim(name: string): VariableDeclaration {
        const unique = this.taken.has(name) ? `${name}_1` : name;
        this.taken.add(unique);
        return declaration(unique);
    }
}

describe('input-debouncer.config', () => {
    describe('defaultVariableName', () => {
        it('matches the PolyScope 5 naming for bracketed names', () => {
            expect(defaultVariableName('digital_in[0]')).toBe('db_digital_in0');
            expect(defaultVariableName('config_in[7]')).toBe('db_config_in7');
        });

        it('replaces characters that are not allowed in variable names', () => {
            expect(defaultVariableName('Tool In 1')).toBe('db_Tool_In_1');
            expect(defaultVariableName(' DI-0 (door) ')).toBe('db_DI_0_door');
        });

        it('falls back to a generic name when nothing usable is left', () => {
            expect(defaultVariableName('---')).toBe('db_input');
        });

        it('includes the source name when given', () => {
            expect(defaultVariableName('DI 0', 'Tool I/O')).toBe('db_Tool_IO_DI_0');
            expect(defaultVariableName('DI 0', '')).toBe('db_DI_0');
        });

        it('always produces a valid variable name', () => {
            for (const name of ['digital_in[0]', 'Tool In 1', '1st input', 'ÅÄÖ', '']) {
                expect(validateVariableName(defaultVariableName(name), [])).toBeNull();
            }
        });
    });

    describe('validateVariableName', () => {
        it('accepts names starting with a letter followed by word characters', () => {
            expect(validateVariableName('db_door_closed2', [])).toBeNull();
        });

        it('rejects empty, invalid and overly long names', () => {
            expect(validateVariableName('', [])).toBe('empty');
            expect(validateVariableName('1abc', [])).toBe('invalid');
            expect(validateVariableName('_abc', [])).toBe('invalid');
            expect(validateVariableName('a b', [])).toBe('invalid');
            expect(validateVariableName('a'.repeat(1025), [])).toBe('too-long');
        });

        it('rejects names used by other variables but allows keeping the own name', () => {
            expect(validateVariableName('taken', ['taken'])).toBe('in-use');
            expect(validateVariableName('taken', ['taken'], 'taken')).toBeNull();
        });
    });

    describe('parseDebounceTime', () => {
        it('parses non-negative numbers', () => {
            expect(parseDebounceTime('0.05')).toEqual({ value: 0.05 });
            expect(parseDebounceTime(' 2 ')).toEqual({ value: 2 });
            expect(parseDebounceTime(0)).toEqual({ value: 0 });
        });

        it('rejects text and negative numbers', () => {
            expect(parseDebounceTime('')).toEqual({ error: 'not-a-number' });
            expect(parseDebounceTime('abc')).toEqual({ error: 'not-a-number' });
            expect(parseDebounceTime('Infinity')).toEqual({ error: 'not-a-number' });
            expect(parseDebounceTime('-0.1')).toEqual({ error: 'negative' });
        });
    });

    describe('enableInput', () => {
        it('uses a default debounce time of 0.05 seconds', async () => {
            expect(DEFAULT_DEBOUNCE_TIME).toBe(0.05);
            const node = await enableInput(emptyNode(), IN0, new FakeVariableManager());
            expect(findInput(node, IN0.ref)?.debounceTime).toBe(0.05);
        });

        it('creates a boolean variable with the default name and time', async () => {
            const variables = new FakeVariableManager();
            const node = await enableInput(emptyNode(), IN0, variables);

            expect(variables.createVariable).toHaveBeenCalledOnceWith('db_digital_in0', 'boolean');
            expect(node.inputs).toEqual([
                {
                    ...IN0.ref,
                    signalName: 'digital_in[0]',
                    enabled: true,
                    variableName: 'db_digital_in0',
                    debounceTime: DEFAULT_DEBOUNCE_TIME,
                    variable: declaration('db_digital_in0'),
                },
            ]);
        });

        it('stores the name chosen by PolyScope X when the requested one is taken', async () => {
            const variables = new FakeVariableManager();
            variables.taken.add('db_digital_in0');
            const node = await enableInput(emptyNode(), IN0, variables);

            expect(findInput(node, IN0.ref)?.variableName).toBe('db_digital_in0_1');
            expect(findInput(node, IN0.ref)?.variable?.name).toBe('db_digital_in0_1');
        });

        it('reuses a remembered name and time', async () => {
            const variables = new FakeVariableManager();
            let node = setInputDebounceTime(emptyNode(), IN0, 0.2);
            node = await renameInputVariable(node, IN0, 'door', variables);
            node = await enableInput(node, IN0, variables);

            expect(variables.createVariable).toHaveBeenCalledOnceWith('door', 'boolean');
            expect(findInput(node, IN0.ref)).toEqual(
                jasmine.objectContaining({
                    enabled: true,
                    debounceTime: 0.2,
                    variableName: 'door',
                }),
            );
        });

        it('does nothing when the input is already enabled', async () => {
            const variables = new FakeVariableManager();
            const node = await enableInput(emptyNode(), IN0, variables);
            const again = await enableInput(node, IN0, variables);

            expect(again).toBe(node);
            expect(variables.createVariable).toHaveBeenCalledTimes(1);
        });

        it('does not modify the original node', async () => {
            const original = emptyNode();
            await enableInput(original, IN0, new FakeVariableManager());
            expect(original.inputs).toEqual([]);
        });
    });

    describe('disableInput', () => {
        it('removes inputs that only hold default settings', async () => {
            const node = await enableInput(emptyNode(), IN0, new FakeVariableManager());
            expect(disableInput(node, IN0).inputs).toEqual([]);
        });

        it('removes the variable declaration but remembers custom settings', async () => {
            const variables = new FakeVariableManager();
            let node = await enableInput(emptyNode(), IN0, variables);
            node = setInputDebounceTime(node, IN0, 0.3);
            node = disableInput(node, IN0);

            const input = findInput(node, IN0.ref);
            expect(input).toEqual(
                jasmine.objectContaining({
                    enabled: false,
                    variableName: 'db_digital_in0',
                    debounceTime: 0.3,
                }),
            );
            expect(input && 'variable' in input).toBeFalse();
        });

        it('leaves other inputs untouched', async () => {
            const variables = new FakeVariableManager();
            let node = await enableInput(emptyNode(), IN0, variables);
            node = await enableInput(node, IN1, variables);
            node = disableInput(node, IN0);

            expect(node.inputs.length).toBe(1);
            expect(findInput(node, IN1.ref)?.enabled).toBeTrue();
        });

        it('ignores unknown inputs', () => {
            const node = emptyNode();
            expect(disableInput(node, IN0)).toBe(node);
        });
    });

    describe('renameInputVariable', () => {
        it('renames the PolyScope X variable of an enabled input', async () => {
            const variables = new FakeVariableManager();
            let node = await enableInput(emptyNode(), IN0, variables);
            node = await renameInputVariable(node, IN0, 'door_closed', variables);

            expect(variables.renameVariable).toHaveBeenCalledOnceWith(declaration('db_digital_in0'), 'door_closed');
            expect(findInput(node, IN0.ref)).toEqual(
                jasmine.objectContaining({
                    variableName: 'door_closed',
                    variable: declaration('door_closed'),
                }),
            );
        });

        it('only remembers the name of a disabled input', async () => {
            const variables = new FakeVariableManager();
            const node = await renameInputVariable(emptyNode(), IN0, 'door', variables);

            expect(variables.renameVariable).not.toHaveBeenCalled();
            expect(findInput(node, IN0.ref)).toEqual(jasmine.objectContaining({ enabled: false, variableName: 'door' }));
        });

        it('does nothing when the name is unchanged', async () => {
            const variables = new FakeVariableManager();
            const node = await enableInput(emptyNode(), IN0, variables);
            expect(await renameInputVariable(node, IN0, 'db_digital_in0', variables)).toBe(node);
        });
    });

    describe('setInputDebounceTime', () => {
        it('updates the time of an existing input', async () => {
            let node = await enableInput(emptyNode(), IN0, new FakeVariableManager());
            node = setInputDebounceTime(node, IN0, 1.5);
            expect(findInput(node, IN0.ref)).toEqual(jasmine.objectContaining({ enabled: true, debounceTime: 1.5 }));
        });

        it('returns the same node when the time is unchanged', async () => {
            const node = await enableInput(emptyNode(), IN0, new FakeVariableManager());
            expect(setInputDebounceTime(node, IN0, DEFAULT_DEBOUNCE_TIME)).toBe(node);
        });
    });

    describe('buildSourceSections', () => {
        const translate = (key: string) => `translated:${key}`;
        const booleanIn = (signalID: string, name?: string) => ({
            signalID,
            name,
            direction: SignalDirectionEnum.IN,
            valueType: SignalValueTypeEnum.BOOLEAN,
        });
        const sources: Record<string, Source[]> = {
            robot: [
                {
                    sourceID: 'standard',
                    signals: [
                        booleanIn('in0', 'digital_in[0]'),
                        booleanIn('in1'),
                        {
                            signalID: 'out0',
                            direction: SignalDirectionEnum.OUT,
                            valueType: SignalValueTypeEnum.BOOLEAN,
                        },
                        {
                            signalID: 'ain0',
                            direction: SignalDirectionEnum.IN,
                            valueType: SignalValueTypeEnum.FLOAT,
                        },
                    ],
                },
                {
                    sourceID: 'analog-only',
                    signals: [
                        {
                            signalID: 'a',
                            direction: SignalDirectionEnum.IN,
                            valueType: SignalValueTypeEnum.FLOAT,
                        },
                    ],
                },
            ],
            gripper: [{ sourceID: 'g1', name: 'Gripper IO', signals: [booleanIn('grip')] }],
        };

        it('lists boolean input signals grouped by source', () => {
            const sections = buildSourceSections(sources, { robot: 'Robot', gripper: 'My Gripper' }, [], translate, 'Unavailable');

            expect(sections.map((section) => section.title)).toEqual(['Robot - standard', 'My Gripper - Gripper IO']);
            expect(sections[0].rows.map((row) => row.signalName)).toEqual(['digital_in[0]', 'in1']);
            expect(sections[1].rows[0].ref).toEqual({
                groupId: 'gripper',
                sourceId: 'g1',
                signalId: 'grip',
            });
        });

        it('attaches saved configuration and lists unavailable inputs last', async () => {
            const variables = new FakeVariableManager();
            let node = await enableInput(emptyNode(), IN0, variables);
            const gone: SignalInfo = {
                ref: { groupId: 'old', sourceId: 'x', signalId: 'y' },
                signalName: 'Old input',
                defaultName: 'db_old',
            };
            node = await enableInput(node, gone, variables);

            const sections = buildSourceSections(sources, {}, node.inputs, translate, 'Unavailable');
            const robotRows = sections[0].rows;
            expect(robotRows.find((row) => row.key === signalKey(IN0.ref))?.input?.enabled).toBeTrue();
            expect(robotRows.find((row) => row.ref.signalId === 'in1')?.input).toBeUndefined();

            const last = sections[sections.length - 1];
            expect(last.title).toBe('Unavailable');
            expect(last.rows.map((row) => row.signalName)).toEqual(['Old input']);
        });

        it('uses the group name alone when it equals the source name', () => {
            const sections = buildSourceSections(
                { g: [{ sourceID: 's', name: 'Same', signals: [booleanIn('x')] }] },
                { g: 'Same' },
                [],
                translate,
                'Unavailable',
            );
            expect(sections[0].title).toBe('Same');
        });

        it('suggests short default names when signal names are unique', () => {
            const sections = buildSourceSections(sources, {}, [], translate, 'Unavailable');
            expect(sections.flatMap((section) => section.rows.map((row) => row.defaultName))).toEqual([
                'db_digital_in0',
                'db_in1',
                'db_grip',
            ]);
        });

        it('names robot tool inputs TI so they do not clash with wired inputs', () => {
            const robotIo: Record<string, Source[]> = {
                'ur-robot-io': [
                    {
                        sourceID: WIRED_IO_SOURCE_ID,
                        name: 'Wired I/O',
                        signals: [booleanIn('DI 0', 'DI 0'), booleanIn('DI 1', 'DI 1'), booleanIn('CI 0', 'CI 0')],
                    },
                    {
                        sourceID: TOOL_IO_SOURCE_ID,
                        name: 'Tool I/O',
                        signals: [booleanIn('DI 0', 'DI 0'), booleanIn('DI 1', 'DI 1')],
                    },
                ],
            };
            const sections = buildSourceSections(robotIo, {}, [], translate, 'Unavailable');
            expect(sections.map((section) => section.rows.map((row) => row.defaultName))).toEqual([
                ['db_DI_0', 'db_DI_1'],
                ['db_CI_0'],
                ['db_TI_0', 'db_TI_1'],
            ]);
        });

        describe('control box wired I/O', () => {
            const wiredInfo = (signalId: string): SignalInfo => ({
                ref: { groupId: 'ur-robot-io', sourceId: WIRED_IO_SOURCE_ID, signalId },
                signalName: signalId,
                defaultName: `db_${signalId.replace(' ', '_')}`,
            });
            const wiredSource = (...signalIds: string[]): Record<string, Source[]> => ({
                'ur-robot-io': [{ sourceID: WIRED_IO_SOURCE_ID, name: 'Wired I/O', signals: signalIds.map((id) => booleanIn(id, id)) }],
            });
            const labels = { 'ur-robot-io': 'Robot' };

            it('is split into digital and configurable sections', () => {
                const sections = buildSourceSections(wiredSource('DI 0', 'DI 1', 'CI 0', 'CI 1'), labels, [], translate, 'Unavailable');

                expect(sections.map((section) => section.title)).toEqual([
                    'translated:presenter.input-debouncer.sources.control-box-digital',
                    'translated:presenter.input-debouncer.sources.control-box-configurable',
                ]);
                expect(sections.map((section) => section.rows.map((row) => row.signalName))).toEqual([
                    ['DI 0', 'DI 1'],
                    ['CI 0', 'CI 1'],
                ]);
            });

            it('gives each part its own key so the source filter can select it', () => {
                const sections = buildSourceSections(wiredSource('DI 0', 'CI 0', 'X 0'), labels, [], translate, 'Unavailable');
                const keys = sections.map((section) => section.key);

                expect(new Set(keys).size).toBe(3);
            });

            it('keeps signals that match neither part in a section named after the source', () => {
                const sections = buildSourceSections(wiredSource('DI 0', 'CI 0', 'X 0'), labels, [], translate, 'Unavailable');

                expect(sections.map((section) => section.title)).toEqual([
                    'translated:presenter.input-debouncer.sources.control-box-digital',
                    'translated:presenter.input-debouncer.sources.control-box-configurable',
                    'Robot - Wired I/O',
                ]);
                expect(sections[2].rows.map((row) => row.signalName)).toEqual(['X 0']);
            });

            it('omits a part that has no signals', () => {
                const sections = buildSourceSections(wiredSource('DI 0', 'DI 1'), labels, [], translate, 'Unavailable');
                expect(sections.map((section) => section.rows.length)).toEqual([2]);
            });

            it('keeps the saved configuration of each signal', async () => {
                const node = await enableInput(emptyNode(), wiredInfo('CI 0'), new FakeVariableManager());
                const sections = buildSourceSections(wiredSource('DI 0', 'CI 0'), labels, node.inputs, translate, 'Unavailable');

                expect(sections[0].rows[0].input).toBeUndefined();
                expect(sections[1].rows[0].input?.enabled).toBeTrue();
            });
        });

        it('includes the source name in default names shared by several other sources', () => {
            const custom: Record<string, Source[]> = {
                gripper: [
                    { sourceID: 'left', name: 'Left Gripper', signals: [booleanIn('closed', 'Closed')] },
                    { sourceID: 'right', name: 'Right Gripper', signals: [booleanIn('closed', 'Closed')] },
                ],
            };
            const sections = buildSourceSections(custom, {}, [], translate, 'Unavailable');
            expect(sections.map((section) => section.rows.map((row) => row.defaultName))).toEqual([
                ['db_Left_Gripper_Closed'],
                ['db_Right_Gripper_Closed'],
            ]);
        });

        it('returns no sections when there are no boolean inputs', () => {
            expect(buildSourceSections({}, {}, [], translate, 'Unavailable')).toEqual([]);
        });
    });

    describe('reconcileHiddenSources', () => {
        const section = (key: string): SourceSection => ({ key, title: key, rows: [] });
        const sections = [section('a'), section('b'), section('c')];

        it('keeps hidden sources that still exist', () => {
            expect(reconcileHiddenSources(['b'], sections)).toEqual(['b']);
        });

        it('drops hidden sources that have disappeared', () => {
            expect(reconcileHiddenSources(['b', 'gone'], sections)).toEqual(['b']);
        });

        it('removes duplicate keys', () => {
            expect(reconcileHiddenSources(['a', 'a'], sections)).toEqual(['a']);
        });

        it('allows every section to be hidden', () => {
            expect(reconcileHiddenSources(['a', 'b', 'c'], sections)).toEqual(['a', 'b', 'c']);
        });

        it('keeps the saved choice while there are no sections yet', () => {
            expect(reconcileHiddenSources(['a'], [])).toEqual(['a']);
        });
    });

    describe('shownSections', () => {
        const section = (key: string): SourceSection => ({ key, title: key, rows: [] });
        const sections = [section('a'), section('b'), section('c')];

        it('shows every section when none is hidden', () => {
            expect(shownSections(sections, [])).toEqual(sections);
        });

        it('shows any combination of sections that are not hidden', () => {
            expect(shownSections(sections, ['b'])).toEqual([sections[0], sections[2]]);
            expect(shownSections(sections, ['a', 'c'])).toEqual([sections[1]]);
        });
    });

    describe('setHiddenSourceKeys', () => {
        it('returns a copy of the node with the hidden sources', () => {
            const node = emptyNode();
            const updated = setHiddenSourceKeys(node, ['a']);

            expect(updated.hiddenSourceKeys).toEqual(['a']);
            expect(node.hiddenSourceKeys).toBeUndefined();
        });
    });
});
