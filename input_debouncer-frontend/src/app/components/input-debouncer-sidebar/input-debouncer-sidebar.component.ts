import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    effect,
    inject,
    input,
    InputSignal,
    NgZone,
    OnDestroy,
} from '@angular/core';
import {
    GlobalVariable,
    ProgramExecutionService,
    RobotSettings,
    SidebarItemPresenter,
    SidebarPresenterAPI,
    SignalDirectionEnum,
    SignalValueTypeEnum,
} from '@universal-robots/contribution-api';
import { TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { APPLICATION_NODE_TYPE, DebouncedInput, InputDebouncerApplicationNodeNode } from '../input-debouncer-application-node/input-debouncer-application-node.node';
import { signalKey } from '../input-debouncer-application-node/input-debouncer.config';
import { BooleanState, buildStatusRows, enabledInputs, inputsSignature, isProgramRunning, readSignalEventState, StatusRow } from './input-debouncer-sidebar.status';

/** How often the open sidebar asks for the application node again, in milliseconds. */
export const NODE_POLL_MS = 1000;

interface SignalSidebarItemPresenter extends Omit<SidebarItemPresenter, 'robotSettings' | 'presenterAPI'> {
    robotSettings: InputSignal<RobotSettings | undefined>;
    presenterAPI: InputSignal<SidebarPresenterAPI | undefined>;
}

/**
 * Sidebar that shows, for every input ticked in the application node, the state of the input itself
 * ("actual") next to the state of its debounced variable.
 */
@Component({
    templateUrl: './input-debouncer-sidebar.component.html',
    styleUrls: ['./input-debouncer-sidebar.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false,
})
export class InputDebouncerSidebarComponent implements SignalSidebarItemPresenter, OnDestroy {
    readonly robotSettings = input<RobotSettings | undefined>();
    readonly presenterAPI = input<SidebarPresenterAPI | undefined>();

    /** The rows shown, one per ticked input. */
    rows: StatusRow[] = [];

    protected readonly translateService = inject(TranslateService);
    private readonly cd = inject(ChangeDetectorRef);
    private readonly ngZone = inject(NgZone);

    /** The inputs currently shown, as last read from the application node. */
    private inputs: DebouncedInput[] = [];
    private inputsKey = '';
    /** State of each shown input's signal, by signal key. Inputs that have not reported yet are missing. */
    private readonly actualStates = new Map<string, boolean>();
    /** Value text of every global variable, by name. */
    private variableValues = new Map<string, string>();
    /**
     * Whether the program is running. While it is not (stopped or paused) the sidebar says so and the debounced
     * states are not shown, because the variables keep their last value but are no longer updated. `undefined`
     * when not known, in which case nothing is said and the variables are shown as they are.
     */
    programRunning?: boolean;

    private attachedApi?: SidebarPresenterAPI;
    private variableSubscription?: Subscription;
    private programStatusSubscription?: Subscription;
    private signalSubscriptions: Subscription[] = [];
    private nodePoll?: ReturnType<typeof setInterval>;
    private pollInFlight = false;
    private destroyed = false;
    /** Set while subscribing, which can emit at once, i.e. while the view may already be being checked. */
    private attaching = false;

    private readonly syncLanguage = effect(() => {
        const language = this.robotSettings()?.language;
        if (language) {
            this.translateService.use(language);
        }
        this.translateService.setDefaultLang('en');
    });

    private readonly connect = effect(() => {
        const api = this.presenterAPI();
        if (api) {
            this.attach(api);
        }
    });

    ngOnDestroy(): void {
        this.destroyed = true;
        this.detach();
    }

    /** Text key of the state shown in a cell: on, off, or unknown. */
    stateKey(state: BooleanState): 'on' | 'off' | 'unknown' {
        if (state === undefined) {
            return 'unknown';
        }
        return state ? 'on' : 'off';
    }

    /**
     * Starts following the application node, the signals of its inputs and the variable values.
     * Calling it again with the same API does nothing.
     */
    private attach(api: SidebarPresenterAPI): void {
        if (api === this.attachedApi) {
            return;
        }
        this.detach();
        this.attachedApi = api;

        this.attaching = true;
        try {
            this.variableSubscription = api.symbolService.globalVariables().subscribe({
                next: (variables) => this.onVariables(variables),
                error: (error) => console.error('Input Debouncer sidebar: failed to read variables', error),
            });
            this.followProgramStatus(api);
        } finally {
            this.attaching = false;
        }

        // The API has no change event for the application node, so the node is read again on a timer.
        // The timer runs outside the zone so that one that never ends does not keep the app from being stable.
        this.nodePoll = this.ngZone.runOutsideAngular(() =>
            setInterval(() => {
                if (!this.pollInFlight) {
                    void this.refreshNode(api);
                }
            }, NODE_POLL_MS),
        );
        void this.refreshNode(api);
    }

    /** Stops everything started by `attach`. */
    private detach(): void {
        this.attachedApi = undefined;
        this.variableSubscription?.unsubscribe();
        this.variableSubscription = undefined;
        this.programStatusSubscription?.unsubscribe();
        this.programStatusSubscription = undefined;
        this.programRunning = undefined;
        this.unsubscribeSignals();
        if (this.nodePoll !== undefined) {
            clearInterval(this.nodePoll);
            this.nodePoll = undefined;
        }
    }

    private async refreshNode(api: SidebarPresenterAPI): Promise<void> {
        this.pollInFlight = true;
        try {
            const node = (await api.applicationService.getApplicationNode(APPLICATION_NODE_TYPE)) as InputDebouncerApplicationNodeNode;
            // The API may have been replaced or the sidebar closed while waiting for the node.
            if (api === this.attachedApi) {
                this.applyInputs(api, enabledInputs(node));
            }
        } catch {
            // Keep what is on screen: a failed read must not make the inputs vanish.
        } finally {
            this.pollInFlight = false;
        }
    }

    /** Switches to a new list of inputs, subscribing to their signals when the list has changed. */
    private applyInputs(api: SidebarPresenterAPI, inputs: DebouncedInput[]): void {
        const key = inputsSignature(inputs);
        if (key === this.inputsKey) {
            return;
        }
        this.inputsKey = key;
        this.inputs = inputs;
        this.subscribeToSignals(api, inputs);
        this.rebuildRows();
    }

    /**
     * Follows the state of every input's signal. One subscription is made per source,
     * and its events are matched to the inputs of that source.
     */
    private subscribeToSignals(api: SidebarPresenterAPI, inputs: DebouncedInput[]): void {
        this.unsubscribeSignals();
        const shown = new Set(inputs.map((input) => signalKey(input)));
        for (const key of [...this.actualStates.keys()]) {
            if (!shown.has(key)) {
                this.actualStates.delete(key);
            }
        }

        const sources = new Map<string, { groupId: string; sourceId: string }>();
        for (const { groupId, sourceId } of inputs) {
            sources.set(JSON.stringify([groupId, sourceId]), { groupId, sourceId });
        }
        for (const { groupId, sourceId } of sources.values()) {
            const subscription = api.sourceService
                .getSourceUpdates(groupId, sourceId, {
                    direction: SignalDirectionEnum.IN,
                    valueType: SignalValueTypeEnum.BOOLEAN,
                })
                .subscribe({
                    next: (event) => {
                        const key = signalKey({ groupId, sourceId, signalId: event.signalID });
                        const state = readSignalEventState(event as { value?: unknown });
                        if (state !== undefined && shown.has(key)) {
                            this.actualStates.set(key, state);
                            this.rebuildRows();
                        }
                    },
                    error: (error) => console.error('Input Debouncer sidebar: failed to read input signals', error),
                });
            this.signalSubscriptions.push(subscription);
        }
    }

    private unsubscribeSignals(): void {
        this.signalSubscriptions.forEach((subscription) => subscription.unsubscribe());
        this.signalSubscriptions = [];
    }

    /**
     * Follows whether the program is running. Without a program status the debounced states are shown as the
     * variables report them.
     */
    private followProgramStatus(api: SidebarPresenterAPI): void {
        const execution = this.programExecutionServiceOf(api);
        if (!execution) {
            return;
        }
        try {
            this.programStatusSubscription = execution.getProgramStatus().subscribe({
                next: (status) => this.onProgramStatus(status),
                error: (error) => {
                    console.error('Input Debouncer sidebar: failed to read the program status', error);
                    this.programRunning = undefined;
                    this.rebuildRows();
                },
            });
        } catch (error) {
            console.error('Input Debouncer sidebar: failed to read the program status', error);
        }
    }

    /**
     * The program execution service, or `undefined` if it cannot be had. The sidebar API does not provide it, so it
     * is created on the channel the API's other services use: `ProgramService` is part of the sidebar API and
     * exposes that channel. Whether PolyScope X answers its messages for a sidebar is only seen at run time.
     */
    private programExecutionServiceOf(api: SidebarPresenterAPI): ProgramExecutionService | undefined {
        const provided = (api as { programExecutionService?: ProgramExecutionService }).programExecutionService;
        if (provided) {
            return provided;
        }
        const channel = api.programService?.eventTarget;
        if (!channel) {
            return undefined;
        }
        try {
            return new ProgramExecutionService(channel);
        } catch (error) {
            console.error('Input Debouncer sidebar: failed to create the program execution service', error);
            return undefined;
        }
    }

    private onProgramStatus(status: unknown): void {
        this.programRunning = isProgramRunning(status);
        this.rebuildRows();
    }

    private onVariables(variables: GlobalVariable[] | undefined): void {
        this.variableValues = new Map((variables ?? []).map((variable) => [variable.name, variable.value]));
        this.rebuildRows();
    }

    private rebuildRows(): void {
        this.rows = buildStatusRows(this.inputs, this.actualStates, this.variableValues, this.programRunning);
        if (this.destroyed) {
            return;
        }
        if (this.attaching) {
            // Already inside a change detection pass, which picks the change up on its own.
            this.cd.markForCheck();
        } else {
            this.cd.detectChanges();
        }
    }
}
