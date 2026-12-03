import { Signal, SignalDirectionEnum, SignalValueTypeEnum, Source, VariableDeclaration } from '@universal-robots/contribution-api';
import { DebouncedInput, InputDebouncerApplicationNodeNode, SignalRef } from './input-debouncer-application-node.node';

/** Debounce time, in seconds, given to every input until the user changes it. */
export const DEFAULT_DEBOUNCE_TIME = 0.05;
export const VARIABLE_NAME_PREFIX = 'db_';
export const MAX_VARIABLE_NAME_LENGTH = 1024;

/** Source ID of the robot's tool I/O. Its digital inputs are named "TI n" in default variable names. */
export const TOOL_IO_SOURCE_ID = 'ur-robot-tool-io';

/** Source ID of the control box's wired I/O, which is listed as separate digital and configurable sections. */
export const WIRED_IO_SOURCE_ID = 'ur-robot-wired-io';

/** A named part of a source that is listed as its own section. */
interface SourceSplit {
    /** Distinguishes the section key from the other parts of the same source. */
    id: string;
    /** Translation key of the section title. */
    titleKey: string;
    matches: (signal: Signal) => boolean;
}

/**
 * Sources that are listed as several sections. Signals that match none of a source's parts stay in a
 * section titled after the source itself, so a signal added by PolyScope X later is never hidden.
 */
const SOURCE_SPLITS: Record<string, SourceSplit[]> = {
    [WIRED_IO_SOURCE_ID]: [
        {
            id: 'digital',
            titleKey: 'presenter.input-debouncer.sources.control-box-digital',
            matches: (signal) => /^DI\b/i.test(signal.signalID),
        },
        {
            id: 'configurable',
            titleKey: 'presenter.input-debouncer.sources.control-box-configurable',
            matches: (signal) => /^CI\b/i.test(signal.signalID),
        },
    ],
};

export type VariableNameError = 'empty' | 'too-long' | 'invalid' | 'in-use';
export type DebounceTimeError = 'not-a-number' | 'negative';

/**
 * The subset of PolyScope X's VariableService used to manage the debounced variables.
 */
export interface VariableManager {
    createVariable(name: string, valueType: 'boolean'): Promise<VariableDeclaration>;
    renameVariable(variable: VariableDeclaration, newName: string): Promise<VariableDeclaration>;
}

/** An input signal together with the variable name suggested for it. */
export interface SignalInfo {
    ref: SignalRef;
    signalName: string;
    defaultName: string;
}

/** One input signal shown in the UI, together with its saved configuration (if any). */
export interface SignalRow extends SignalInfo {
    key: string;
    input?: DebouncedInput;
}

/** A group of rows shown under one heading in the UI. */
export interface SourceSection {
    key: string;
    title: string;
    rows: SignalRow[];
}

/**
 * Brings the hidden sources in line with the sections that currently exist.
 * Keys of sections that have disappeared are dropped, so they are ticked again if they return.
 * Every section may be hidden at once, which leaves nothing to show.
 * While there are no sections at all, the sources are still loading, so the choice is kept as it is.
 */
export function reconcileHiddenSources(hiddenKeys: readonly string[], sections: SourceSection[]): string[] {
    if (sections.length === 0) {
        return [...hiddenKeys];
    }
    const current = new Set(sections.map((section) => section.key));
    return [...new Set(hiddenKeys)].filter((key) => current.has(key));
}

/** The sections whose source checkbox is ticked. */
export function shownSections(sections: SourceSection[], hiddenKeys: readonly string[]): SourceSection[] {
    return sections.filter((section) => !hiddenKeys.includes(section.key));
}

/** Returns a copy of the node with the given hidden sources. */
export function setHiddenSourceKeys(node: InputDebouncerApplicationNodeNode, hiddenKeys: readonly string[]): InputDebouncerApplicationNodeNode {
    return { ...node, hiddenSourceKeys: [...hiddenKeys] };
}

export function signalKey(ref: SignalRef): string {
    return JSON.stringify([ref.groupId, ref.sourceId, ref.signalId]);
}

export function isSameSignal(a: SignalRef, b: SignalRef): boolean {
    return a.groupId === b.groupId && a.sourceId === b.sourceId && a.signalId === b.signalId;
}

export function findInput(node: InputDebouncerApplicationNodeNode, ref: SignalRef): DebouncedInput | undefined {
    return node.inputs.find((input) => isSameSignal(input, ref));
}

/**
 * Builds the default variable name for a signal, e.g. "digital_in[0]" -> "db_digital_in0".
 * When a source name is given it is included, e.g. ("DI 0", "Tool I/O") -> "db_Tool_IO_DI_0".
 */
export function defaultVariableName(signalName: string, sourceName?: string): string {
    const parts = [sourceName, signalName].map((part) => sanitizeNamePart(part ?? '')).filter((part) => part);
    return VARIABLE_NAME_PREFIX + (parts.join('_') || 'input');
}

function sanitizeNamePart(text: string): string {
    return text
        .replace(/[[\]/]/g, '')
        .replace(/[^A-Za-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

/**
 * Validates a variable name using PolyScope X's symbol name rules.
 * @param takenNames names of all variables currently registered in PolyScope X
 * @param ownName the name currently held by this input's variable, which may be reused
 */
export function validateVariableName(name: string, takenNames: Iterable<string>, ownName?: string): VariableNameError | null {
    if (!name) {
        return 'empty';
    }
    if (name.length > MAX_VARIABLE_NAME_LENGTH) {
        return 'too-long';
    }
    if (!/^[A-Za-z]\w*$/.test(name)) {
        return 'invalid';
    }
    if (name !== ownName && [...takenNames].includes(name)) {
        return 'in-use';
    }
    return null;
}

/**
 * Parses a debounce time in seconds entered by the user.
 */
export function parseDebounceTime(raw: string | number): {
    value?: number;
    error?: DebounceTimeError;
} {
    const text = String(raw).trim();
    const value = Number(text);
    if (text === '' || !Number.isFinite(value)) {
        return { error: 'not-a-number' };
    }
    if (value < 0) {
        return { error: 'negative' };
    }
    return { value };
}

/**
 * Turns debouncing on for a signal and creates its boolean variable.
 * A previously chosen name and debounce time are reused.
 */
export async function enableInput(
    node: InputDebouncerApplicationNodeNode,
    signal: SignalInfo,
    variables: VariableManager,
): Promise<InputDebouncerApplicationNodeNode> {
    const existing = findInput(node, signal.ref);
    if (existing?.enabled && existing.variable) {
        return node;
    }
    const variable = await variables.createVariable(existing?.variableName ?? signal.defaultName, 'boolean');
    return upsertInput(node, {
        ...toRef(signal.ref),
        signalName: signal.signalName,
        enabled: true,
        variableName: variable.name,
        debounceTime: existing?.debounceTime ?? DEFAULT_DEBOUNCE_TIME,
        variable,
    });
}

/**
 * Turns debouncing off for a signal, which removes its variable from PolyScope X.
 * Custom names and times are remembered; entries left at their defaults are dropped.
 */
export function disableInput(node: InputDebouncerApplicationNodeNode, signal: SignalInfo): InputDebouncerApplicationNodeNode {
    const existing = findInput(node, signal.ref);
    if (!existing) {
        return node;
    }
    const isDefault = existing.variableName === signal.defaultName && existing.debounceTime === DEFAULT_DEBOUNCE_TIME;
    if (isDefault) {
        return {
            ...node,
            inputs: node.inputs.filter((input) => !isSameSignal(input, signal.ref)),
        };
    }
    const { variable: _removed, ...rest } = existing;
    return upsertInput(node, { ...rest, enabled: false });
}

/**
 * Renames the variable of a signal. Enabled inputs are renamed through PolyScope X so
 * program references follow the new name; disabled inputs only remember the name.
 */
export async function renameInputVariable(
    node: InputDebouncerApplicationNodeNode,
    signal: SignalInfo,
    newName: string,
    variables: VariableManager,
): Promise<InputDebouncerApplicationNodeNode> {
    const existing = findInput(node, signal.ref) ?? newDisabledInput(signal);
    if (existing.variableName === newName) {
        return node;
    }
    if (existing.enabled && existing.variable) {
        const variable = await variables.renameVariable(existing.variable, newName);
        return upsertInput(node, {
            ...existing,
            variableName: variable.name,
            variable,
        });
    }
    return upsertInput(node, { ...existing, variableName: newName });
}

/**
 * Sets the debounce time (in seconds) of a signal.
 */
export function setInputDebounceTime(
    node: InputDebouncerApplicationNodeNode,
    signal: SignalInfo,
    debounceTime: number,
): InputDebouncerApplicationNodeNode {
    const existing = findInput(node, signal.ref) ?? newDisabledInput(signal);
    if (existing.debounceTime === debounceTime) {
        return node;
    }
    return upsertInput(node, { ...existing, debounceTime });
}

/**
 * Groups the boolean input signals of all sources into UI sections and attaches the saved
 * configuration to each row. Saved inputs whose signal is no longer available are listed
 * in a final section so they can still be turned off.
 * @param sources sources by group, as returned by SourceService.sources()
 * @param groupLabels display names of source groups, as returned by SourceService.sourceNodeLabels()
 * @param translate translates the titles of split sources
 * @param unavailableTitle heading of the section listing unavailable signals
 */
export function buildSourceSections(
    sources: Record<string, Source[]>,
    groupLabels: Record<string, string>,
    inputs: DebouncedInput[],
    translate: (key: string) => string,
    unavailableTitle: string,
): SourceSection[] {
    const listed = Object.entries(sources).flatMap(([groupId, groupSources]) =>
        groupSources.map((source) => ({
            groupId,
            source,
            signals: (source.signals ?? []).filter(isBooleanInput),
        })),
    );
    const nameCounts = new Map<string, number>();
    for (const { source, signals } of listed) {
        for (const signal of signals) {
            const name = defaultVariableName(defaultNameBase(source, signal));
            nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
        }
    }

    const sections: SourceSection[] = [];
    const shown = new Set<string>();
    for (const { groupId, source, signals } of listed) {
        for (const part of partitionSource(groupId, source, signals, groupLabels, translate)) {
            if (part.signals.length === 0) {
                continue;
            }
            const rows = part.signals.map((signal): SignalRow => {
                const ref = {
                    groupId,
                    sourceId: source.sourceID,
                    signalId: signal.signalID,
                };
                const key = signalKey(ref);
                const signalName = signalDisplayName(signal);
                const nameBase = defaultNameBase(source, signal);
                const shortName = defaultVariableName(nameBase);
                shown.add(key);
                return {
                    key,
                    ref,
                    signalName,
                    defaultName: (nameCounts.get(shortName) ?? 0) > 1 ? defaultVariableName(nameBase, sourceName(source)) : shortName,
                    input: inputs.find((input) => isSameSignal(input, ref)),
                };
            });
            sections.push({ key: part.key, title: part.title, rows });
        }
    }

    const unavailableRows = inputs
        .filter((input) => !shown.has(signalKey(input)))
        .map((input): SignalRow => ({
            key: signalKey(input),
            ref: toRef(input),
            signalName: input.signalName,
            defaultName: input.variableName,
            input,
        }));
    if (unavailableRows.length > 0) {
        sections.push({
            key: 'unavailable',
            title: unavailableTitle,
            rows: unavailableRows,
        });
    }
    return sections;
}

function isBooleanInput(signal: Signal): boolean {
    return signal.direction === SignalDirectionEnum.IN && signal.valueType === SignalValueTypeEnum.BOOLEAN;
}

/**
 * The signal name that default variable names are derived from. Tool inputs are named
 * "TI n" instead of "DI n" so they never clash with the wired inputs of the same number.
 */
function defaultNameBase(source: Source, signal: Signal): string {
    const name = signalDisplayName(signal);
    return source.sourceID === TOOL_IO_SOURCE_ID ? name.replace(/^DI(?=\W|\d|$)/, 'TI') : name;
}

function signalDisplayName(signal: Signal): string {
    return signal.name || signal.signalID;
}

function sourceName(source: Source): string {
    return source.name || source.sourceID;
}

/**
 * Divides the signals of a source into the sections they are listed in. Most sources form a single
 * section; sources in SOURCE_SPLITS also get one section per part, followed by one for the leftovers.
 */
function partitionSource(
    groupId: string,
    source: Source,
    signals: Signal[],
    groupLabels: Record<string, string>,
    translate: (key: string) => string,
): { key: string; title: string; signals: Signal[] }[] {
    const sourceKey = JSON.stringify([groupId, source.sourceID]);
    const remainder = { key: sourceKey, title: sourceTitle(groupId, source, groupLabels), signals };
    const splits = SOURCE_SPLITS[source.sourceID];
    if (!splits) {
        return [remainder];
    }
    const parts = splits.map((split) => ({
        key: JSON.stringify([groupId, source.sourceID, split.id]),
        title: translate(split.titleKey),
        signals: signals.filter(split.matches),
    }));
    remainder.signals = signals.filter((signal) => !splits.some((split) => split.matches(signal)));
    return [...parts, remainder];
}

function sourceTitle(groupId: string, source: Source, groupLabels: Record<string, string>): string {
    const groupName = groupLabels[groupId] || groupId;
    return groupName === sourceName(source) ? groupName : `${groupName} - ${sourceName(source)}`;
}

function toRef(ref: SignalRef): SignalRef {
    return {
        groupId: ref.groupId,
        sourceId: ref.sourceId,
        signalId: ref.signalId,
    };
}

function newDisabledInput(signal: SignalInfo): DebouncedInput {
    return {
        ...toRef(signal.ref),
        signalName: signal.signalName,
        enabled: false,
        variableName: signal.defaultName,
        debounceTime: DEFAULT_DEBOUNCE_TIME,
    };
}

function upsertInput(node: InputDebouncerApplicationNodeNode, input: DebouncedInput): InputDebouncerApplicationNodeNode {
    const exists = node.inputs.some((existing) => isSameSignal(existing, input));
    const inputs = exists ? node.inputs.map((existing) => (isSameSignal(existing, input) ? input : existing)) : [...node.inputs, input];
    return { ...node, inputs };
}
