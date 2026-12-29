import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'bun:test';
import { ChatInput } from '@/gui/component/ChatInput';
import { ChatRecipientType } from '@/network/chat/ChatMessage';
import { RECIPIENT_ALL } from '@/network/gservConfig';

function input(channelsOnly: boolean) {
    const chatHistory = {
        lastComposeTarget: { value: { type: ChatRecipientType.Whisper, name: 'Alice' } },
        lastWhisperFrom: { value: 'Alice' },
    };
    let change!: (event: { target: { value: string } }) => void;
    function Probe() {
        const element = (ChatInput as any).render({
            channelsOnly, channels: [RECIPIENT_ALL], chatHistory, strings: { get: (key: string) => key },
        }, null);
        change = element.props.children[1].props.onChange;
        return element;
    }
    return { html: renderToStaticMarkup(<Probe />), change };
}

test('match input ignores a saved whisper recipient', () => {
    expect(input(true).html).toContain('TS:ToAll');
});

for (const value of ['/w Bob hello', '/r hello']) {
    test('match input preserves literal ' + value, () => {
        for (const channelsOnly of [true, false]) {
            const { change } = input(channelsOnly);
            const target = { value };
            change({ target });
            expect(target.value).toBe(channelsOnly ? value : '');
        }
    });
}
