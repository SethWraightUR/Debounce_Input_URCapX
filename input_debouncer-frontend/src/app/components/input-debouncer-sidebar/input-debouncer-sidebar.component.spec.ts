import { NO_ERRORS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { BehaviorSubject, Observable, of, Subject } from 'rxjs';
import { GlobalVariable, SidebarPresenterAPI, SignalEvent } from '@universal-robots/contribution-api';
import { APPLICATION_NODE_TYPE, DebouncedInput, InputDebouncerApplicationNodeNode } from '../input-debouncer-application-node/input-debouncer-application-node.node';
import { InputDebouncerSidebarComponent, NODE_POLL_MS } from './input-debouncer-sidebar.component';

function input(signalId: string, overrides: Partial<DebouncedInput> = {}): DebouncedInput {
    return {
        groupId: 'robot',
        sourceId: 'standard',
        signalId,
        signalName: `Input ${signalId}`,
        enabled: true,
        variableName: `db_${signalId}`,
        debounceTime: 0.05,
        ...overrides,
    };
}

describe('InputDebouncerSidebarComponent', () => {
    let fixture: ComponentFixture<InputDebouncerSidebarComponent>;
    let node: InputDebouncerApplicationNodeNode;
    let variables$: BehaviorSubject<GlobalVariable[]>;
    let programStatus$: BehaviorSubject<string>;
    let signalEvents: Map<string, Subject<SignalEvent>>;
    let getApplicationNode: jasmine.Spy;
    let getSourceUpdates: jasmine.Spy;
    let api: SidebarPresenterAPI;

    /** Lets the promise of the first node read finish and the view update. */
    async function settle(): Promise<void> {
        await fixture.whenStable();
        fixture.detectChanges();
    }

    /** Emits a signal event as PolyScope X does when an input changes. */
    function emitSignal(sourceId: string, signalID: string, value: unknown): void {
        signalEvents.get(sourceId)!.next({ signalID, type: 'value', value } as SignalEvent);
        fixture.detectChanges();
    }

    function open(): Promise<void> {
        fixture.componentRef.setInput('presenterAPI', api);
        fixture.detectChanges();
        return settle();
    }

    function rowTexts(selector: string): string[] {
        return Array.from(fixture.nativeElement.querySelectorAll(`[data-testid="status-row"] [data-testid="${selector}"]`)).map((element) =>
            (element as HTMLElement).textContent!.trim(),
        );
    }

    /** The notice element, which is always in the layout so that it keeps its space while it is hidden. */
    function notRunningElement(): HTMLElement {
        return fixture.nativeElement.querySelector('[data-testid="not-running"]');
    }

    /** The notice if it is visible, or null while it is hidden. */
    function notRunningNotice(): HTMLElement | null {
        const element = notRunningElement();
        return getComputedStyle(element).visibility === 'hidden' ? null : element;
    }

    function tableTop(): number {
        return (fixture.nativeElement.querySelector('.status-table') as HTMLElement).getBoundingClientRect().top;
    }

    function states(selector: 'actual-state' | 'debounced-state'): string[] {
        return Array.from(fixture.nativeElement.querySelectorAll(`[data-testid="${selector}"]`)).map((element) =>
            (element as HTMLElement).getAttribute('data-state')!,
        );
    }

    beforeEach(async () => {
        node = {
            type: APPLICATION_NODE_TYPE,
            version: '1.0.0',
            inputs: [input('in0'), input('in1'), input('in2', { enabled: false })],
        };
        variables$ = new BehaviorSubject<GlobalVariable[]>([]);
        programStatus$ = new BehaviorSubject<string>('RUNNING');
        signalEvents = new Map();
        getApplicationNode = jasmine.createSpy('getApplicationNode').and.callFake(async () => node);
        getSourceUpdates = jasmine.createSpy('getSourceUpdates').and.callFake((_group: string, sourceId: string) => {
            if (!signalEvents.has(sourceId)) {
                signalEvents.set(sourceId, new Subject<SignalEvent>());
            }
            return signalEvents.get(sourceId)!;
        });
        api = {
            applicationService: { getApplicationNode },
            sourceService: { getSourceUpdates },
            symbolService: { globalVariables: () => variables$ },
            programExecutionService: { getProgramStatus: () => programStatus$ },
        } as unknown as SidebarPresenterAPI;

        await TestBed.configureTestingModule({
            declarations: [InputDebouncerSidebarComponent],
            imports: [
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

        fixture = TestBed.createComponent(InputDebouncerSidebarComponent);
    });

    it('shows a message while no input is ticked', async () => {
        node.inputs = [input('in0', { enabled: false })];
        await open();

        expect(fixture.nativeElement.querySelector('[data-testid="no-inputs"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelectorAll('[data-testid="status-row"]').length).toBe(0);
    });

    it('lists the ticked inputs only, with the name of their variable', async () => {
        await open();

        expect(fixture.nativeElement.querySelector('[data-testid="no-inputs"]')).toBeNull();
        expect(rowTexts('signal-name')).toEqual(['Input in0', 'Input in1']);
        expect(rowTexts('variable-name')).toEqual(['db_in0', 'db_in1']);
    });

    it('reads the application node by its type', async () => {
        await open();
        expect(getApplicationNode).toHaveBeenCalledWith(APPLICATION_NODE_TYPE);
    });

    it('shows every state as unknown until values arrive', async () => {
        await open();

        expect(states('actual-state')).toEqual(['unknown', 'unknown']);
        expect(states('debounced-state')).toEqual(['unknown', 'unknown']);
    });

    it('follows the actual state of each input from its source', async () => {
        await open();

        emitSignal('standard', 'in0', true);
        expect(states('actual-state')).toEqual(['on', 'unknown']);

        emitSignal('standard', 'in1', false);
        emitSignal('standard', 'in0', false);
        expect(states('actual-state')).toEqual(['off', 'off']);
    });

    it('subscribes once per source and only for boolean inputs', async () => {
        node.inputs = [input('in0'), input('in1'), input('in0', { sourceId: 'tool' })];
        await open();

        expect(getSourceUpdates).toHaveBeenCalledTimes(2);
        expect(getSourceUpdates).toHaveBeenCalledWith('robot', 'standard', jasmine.objectContaining({ direction: 'IN', valueType: 'BOOLEAN' }));
        expect(getSourceUpdates).toHaveBeenCalledWith('robot', 'tool', jasmine.any(Object));
    });

    it('ignores signals that are not shown and events without a digital value', async () => {
        await open();

        emitSignal('standard', 'in2', true);
        emitSignal('standard', 'in0', 'CURRENT');
        expect(states('actual-state')).toEqual(['unknown', 'unknown']);
    });

    it('follows the debounced variable through the global variables', async () => {
        await open();

        variables$.next([
            { name: 'db_in0', value: 'True' },
            { name: 'db_in1', value: 'False' },
            { name: 'unrelated', value: 'True' },
        ]);
        fixture.detectChanges();
        expect(states('debounced-state')).toEqual(['on', 'off']);

        variables$.next([{ name: 'db_in0', value: 'False' }]);
        fixture.detectChanges();
        expect(states('debounced-state')).toEqual(['off', 'unknown']);
    });

    it('shows the actual and debounced states independently', async () => {
        await open();

        emitSignal('standard', 'in0', true);
        variables$.next([{ name: 'db_in0', value: 'False' }]);
        fixture.detectChanges();

        expect(states('actual-state')[0]).toBe('on');
        expect(states('debounced-state')[0]).toBe('off');
    });

    describe('program status', () => {
        function emitStatus(status: string): void {
            programStatus$.next(status);
            fixture.detectChanges();
        }

        async function openWithValues(): Promise<void> {
            await open();
            emitSignal('standard', 'in0', true);
            variables$.next([
                { name: 'db_in0', value: 'True' },
                { name: 'db_in1', value: 'False' },
            ]);
            fixture.detectChanges();
        }

        it('shows the debounced states while the program is running', async () => {
            await openWithValues();

            expect(states('debounced-state')).toEqual(['on', 'off']);
        });

        it('shows the debounced states as unknown when the program stops, but keeps the actual states', async () => {
            await openWithValues();

            emitStatus('STOPPED');

            expect(states('debounced-state')).toEqual(['unknown', 'unknown']);
            expect(states('actual-state')).toEqual(['on', 'unknown']);
        });

        it('shows the debounced states as unknown while the program is paused', async () => {
            await openWithValues();

            emitStatus('PAUSED');

            expect(states('debounced-state')).toEqual(['unknown', 'unknown']);
        });

        it('shows the debounced states again when the program runs again', async () => {
            await openWithValues();
            emitStatus('STOPPED');

            emitStatus('RUNNING');

            expect(states('debounced-state')).toEqual(['on', 'off']);
        });

        it('keeps showing the debounced states for a status that is not recognized', async () => {
            await openWithValues();

            emitStatus('SOMETHING_NEW');

            expect(states('debounced-state')).toEqual(['on', 'off']);
            expect(notRunningNotice()).toBeNull();
        });

        describe('"only available while program is running" notice', () => {
            it('is not shown while the program is running', async () => {
                await open();

                expect(notRunningNotice()).toBeNull();
            });

            it('is shown in red between the title and the table when the program is stopped', async () => {
                await open();

                emitStatus('STOPPED');

                const notice = notRunningNotice();
                expect(notice).not.toBeNull();
                expect(notice!.textContent!.trim()).toBe('presenter.input-debouncer-sidebar.not-running');
                const section: HTMLElement = fixture.nativeElement.querySelector('section.sidebar');
                const order = Array.from(section.children).map((element) => element.className || element.tagName);
                expect(order.indexOf('not-running')).toBe(order.indexOf('title') + 1);
                expect(order.indexOf('status-table')).toBeGreaterThan(order.indexOf('not-running'));
            });

            it('keeps its space while hidden, so the table does not move when it appears or disappears', async () => {
                await open();
                const topWhileRunning = tableTop();

                emitStatus('STOPPED');
                expect(notRunningNotice()).not.toBeNull();
                expect(tableTop()).toBe(topWhileRunning);

                emitStatus('RUNNING');
                expect(notRunningNotice()).toBeNull();
                expect(tableTop()).toBe(topWhileRunning);
                expect(notRunningElement().getBoundingClientRect().height).toBeGreaterThan(0);
            });

            it('keeps its space even when the page styles hide common utility classes', async () => {
                const pageStyles = document.createElement('style');
                pageStyles.textContent = '.hidden, .invisible, [hidden] { display: none !important; }';
                document.head.appendChild(pageStyles);
                try {
                    await open();
                    const topWhileRunning = tableTop();

                    emitStatus('STOPPED');
                    expect(tableTop()).toBe(topWhileRunning);

                    emitStatus('RUNNING');
                    expect(tableTop()).toBe(topWhileRunning);
                    expect(notRunningElement().getBoundingClientRect().height).toBeGreaterThan(0);
                } finally {
                    pageStyles.remove();
                }
            });

            it('is hidden from assistive technology while it is not shown', async () => {
                await open();
                expect(notRunningElement().getAttribute('aria-hidden')).toBe('true');

                emitStatus('STOPPED');
                expect(notRunningElement().getAttribute('aria-hidden')).toBe('false');
            });

            it('is shown while the program is paused', async () => {
                await open();

                emitStatus('PAUSED');

                expect(notRunningNotice()).not.toBeNull();
            });

            it('disappears as soon as the program runs', async () => {
                await open();
                emitStatus('STOPPED');
                expect(notRunningNotice()).not.toBeNull();

                emitStatus('RUNNING');

                expect(notRunningNotice()).toBeNull();
            });

            it('is shown when the sidebar opens while the program is stopped', async () => {
                programStatus$ = new BehaviorSubject<string>('STOPPED');
                await open();

                expect(notRunningNotice()).not.toBeNull();
            });

            it('is shown even when no input is ticked', async () => {
                node.inputs = [];
                await open();
                emitStatus('STOPPED');

                expect(notRunningNotice()).not.toBeNull();
            });

            it('is not shown when the program status is not known', async () => {
                delete (api as unknown as Record<string, unknown>)['programExecutionService'];
                await open();

                expect(notRunningNotice()).toBeNull();
            });
        });

        it('shows the variables as they are when the program status cannot be read', async () => {
            programStatus$ = new BehaviorSubject<string>('STOPPED');
            await openWithValues();
            expect(states('debounced-state')).toEqual(['unknown', 'unknown']);

            spyOn(console, 'error');
            programStatus$.error(new Error('unavailable'));
            fixture.detectChanges();

            expect(states('debounced-state')).toEqual(['on', 'off']);
        });

        it('asks for the program status on the channel of the API when the API has no program execution service', async () => {
            const requestObserve = jasmine.createSpy('requestObserve').and.returnValue(programStatus$);
            const channel = { request: () => Promise.resolve(), requestObserve };
            const apiWithoutService = api as unknown as Record<string, unknown>;
            delete apiWithoutService['programExecutionService'];
            apiWithoutService['programService'] = { eventTarget: channel };
            await openWithValues();

            expect(requestObserve.calls.mostRecent().args[0]).toBe('ur.web.message.ProgramExecutionService.getStatus');
            emitStatus('PAUSED');
            expect(states('debounced-state')).toEqual(['unknown', 'unknown']);
        });

        it('shows the variables as they are when the API has no program execution service', async () => {
            delete (api as unknown as Record<string, unknown>)['programExecutionService'];
            await openWithValues();

            expect(states('debounced-state')).toEqual(['on', 'off']);
        });
    });

    describe('when the application node changes', () => {
        beforeEach(() => {
            jasmine.clock().install();
        });

        afterEach(() => {
            jasmine.clock().uninstall();
        });

        async function poll(): Promise<void> {
            jasmine.clock().tick(NODE_POLL_MS);
            await settle();
        }

        it('shows a newly ticked input and drops one that was unticked', async () => {
            await open();
            emitSignal('standard', 'in0', true);

            node = { ...node, inputs: [input('in0', { enabled: false }), input('in1'), input('in2')] };
            await poll();

            expect(rowTexts('signal-name')).toEqual(['Input in1', 'Input in2']);
        });

        it('keeps the state of an input that stays ticked', async () => {
            await open();
            emitSignal('standard', 'in1', true);

            node = { ...node, inputs: [input('in1'), input('in2')] };
            await poll();

            expect(states('actual-state')).toEqual(['on', 'unknown']);
        });

        it('does not subscribe again when nothing changed', async () => {
            await open();
            const calls = getSourceUpdates.calls.count();

            await poll();
            await poll();

            expect(getSourceUpdates.calls.count()).toBe(calls);
        });

        it('keeps what is shown when the node cannot be read', async () => {
            await open();

            getApplicationNode.and.rejectWith(new Error('unavailable'));
            await poll();

            expect(rowTexts('signal-name')).toEqual(['Input in0', 'Input in1']);
        });

        it('follows the renamed variable of an input', async () => {
            await open();
            variables$.next([{ name: 'door_closed', value: 'True' }]);

            node = { ...node, inputs: [input('in0', { variableName: 'door_closed' }), input('in1')] };
            await poll();

            expect(rowTexts('variable-name')).toEqual(['door_closed', 'db_in1']);
            expect(states('debounced-state')).toEqual(['on', 'unknown']);
        });
    });

    it('stops following everything when it is destroyed', async () => {
        await open();
        const source = signalEvents.get('standard')!;
        expect(source.observed).toBeTrue();
        expect(variables$.observed).toBeTrue();
        expect(programStatus$.observed).toBeTrue();

        fixture.destroy();

        expect(source.observed).toBeFalse();
        expect(variables$.observed).toBeFalse();
        expect(programStatus$.observed).toBeFalse();
    });
});
