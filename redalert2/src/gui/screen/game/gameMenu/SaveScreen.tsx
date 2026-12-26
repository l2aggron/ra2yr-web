import React from 'react';
import type { Strings } from '@/data/Strings';
import { StorageQuotaError } from '@/data/vfs/StorageQuotaError';
import { List, ListItem } from '@/gui/component/List';
import type { MessageBoxApi } from '@/gui/component/MessageBoxApi';
import type { ReplayManager } from '@/gui/ReplayManager';
import { HtmlView } from '@/gui/jsx/HtmlView';
import { jsx, type JsxElement } from '@/gui/jsx/jsx';
import { campaignStorage, deleteSlot, listSlots, loadSlot, saveSlot, type LoadedGame, type Slot } from '@/gui/save/SaveActions';
import { GameMenuScreen } from '../GameMenuScreen';

export interface SaveOptions {
    mission: string;
    replayOnly?: boolean;
    capture(name: string): Promise<Uint8Array | void>;
    enabled(): boolean;
}

interface Params {
    save?: SaveOptions;
    confirmLoad?: boolean;
    load?(loaded: LoadedGame): void;
    back(): void;
    inGame?: boolean;
}

interface Props {
    strings: Strings;
    rows: Slot[];
    selected?: Slot;
    description?: string;
    select(row?: Slot): void;
    edit(name: string): void;
    submit(): Promise<void>;
}

function SaveList({ strings, rows, selected, description, select, edit, submit }: Props) {
    const saving = description !== undefined;
    return <div className="replay-sel-form campaign-saves" style={{ display: 'flex', flexDirection: 'column',
        width: '100%', pointerEvents: 'auto', height: '100%', boxSizing: 'border-box', padding: 12 }}>
        <List title={strings.get(saving ? 'GUI:SaveMissionMenu' : 'GUI:LoadMissionMenu')} className="replay-list">
            {saving && <ListItem selected={!selected} onClick={() => select()}>{strings.get('TXT_EMPTY_SLOT')}</ListItem>}
            {rows.map(row => <ListItem key={row.id} selected={selected === row} data-save-id={row.id}
                onClick={() => select(row)} onDoubleClick={() => { select(row); return submit(); }}
                style={{ display: 'flex', gap: 8 }}>
                {row.obsolete && <span>{strings.get('TXT_OBSOLETE_SAVEGAME')}</span>}
                <span className="replay-name" style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap',
                    overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.start ? '[' + row.name + ']' : row.name}</span>
                <span className="replay-time">{row.time}</span>
            </ListItem>)}
        </List>
        {saving && <label className="field">{strings.get('GUI:Description')}
            <input type="text" maxLength={80} value={description}
                onChange={event => edit(event.target.value)} onKeyDown={event => {
                    event.stopPropagation();
                    if (event.key === 'Enter') submit();
                }} />
        </label>}
    </div>;
}

export class SaveScreen extends GameMenuScreen {
    private close?: () => void;

    constructor(private strings: Strings, private renderer: { render(node: JsxElement): any[] },
        private boxes: MessageBoxApi, private replays: ReplayManager) {
        super();
    }

    async onEnter({ save, load, back, inGame, confirmLoad }: Params) {
        const { strings, boxes, controller } = this;
        if (inGame) controller.toggleContentAreaVisibility(true);
        let selected: Slot | undefined;
        let description = save?.mission;
        let busy = false, closed = false, listErrorShown = false;
        this.close = () => { closed = true; };
        const confirm = async (key: string) => await boxes.confirm(strings.get(key),
            strings.get('TXT_YES'), strings.get('TXT_NO')) && !closed;
        const alert = (key: string) => boxes.alert(strings.get(key), strings.get('GUI:OK'));
        const run = async (action: () => Promise<void>) => {
            if (busy || closed) return;
            busy = true;
            try {
                await action();
            } catch (error) {
                console.error('[SaveScreen]', error);
                if (!closed) await alert(error instanceof StorageQuotaError ? 'TXT_DISKFULL' :
                    save ? 'TXT_ERROR_SAVING_GAME' : 'TXT_ERROR_LOADING_GAME');
                if (!closed) await refresh(false);
            } finally {
                busy = false;
            }
        };
        const submit = () => run(async () => {
            if (save) {
                if (!save.enabled()) return;
                const store = save.replayOnly ? undefined : await campaignStorage();
                let showing = false;
                let message;
                try {
                    message = await saveSlot(store, description!, async name => {
                        boxes.show(strings.get('TXT_SAVING_GAME'), []);
                        showing = true;
                        // Let the browser paint the message before capture blocks the UI thread.
                        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
                        if (closed) throw Error('Save dialog closed');
                        return save.capture(name);
                    }, confirm, selected?.id);
                } finally {
                    if (showing) boxes.destroy();
                }
                if (message && !closed) await alert(message);
                if (message === 'TXT_GAME_WAS_SAVED' || message === 'TXT_DISKFULL') await refresh(false);
            } else if (selected) {
                const row = selected;
                if (row.obsolete) {
                    await alert('TXT_OBSOLETE_SAVEGAME');
                    return refresh(false);
                }
                if ((inGame || confirmLoad) && !await confirm('GUI:LoadGame')) return;
                const loaded = await loadSlot(row.legacy ? undefined : await campaignStorage(), row, this.replays);
                if (closed) return;
                if (loaded.error !== undefined) {
                    await alert(loaded.error);
                    return refresh(false);
                }
                load?.(loaded as LoadedGame);
            }
        });
        const remove = () => run(async () => {
            const row = selected;
            if (!row) return;
            await deleteSlot(confirm, async () => {
                if (row.legacy) {
                    try {
                        await this.replays.deleteReplay(row.legacy);
                    } catch (error) {
                        if (!(error instanceof Error && error.name === 'NotFoundError')) throw error;
                    }
                } else await (await campaignStorage()).delete(row.id);
                await refresh();
            });
        });
        const buttons = () => {
            controller.setSidebarButtons([
                { label: strings.get(save ? 'GUI:SaveGame' : 'GUI:LoadGame'), onClick: submit,
                    disabled: save ? !save.enabled() : !selected },
                { label: strings.get('GUI:DeleteGame'), disabled: !selected, onClick: remove },
                { label: strings.get('GUI:Back'), isBottom: true, onClick: () => { if (!busy) back(); } },
            ]);
            controller.showSidebarButtons();
        };
        let form: any;
        const select = (row?: Slot) => {
            if (busy || closed) return;
            selected = row;
            if (save) description = row?.name ?? save.mission;
            form.applyOptions((props: Props) => Object.assign(props, { selected, description }));
            buttons();
        };
        const refresh = async (reportError = true) => {
            if (closed) return;
            // The next start of a mission overwrites its start file, so a manual save must not go there.
            const replays = save ? undefined : this.replays;
            let rows: Slot[];
            try {
                rows = save?.replayOnly ? [] : await listSlots(await campaignStorage(), replays);
                listErrorShown = false;
            } catch (error) {
                console.warn('[SaveScreen] Cannot list saves', error);
                if (!closed && reportError && !listErrorShown) {
                    await alert(save ? 'TXT_ERROR_SAVING_GAME' : 'TXT_ERROR_LOADING_GAME');
                }
                listErrorShown = true;
                rows = await listSlots(undefined, replays);
            }
            if (save) rows = rows.filter(row => !row.start);
            if (closed) return;
            selected = save ? undefined : rows[0];
            description = save?.mission;
            const props: Props = { strings, rows, selected, description, select, submit, edit: name => {
                if (busy || closed) return;
                description = name;
                form.applyOptions((props: Props) => props.description = name);
            } };
            controller.setMainComponent(this.renderer.render(jsx(HtmlView, {
                width: '100%', height: '100%', component: SaveList, props, innerRef: (ref: any) => form = ref,
            }))[0]);
            buttons();
        };
        buttons();
        await run(refresh);
    }

    destroy() {
        this.close?.();
        this.close = undefined;
    }

    async onLeave() {
        this.destroy();
        this.controller.setMainComponent();
        await this.controller.hideSidebarButtons();
    }
}
