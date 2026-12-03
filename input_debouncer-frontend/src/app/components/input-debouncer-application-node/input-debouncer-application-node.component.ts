import { TranslateService } from '@ngx-translate/core';
import { combineLatest, Subscription } from 'rxjs';
import { first, startWith } from 'rxjs/operators';
import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    inject,
    Input,
    OnChanges,
    OnDestroy,
    SimpleChanges,
} from '@angular/core';
import {
    ApplicationPresenter,
    ApplicationPresenterAPI,
    RobotSettings,
    SignalDirectionEnum,
    SignalValueTypeEnum,
    Source,
} from '@universal-robots/contribution-api';
import { InputValidator } from '@universal-robots/ui-models';
import { InputDebouncerApplicationNodeNode } from './input-debouncer-application-node.node';
import {
    buildSourceSections,
    DEFAULT_DEBOUNCE_TIME,
    disableInput,
    enableInput,
    findInput,
    parseDebounceTime,
    reconcileHiddenSources,
    renameInputVariable,
    setHiddenSourceKeys,
    setInputDebounceTime,
    shownSections,
    SignalRow,
    SourceSection,
    validateVariableName,
} from './input-debouncer.config';

type NodeUpdate = (
    node: InputDebouncerApplicationNodeNode,
) => InputDebouncerApplicationNodeNode | Promise<InputDebouncerApplicationNodeNode>;

/** Whether two lists hold the same keys, in any order. */
function sameKeys(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((key) => b.includes(key));
}

@Component({
    templateUrl: './input-debouncer-application-node.component.html',
    styleUrls: ['./input-debouncer-application-node.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false,
})
export class InputDebouncerApplicationNodeComponent implements ApplicationPresenter, OnChanges, OnDestroy {
    @Input() applicationAPI: ApplicationPresenterAPI;
    @Input() robotSettings: RobotSettings;
    @Input() applicationNode: InputDebouncerApplicationNodeNode;

    /** Every available section. Each one has a checkbox in the source filter. */
    sections: SourceSection[] = [];
    /** The sections whose source checkbox is ticked; these are the ones rendered. */
    visibleSections: SourceSection[] = [];
    /** Whether the instructions are shown. They are hidden behind the help button until it is pressed. */
    showInstructions = false;
    readonly timeValidators: InputValidator[] = [(value) => this.debounceTimeError(value)];

    private sources: Record<string, Source[]> = {};
    private groupLabels: Record<string, string> = {};
    private variableNames: string[] = [];
    private readonly pendingRows = new Set<string>();
    private readonly nameDrafts = new Map<string, string>();
    private readonly timeDrafts = new Map<string, string>();
    private readonly nameValidators = new Map<string, InputValidator[]>();
    /** Keys of the sections whose source checkbox is unticked. Empty when every source is shown. */
    private hiddenSourceKeys: string[] = [];
    /** Whether the sources have arrived from PolyScope X. Until then the sections do not show what exists. */
    private sourcesLoaded = false;
    private updateQueue: Promise<void> = Promise.resolve();
    private apiSubscription?: Subscription;

    protected readonly translateService = inject(TranslateService);
    protected readonly cd = inject(ChangeDetectorRef);

    ngOnChanges(changes: SimpleChanges): void {
        if (changes?.robotSettings?.currentValue) {
            if (changes.robotSettings.isFirstChange()) {
                this.translateService.setDefaultLang('en');
            }
            this.translateService
                .use(changes.robotSettings.currentValue.language)
                .pipe(first())
                .subscribe(() => this.refresh());
        }
        if (changes?.applicationAPI?.currentValue && !this.apiSubscription) {
            this.subscribeToApi(changes.applicationAPI.currentValue);
        }
        if (changes?.applicationNode) {
            this.hiddenSourceKeys = [...(this.applicationNode?.hiddenSourceKeys ?? [])];
            this.refresh();
        }
    }

    ngOnDestroy(): void {
        this.apiSubscription?.unsubscribe();
    }

    isPending(row: SignalRow): boolean {
        return this.pendingRows.has(row.key);
    }

    variableNameOf(row: SignalRow): string {
        return row.input?.variableName ?? row.defaultName;
    }

    debounceTimeOf(row: SignalRow): string {
        return String(row.input?.debounceTime ?? DEFAULT_DEBOUNCE_TIME);
    }

    nameValidatorsFor(row: SignalRow): InputValidator[] {
        let validators = this.nameValidators.get(row.key);
        if (!validators) {
            validators = [(value) => this.variableNameError(row, String(value))];
            this.nameValidators.set(row.key, validators);
        }
        return validators;
    }

    /** Shows or hides the instructions; called by the help button. */
    toggleInstructions(): void {
        this.showInstructions = !this.showInstructions;
        this.cd.markForCheck();
    }

    /** Whether every source is ticked, which is when the "All sources" checkbox is ticked. */
    get allSourcesShown(): boolean {
        return this.hiddenSourceKeys.length === 0;
    }

    /** Whether the checkbox of a source is ticked. */
    isSourceShown(section: SourceSection): boolean {
        return !this.hiddenSourceKeys.includes(section.key);
    }

    /** Ticks or unticks the checkbox of one source. */
    onSourceToggle(section: SourceSection, shown: boolean): void {
        const hidden = this.hiddenSourceKeys.filter((key) => key !== section.key);
        this.setHiddenSources(shown ? hidden : [...hidden, section.key], true);
        this.refresh();
    }

    /** Ticks every source, or unticks every source when they are all ticked already. */
    onAllSourcesToggle(): void {
        this.setHiddenSources(this.allSourcesShown ? this.sections.map((section) => section.key) : [], true);
        this.refresh();
    }

    onToggle(row: SignalRow, checked: boolean): Promise<void> {
        return this.enqueue(row, (node) =>
            checked ? enableInput(node, row, this.applicationAPI.variableService) : disableInput(node, row),
        );
    }

    onNameDraft(row: SignalRow, value: string): void {
        this.nameDrafts.set(row.key, value);
    }

    async onNameCommit(row: SignalRow): Promise<void> {
        const name = this.nameDrafts.get(row.key);
        this.nameDrafts.delete(row.key);
        if (name === undefined || this.variableNameError(row, name)) {
            return;
        }
        await this.enqueue(row, (node) => renameInputVariable(node, row, name, this.applicationAPI.variableService));
    }

    onTimeDraft(row: SignalRow, value: string): void {
        this.timeDrafts.set(row.key, value);
    }

    async onTimeCommit(row: SignalRow): Promise<void> {
        const draft = this.timeDrafts.get(row.key);
        this.timeDrafts.delete(row.key);
        const time = draft === undefined ? undefined : parseDebounceTime(draft).value;
        if (time === undefined) {
            return;
        }
        await this.enqueue(row, (node) => setInputDebounceTime(node, row, time));
    }

    private subscribeToApi(api: ApplicationPresenterAPI): void {
        this.apiSubscription = combineLatest([
            api.sourceService.sources({
                direction: SignalDirectionEnum.IN,
                valueType: SignalValueTypeEnum.BOOLEAN,
            }),
            api.sourceService.sourceNodeLabels().pipe(startWith({})),
            api.variableService.variables().pipe(startWith([])),
        ]).subscribe(([sources, groupLabels, variables]) => {
            this.sourcesLoaded = true;
            this.sources = sources ?? {};
            this.groupLabels = groupLabels ?? {};
            this.variableNames = (variables ?? []).map((variable) => variable.name);
            this.refresh();
        });
    }

    /**
     * Saves a change to a signal's row. The row shows a pending state until the change is saved.
     */
    private enqueue(row: SignalRow, update: NodeUpdate): Promise<void> {
        this.pendingRows.add(row.key);
        this.refresh();
        return this.queueNodeUpdate(update, () => {
            this.pendingRows.delete(row.key);
            this.refresh();
        });
    }

    /**
     * Runs node updates one at a time so concurrent edits never overwrite each other,
     * then saves the result to PolyScope X. `onSettled` runs when the update has finished, even if it failed.
     */
    private queueNodeUpdate(update: NodeUpdate, onSettled: () => void = () => undefined): Promise<void> {
        this.updateQueue = this.updateQueue
            .then(async () => {
                const updated = await update(this.applicationNode);
                if (updated !== this.applicationNode) {
                    this.applicationNode = updated;
                    await this.applicationAPI.applicationNodeService.updateNode(updated);
                }
            })
            .catch((error) => console.error('Input Debouncer: failed to update the application node', error))
            .finally(onSettled);
        return this.updateQueue;
    }

    private refresh(): void {
        if (this.applicationNode) {
            this.sections = buildSourceSections(
                this.sources,
                this.groupLabels,
                this.applicationNode.inputs ?? [],
                (key) => this.translateService.instant(key),
                this.translateService.instant('presenter.input-debouncer.unavailable-signals'),
            );
            if (this.sourcesLoaded) {
                // Sources can appear or disappear at any time, so the hidden sources are checked against them.
                // The result is not saved: a source that is only missing for a moment must not lose its saved choice.
                this.setHiddenSources(this.hiddenSourceKeys, false);
            } else {
                // Until the sources arrive, the sections only hold the inputs the node remembers,
                // which says nothing about which sources exist, so the saved choice is used as it is.
                this.visibleSections = shownSections(this.sections, this.hiddenSourceKeys);
            }
        }
        this.cd.detectChanges();
    }

    /**
     * Stores a new set of hidden sources, checked against the current sections, and the visible sections
     * that follow from it. When `save` is set, a change is also saved to the node so the filter survives
     * leaving the node; that is only done for changes the user made.
     */
    private setHiddenSources(keys: readonly string[], save: boolean): void {
        const reconciled = reconcileHiddenSources(keys, this.sections);
        const changed = !sameKeys(reconciled, this.hiddenSourceKeys);
        this.hiddenSourceKeys = reconciled;
        this.visibleSections = shownSections(this.sections, reconciled);
        if (changed && save) {
            this.queueNodeUpdate((node) => setHiddenSourceKeys(node, this.hiddenSourceKeys));
        }
    }

    private variableNameError(row: SignalRow, name: string): string | null {
        const ownName = this.applicationNode ? findInput(this.applicationNode, row.ref)?.variable?.name : undefined;
        const error = validateVariableName(name, this.variableNames, ownName);
        return error ? this.translateService.instant(`presenter.input-debouncer.errors.name-${error}`) : null;
    }

    private debounceTimeError(value: string | number): string | null {
        const error = parseDebounceTime(value).error;
        return error ? this.translateService.instant(`presenter.input-debouncer.errors.time-${error}`) : null;
    }
}
