import { NO_ERRORS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { BehaviorSubject, Observable, of, Subject } from 'rxjs';
import {
    ApplicationPresenterAPI,
    SignalDirectionEnum,
    SignalValueTypeEnum,
    Source,
    VariableDeclaration,
    VariableDescriptionWithReference,
} from '@universal-robots/contribution-api';
import { URCheckboxComponent } from '@universal-robots/ui-angular-components';
import { InputDebouncerApplicationNodeComponent } from './input-debouncer-application-node.component';
import { InputDebouncerApplicationNodeNode } from './input-debouncer-application-node.node';

function declaration(name: string): VariableDeclaration {
    return {
        id: `id-${name}`,
        name,
        valueType: 'boolean',
        _IDENTIFIER: 'VariableDeclaration',
    };
}

function variableDescription(name: string): VariableDescriptionWithReference {
    return {
        name,
        valueType: 'boolean',
        reference: { id: `id-${name}`, _IDENTIFIER: 'VariableReference' },
    };
}

describe('InputDebouncerApplicationNodeComponent', () => {
    let fixture: ComponentFixture<InputDebouncerApplicationNodeComponent>;
    let component: InputDebouncerApplicationNodeComponent;
    let variables$: BehaviorSubject<VariableDescriptionWithReference[]>;
    let sources$: BehaviorSubject<Record<string, Source[]>>;
    let createVariable: jasmine.Spy;
    let renameVariable: jasmine.Spy;
    let updateNode: jasmine.Spy;

    const sources: Record<string, Source[]> = {
        robot: [
            {
                sourceID: 'standard',
                signals: [
                    {
                        signalID: 'in0',
                        name: 'digital_in[0]',
                        direction: SignalDirectionEnum.IN,
                        valueType: SignalValueTypeEnum.BOOLEAN,
                    },
                    {
                        signalID: 'in1',
                        name: 'digital_in[1]',
                        direction: SignalDirectionEnum.IN,
                        valueType: SignalValueTypeEnum.BOOLEAN,
                    },
                    {
                        signalID: 'out0',
                        name: 'digital_out[0]',
                        direction: SignalDirectionEnum.OUT,
                        valueType: SignalValueTypeEnum.BOOLEAN,
                    },
                ],
            },
        ],
    };

    const gripperSource: Source = {
        sourceID: 'gripper-io',
        name: 'Gripper',
        signals: [{ signalID: 'closed', name: 'Closed', direction: SignalDirectionEnum.IN, valueType: SignalValueTypeEnum.BOOLEAN }],
    };

    function visibleTitles(): string[] {
        return Array.from(fixture.nativeElement.querySelectorAll('[data-testid="source-section"] h4')).map((h) =>
            (h as HTMLElement).textContent!.trim(),
        );
    }

    function emptyNode(): InputDebouncerApplicationNodeNode {
        return {
            type: 'com-universal-robots-input-debouncer-input-debouncer-application-node',
            version: '1.0.0',
            inputs: [],
        };
    }

    beforeEach(async () => {
        sources$ = new BehaviorSubject<Record<string, Source[]>>(sources);
        variables$ = new BehaviorSubject<VariableDescriptionWithReference[]>([variableDescription('existing_var')]);
        createVariable = jasmine.createSpy('createVariable').and.callFake(async (name: string) => declaration(name));
        renameVariable = jasmine
            .createSpy('renameVariable')
            .and.callFake(async (_: VariableDeclaration, name: string) => declaration(name));
        updateNode = jasmine.createSpy('updateNode').and.resolveTo();

        const api = {
            sourceService: {
                sources: () => sources$,
                sourceNodeLabels: () => of({ robot: 'Robot', extra: 'Extra' }),
            },
            variableService: {
                variables: () => variables$,
                createVariable,
                renameVariable,
            },
            applicationNodeService: { updateNode },
        } as unknown as ApplicationPresenterAPI;

        await TestBed.configureTestingModule({
            declarations: [InputDebouncerApplicationNodeComponent],
            imports: [
                // The real checkbox is used so that clicks on the filter checkboxes behave as they do on the robot.
                URCheckboxComponent,
                TranslateModule.forRoot({
                    loader: {
                        provide: TranslateLoader,
                        useValue: {
                            getTranslation(): Observable<Record<string, string>> {
                                return of({});
                            },
                        },
                    },
                }),
            ],
            schemas: [NO_ERRORS_SCHEMA],
        }).compileComponents();

        fixture = TestBed.createComponent(InputDebouncerApplicationNodeComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('applicationNode', emptyNode());
        fixture.componentRef.setInput('applicationAPI', api);
        fixture.detectChanges();
    });

    it('hides the instructions until the help button is pressed', () => {
        const instructions = () => fixture.nativeElement.querySelector('[data-testid="instructions"]');
        expect(fixture.nativeElement.querySelector('[data-testid="help-button"]')).not.toBeNull();
        expect(instructions()).toBeNull();

        component.toggleInstructions();
        fixture.detectChanges();
        expect(instructions()).not.toBeNull();

        component.toggleInstructions();
        fixture.detectChanges();
        expect(instructions()).toBeNull();
    });

    it('lists every boolean input signal', () => {
        const rows = fixture.nativeElement.querySelectorAll('[data-testid="signal-row"]');
        expect(rows.length).toBe(2);
        expect(rows[0].textContent).toContain('digital_in[0]');
        expect(rows[1].textContent).toContain('digital_in[1]');
    });

    it('creates and saves a variable when debouncing is enabled', async () => {
        const row = component.sections[0].rows[0];
        await component.onToggle(row, true);

        expect(createVariable).toHaveBeenCalledOnceWith('db_digital_in0', 'boolean');
        const saved = updateNode.calls.mostRecent().args[0] as InputDebouncerApplicationNodeNode;
        expect(saved.inputs[0]).toEqual(
            jasmine.objectContaining({
                enabled: true,
                variable: declaration('db_digital_in0'),
            }),
        );
        expect(component.sections[0].rows[0].input?.enabled).toBeTrue();
        expect(component.isPending(row)).toBeFalse();
    });

    it('removes the variable when debouncing is disabled', async () => {
        const row = component.sections[0].rows[0];
        await component.onToggle(row, true);
        await component.onToggle(component.sections[0].rows[0], false);

        const saved = updateNode.calls.mostRecent().args[0] as InputDebouncerApplicationNodeNode;
        expect(saved.inputs).toEqual([]);
    });

    it('applies concurrent edits in order without losing any', async () => {
        const [first, second] = component.sections[0].rows;
        await Promise.all([component.onToggle(first, true), component.onToggle(second, true)]);

        const saved = updateNode.calls.mostRecent().args[0] as InputDebouncerApplicationNodeNode;
        expect(saved.inputs.map((input) => input.variableName)).toEqual(['db_digital_in0', 'db_digital_in1']);
    });

    it('renames the variable when a valid name is committed', async () => {
        await component.onToggle(component.sections[0].rows[0], true);
        const row = component.sections[0].rows[0];
        component.onNameDraft(row, 'door_closed');
        await component.onNameCommit(row);

        expect(renameVariable).toHaveBeenCalledOnceWith(declaration('db_digital_in0'), 'door_closed');
        expect(component.variableNameOf(component.sections[0].rows[0])).toBe('door_closed');
    });

    it('rejects names that are invalid or already used', async () => {
        const row = component.sections[0].rows[0];
        const [validator] = component.nameValidatorsFor(row);

        expect(await validator('existing_var')).toBe('presenter.input-debouncer.errors.name-in-use');
        expect(await validator('2bad')).toBe('presenter.input-debouncer.errors.name-invalid');
        expect(await validator('fine_name')).toBeNull();

        component.onNameDraft(row, 'existing_var');
        await component.onNameCommit(row);
        expect(updateNode).not.toHaveBeenCalled();
    });

    it('saves a valid debounce time and ignores invalid ones', async () => {
        const row = component.sections[0].rows[1];
        component.onTimeDraft(row, '-1');
        await component.onTimeCommit(row);
        expect(updateNode).not.toHaveBeenCalled();

        component.onTimeDraft(row, '0.25');
        await component.onTimeCommit(row);
        const saved = updateNode.calls.mostRecent().args[0] as InputDebouncerApplicationNodeNode;
        expect(saved.inputs[0]).toEqual(
            jasmine.objectContaining({
                signalId: 'in1',
                enabled: false,
                debounceTime: 0.25,
            }),
        );
        expect(component.debounceTimeOf(component.sections[0].rows[1])).toBe('0.25');
    });

    it('shows a message when no inputs are available', () => {
        const api = {
            sourceService: { sources: () => of({}), sourceNodeLabels: () => of({}) },
            variableService: { variables: () => of([]) },
            applicationNodeService: { updateNode },
        } as unknown as ApplicationPresenterAPI;
        const freshFixture = TestBed.createComponent(InputDebouncerApplicationNodeComponent);
        freshFixture.componentRef.setInput('applicationNode', emptyNode());
        freshFixture.componentRef.setInput('applicationAPI', api);
        freshFixture.detectChanges();

        expect(freshFixture.nativeElement.querySelector('[data-testid="no-signals"]')).not.toBeNull();
    });

    describe('source filter', () => {
        const optionCount = () => fixture.nativeElement.querySelectorAll('[data-testid="source-filter-option"]').length;

        beforeEach(() => {
            sources$.next({ ...sources, extra: [gripperSource] });
            fixture.detectChanges();
        });

        it('is hidden while there is only one source', () => {
            sources$.next(sources);
            fixture.detectChanges();
            expect(fixture.nativeElement.querySelector('[data-testid="source-filter"]')).toBeNull();
        });

        it('has a checkbox for every source, all ticked by default', () => {
            expect(fixture.nativeElement.querySelector('[data-testid="source-filter"]')).not.toBeNull();
            expect(optionCount()).toBe(2);
            expect(component.allSourcesShown).toBeTrue();
            expect(component.sections.every((section) => component.isSourceShown(section))).toBeTrue();
            expect(visibleTitles()).toEqual(['Robot - standard', 'Extra - Gripper']);
        });

        it('shows any combination of sources', () => {
            sources$.next({ ...sources, extra: [gripperSource], more: [{ ...gripperSource, sourceID: 'more-io', name: 'More' }] });
            fixture.detectChanges();
            const [robot, extra, more] = component.sections;

            component.onSourceToggle(robot, false);
            expect(visibleTitles()).toEqual([extra.title, more.title]);

            component.onSourceToggle(more, false);
            expect(visibleTitles()).toEqual([extra.title]);

            component.onSourceToggle(robot, true);
            expect(visibleTitles()).toEqual([robot.title, extra.title]);
        });

        it('shows an empty list when every source is unticked', () => {
            const [robot, extra] = component.sections;
            component.onSourceToggle(robot, false);
            component.onSourceToggle(extra, false);

            expect(component.allSourcesShown).toBeFalse();
            expect(component.isSourceShown(robot)).toBeFalse();
            expect(component.isSourceShown(extra)).toBeFalse();
            expect(visibleTitles()).toEqual([]);

            component.onSourceToggle(extra, true);
            expect(visibleTitles()).toEqual(['Extra - Gripper']);
        });

        it('explains the empty list only while no source is ticked', () => {
            const hint = () => fixture.nativeElement.querySelector('[data-testid="no-sources-selected"]');
            expect(hint()).toBeNull();

            component.onAllSourcesToggle();
            expect(hint()).not.toBeNull();

            component.onSourceToggle(component.sections[0], true);
            expect(hint()).toBeNull();
        });

        describe('clicking the checkboxes', () => {
            const box = (testId: string, index = 0) =>
                fixture.nativeElement.querySelectorAll(`[data-testid="${testId}"]`)[index] as HTMLElement;
            const allBox = () => box('source-filter-all');
            const sourceBox = (index: number) => box('source-filter-option', index);
            /** What the user sees: the checkmark is drawn from the checkbox's own state. */
            const isTicked = (element: HTMLElement) => element.querySelector('[role="checkbox"]')!.getAttribute('aria-checked') === 'true';
            const click = (element: HTMLElement) => {
                element.querySelector('input')!.dispatchEvent(new Event('change'));
                fixture.detectChanges();
            };

            it('unticks every source when All sources is unticked, leaving an empty list', () => {
                click(allBox());

                expect(isTicked(allBox())).toBeFalse();
                expect(isTicked(sourceBox(0))).toBeFalse();
                expect(isTicked(sourceBox(1))).toBeFalse();
                expect(visibleTitles()).toEqual([]);
            });

            it('ticks every source again when All sources is re-ticked', () => {
                click(allBox());
                click(allBox());

                expect(isTicked(allBox())).toBeTrue();
                expect(isTicked(sourceBox(0))).toBeTrue();
                expect(isTicked(sourceBox(1))).toBeTrue();
                expect(visibleTitles()).toEqual(['Robot - standard', 'Extra - Gripper']);
            });

            it('ticks every source when All sources is ticked while only some are ticked', () => {
                click(sourceBox(0));
                expect(isTicked(allBox())).toBeFalse();

                click(allBox());
                expect(isTicked(allBox())).toBeTrue();
                expect(isTicked(sourceBox(0))).toBeTrue();
                expect(visibleTitles()).toEqual(['Robot - standard', 'Extra - Gripper']);
            });

            it('lets every source be unticked one by one, leaving an empty list', () => {
                click(sourceBox(0));
                click(sourceBox(1));

                expect(isTicked(sourceBox(0))).toBeFalse();
                expect(isTicked(sourceBox(1))).toBeFalse();
                expect(isTicked(allBox())).toBeFalse();
                expect(visibleTitles()).toEqual([]);
            });

            it('ticks All sources once every source has been ticked again', () => {
                click(sourceBox(0));
                click(sourceBox(0));

                expect(isTicked(allBox())).toBeTrue();
                expect(visibleTitles()).toEqual(['Robot - standard', 'Extra - Gripper']);
            });
        });

        it('ticks every source when All sources is ticked', () => {
            component.onSourceToggle(component.sections[0], false);
            expect(component.allSourcesShown).toBeFalse();

            component.onAllSourcesToggle();
            expect(component.allSourcesShown).toBeTrue();
            expect(visibleTitles()).toEqual(['Robot - standard', 'Extra - Gripper']);
        });

        it('adds and removes checkboxes as sources appear and disappear', () => {
            sources$.next({ ...sources, extra: [gripperSource], more: [{ ...gripperSource, sourceID: 'more-io', name: 'More' }] });
            fixture.detectChanges();
            expect(optionCount()).toBe(3);

            sources$.next({ ...sources, extra: [gripperSource] });
            fixture.detectChanges();
            expect(optionCount()).toBe(2);
        });

        it('ticks a source that is added while others are hidden', () => {
            component.onSourceToggle(component.sections[0], false);
            sources$.next({ ...sources, extra: [gripperSource], more: [{ ...gripperSource, sourceID: 'more-io', name: 'More' }] });
            fixture.detectChanges();

            expect(component.isSourceShown(component.sections[0])).toBeFalse();
            expect(component.isSourceShown(component.sections[2])).toBeTrue();
        });

        it('drops a hidden source that disappears, so it is ticked again when it returns', () => {
            component.onSourceToggle(component.sections[1], false);

            sources$.next(sources);
            fixture.detectChanges();
            sources$.next({ ...sources, extra: [gripperSource] });
            fixture.detectChanges();

            expect(visibleTitles()).toEqual(['Robot - standard', 'Extra - Gripper']);
        });

        it('saves the hidden sources to the node', async () => {
            component.onSourceToggle(component.sections[1], false);
            // Saving is queued, so wait for the queued update to run.
            await new Promise((resolve) => setTimeout(resolve));

            const saved = updateNode.calls.mostRecent().args[0] as InputDebouncerApplicationNodeNode;
            expect(saved.hiddenSourceKeys).toEqual([component.sections[1].key]);
        });

        it('restores the hidden sources saved on the node', () => {
            fixture.componentRef.setInput('applicationNode', { ...emptyNode(), hiddenSourceKeys: [component.sections[1].key] });
            fixture.detectChanges();

            expect(component.allSourcesShown).toBeFalse();
            expect(visibleTitles()).toEqual(['Robot - standard']);
        });

        it('keeps the saved selection while the sources are still loading', () => {
            // Until the sources arrive, the only section is "unavailable inputs", built from the node's saved inputs.
            const loading$ = new Subject<Record<string, Source[]>>();
            const api = {
                sourceService: { sources: () => loading$, sourceNodeLabels: () => of({ robot: 'Robot', extra: 'Extra' }) },
                variableService: { variables: () => of([]) },
                applicationNodeService: { updateNode },
            } as unknown as ApplicationPresenterAPI;
            const savedInput = {
                groupId: 'robot',
                sourceId: 'standard',
                signalId: 'in0',
                signalName: 'digital_in[0]',
                enabled: false,
                variableName: 'db_digital_in0',
                debounceTime: 0.2,
            };
            const hiddenKey = JSON.stringify(['extra', 'gripper-io']);

            const loadingFixture = TestBed.createComponent(InputDebouncerApplicationNodeComponent);
            loadingFixture.componentRef.setInput('applicationNode', { ...emptyNode(), inputs: [savedInput], hiddenSourceKeys: [hiddenKey] });
            loadingFixture.componentRef.setInput('applicationAPI', api);
            loadingFixture.detectChanges();
            expect(loadingFixture.componentInstance.allSourcesShown).toBeFalse();

            loading$.next({ ...sources, extra: [gripperSource] });
            loadingFixture.detectChanges();

            expect(loadingFixture.componentInstance.allSourcesShown).toBeFalse();
            expect(loadingFixture.componentInstance.visibleSections.map((section) => section.title)).toEqual(['Robot - standard']);
            expect(updateNode).not.toHaveBeenCalled();
        });

        it('does not save a selection that was only cleaned up because a source is missing', async () => {
            const nextTick = () => new Promise((resolve) => setTimeout(resolve));
            component.onSourceToggle(component.sections[1], false);
            await nextTick();
            updateNode.calls.reset();

            sources$.next(sources);
            fixture.detectChanges();
            await nextTick();

            expect(updateNode).not.toHaveBeenCalled();
        });
    });
});
