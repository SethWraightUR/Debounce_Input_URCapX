/// <reference lib="webworker" />
import {
    ApplicationBehaviorAPI,
    ApplicationBehaviors,
    ApplicationNode,
    OptionalPromise,
    registerApplicationBehavior,
    ScriptBuilder,
} from '@universal-robots/contribution-api';
import { APPLICATION_NODE_TYPE, InputDebouncerApplicationNodeNode } from './input-debouncer-application-node.node';
import { generateDebounceScript, resolveInputs } from './input-debouncer.script';

const APPLICATION_NODE_VERSION = '1.0.0';

const createApplicationNode = (): OptionalPromise<InputDebouncerApplicationNodeNode> => ({
    type: APPLICATION_NODE_TYPE,
    version: APPLICATION_NODE_VERSION,
    inputs: [],
});

/**
 * Declares the debounced variables and starts the debounce thread at the start of every program.
 */
const generatePreambleScriptCode = async (node: ApplicationNode): Promise<ScriptBuilder> => {
    const debouncerNode = node as InputDebouncerApplicationNodeNode;
    const api = new ApplicationBehaviorAPI(self);
    const resolved = await resolveInputs(debouncerNode.inputs ?? [], (signal) =>
        api.sourceService.getGetSignalScript(signal.groupId, signal.sourceId, signal.signalId),
    );
    return generateDebounceScript(resolved);
};

const upgradeApplicationNode = (loadedNode: ApplicationNode): InputDebouncerApplicationNodeNode => {
    const node = loadedNode as InputDebouncerApplicationNodeNode;
    return { ...node, inputs: node.inputs ?? [] };
};

const behaviors: ApplicationBehaviors = {
    factory: createApplicationNode,
    generatePreamble: generatePreambleScriptCode,
    upgradeNode: upgradeApplicationNode,
};

registerApplicationBehavior(behaviors);
