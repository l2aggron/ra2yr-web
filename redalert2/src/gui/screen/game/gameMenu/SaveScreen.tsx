import React from 'react';
import type { Strings } from '@/data/Strings';
import { StorageQuotaError } from '@/data/vfs/StorageQuotaError';
import { List, ListItem } from '@/gui/component/List';
import type { MessageBoxApi } from '@/gui/component/MessageBoxApi';
import type { ReplayManager } from '@/gui/ReplayManager';
import { HtmlView } from '@/gui/jsx/HtmlView';
import { jsx, type JsxElement } from '@/gui/jsx/jsx';
import { campaignStorage, deleteSlot, listSlots, saveSlot, type Slot } from '@/gui/save/SaveActions';
import { GameMenuScreen } from '../GameMenuScreen';

export interface SaveOptions {
    mission: string;
    capture(name: string): Promise<Uint8Array>;
    enabled(): boolean;
}

interface Params {
    save?: SaveOptions;
    load?(slot: Slot): void;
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
    submit(): void;
}

function SaveList({ strings, rows, selected, description, select, edit, submit }: Props) {
    const saving = description !== undefined;
    return <div className="replay-sel-form campaign-saves" style={{ display: 'flex', flexDirection: 'column',
        width: '100%', pointerEvents: 'auto', height: '100%', boxSizing: 'border-box', padding: 12 }}>
        <List title={strings.get(saving ? 'GUI:SaveMissionMenu' : 'GUI:LoadMissionMenu')} className="replay-list">
            {saving && <ListItem selected={!selected} onClick={() => select()}>{strings.get('TXT_EMPTY_SLOT')}</ListItem>}
            {rows.map(row => <ListItem key={row.id} selected={selected === row} data-save-id={row.id}
                onClick={() => select(row)} onDoubleClick={() => { select(row); submit(); }}
                style={{ display: 'flex', gap: 8 }}>
                {row.obsolete && <span>{strings.get('TXT_OBSOLETE_SAVEGAME')}</span>}
                <span className="replay-name" style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap',
                    overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.start ? '[' + row.name + ']' : row.name}</span>
                <span className="replay-time">{row.time}</span>
            </ListItem>)}
        </List>
        {saving && <label className="field">{strings.get('GUI:Description')}
            <input type="text" maxLength={80} key={selected?.id ?? ''} defaultValue={description}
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

    async onEnter({ save, load, back, inGame }: Params) {
        const { strings, boxes, controller } = this;
        if (inGame) controller.toggleContentAreaVisibility(true);
        let selected: Slot | undefined;
        let description = save?.mission;
        let busy = false, closed = false;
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
            } finally {
                busy = false;
            }
        };
        const submit = () => run(async () => {
            if (save) {
                if (!save.enabled()) return;
                const message = await saveSlot(await campaignStorage(), description!, save.capture, confirm, selected?.id);
                if (message && !closed) await alert(message);
                if (message === 'TXT_GAME_WAS_SAVED') await refresh();
            } else if (selected) {
                if (selected.obsolete) return alert('TXT_OBSOLETE_SAVEGAME');
                const row = selected;
                if (!inGame || await confirm('GUI:LoadGame')) load?.(row);
            }
        });
        const remove = () => run(async () => {
            const row = selected;
            if (!row) return;
            await deleteSlot(confirm, async () => {
                if (row.legacy) await this.replays.deleteReplay(row.legacy);
                else await (await campaignStorage()).delete(row.id);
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
        const refresh = async () => {
            // The next start of a mission overwrites its start file, so a manual save must not go there.
            const rows = (await listSlots(await campaignStorage(), save ? undefined : this.replays))
                .filter(row => !save || !row.start);
            if (closed) return;
            selected = save ? undefined : rows[0];
            description = save?.mission;
            const props: Props = { strings, rows, selected, description, select, submit, edit: name => description = name };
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
