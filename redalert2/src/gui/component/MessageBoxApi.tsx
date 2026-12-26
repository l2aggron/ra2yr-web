import { EventDispatcher } from '../../util/event';
import React from 'react';
import { jsx } from '../jsx/jsx';
import { HtmlView } from '../jsx/HtmlView';
import { CompositeDisposable } from '../../util/disposable/CompositeDisposable';
import { Dialog } from './Dialog';
import { PromptDialog } from './PromptDialog';
export interface ButtonConfig {
    label: string;
    onClick?: () => void;
}
export interface MessageBoxApiProps {
    viewport: any;
    uiScene: any;
    jsxRenderer: any;
}
export class MessageBoxApi {
    private viewport: any;
    private uiScene: any;
    private jsxRenderer: any;
    private disposables: CompositeDisposable;
    private component: any;
    private open = false;
    private _onChange = new EventDispatcher<MessageBoxApi, boolean>();
    get onChange() {
        return this._onChange.asEvent();
    }
    isOpen(): boolean {
        return this.open;
    }
    private setOpen(open: boolean): void {
        if (this.open === open) return;
        this.open = open;
        this._onChange.dispatch(this, open);
    }
    constructor(viewport: any, uiScene: any, jsxRenderer: any) {
        this.viewport = viewport;
        this.uiScene = uiScene;
        this.jsxRenderer = jsxRenderer;
        this.disposables = new CompositeDisposable();
    }
    show(message: string | React.ReactNode, buttons: string | ButtonConfig[], callback?: (() => void) | {
        className?: string;
    }) {
        this.disposables.dispose();
        const options = typeof callback === 'function' ? undefined : callback;
        let [element] = this.jsxRenderer.render(jsx(HtmlView, {
            innerRef: (ref: any) => (this.component = ref),
            component: Dialog,
            props: {
                children: typeof message === 'string' ? this.splitNewLines(message) : message,
                className: options?.className,
                viewport: this.viewport.value || this.viewport,
                zIndex: 101,
                buttons: typeof buttons === 'string'
                    ? [{
                            label: buttons,
                            onClick: () => {
                                this.destroy();
                                typeof callback === 'function' && callback();
                            }
                        }]
                    : (buttons ?? []).map(btn => ({
                        label: btn.label,
                        onClick: () => {
                            this.destroy();
                            btn.onClick?.();
                        }
                    }))
            }
        }));
        this.uiScene.add(element);
        this.disposables.add(element, () => this.uiScene.remove(element), () => (this.component = undefined));
        this.setOpen(true);
    }
    splitNewLines(text: string): React.ReactNode[] {
        return text.split(/\n/g).map((line, index) => index ? (<React.Fragment key={index}>
          <br />
          <span>{line}</span>
        </React.Fragment>) : (<span key={index}>{line}</span>));
    }
    async confirm(message: string, confirmLabel: string, cancelLabel: string): Promise<boolean> {
        return new Promise((resolve) => {
            this.show(message, [
                { label: confirmLabel, onClick: () => resolve(true) },
                { label: cancelLabel, onClick: () => resolve(false) }
            ]);
        });
    }
    async alert(message: string, buttonLabel: string): Promise<void> {
        return new Promise((resolve) => this.show(message, buttonLabel, resolve));
    }
    async prompt(promptText: string, submitLabel: string, cancelLabel: string, inputProps?: any): Promise<string | undefined> {
        this.disposables.dispose();
        return new Promise((resolve) => {
            let [element] = this.jsxRenderer.render(jsx(HtmlView, {
                innerRef: (ref: any) => (this.component = ref),
                component: PromptDialog,
                props: {
                    promptText,
                    submitLabel,
                    cancelLabel,
                    inputProps,
                    onSubmit: (value: string) => {
                        resolve(value);
                        this.destroy();
                    },
                    onDismiss: () => {
                        resolve(undefined);
                        this.destroy();
                    },
                    viewport: this.viewport.value || this.viewport
                }
            }));
            this.uiScene.add(element);
            this.disposables.add(element, () => this.uiScene.remove(element), () => (this.component = undefined));
            this.setOpen(true);
        });
    }
    updateViewport(viewport: any): void {
        this.viewport = viewport;
        this.component?.applyOptions((props: any) => (props.viewport = viewport.value || viewport));
    }
    updateText(text: string | React.ReactNode): void {
        this.component?.applyOptions((props: any) => {
            if (props.promptText) {
                props.promptText = text;
            }
            else {
                props.children = typeof text === 'string' ? this.splitNewLines(text) : text;
            }
        });
    }
    destroy(): void {
        this.disposables.dispose();
        this.setOpen(false);
    }
}
