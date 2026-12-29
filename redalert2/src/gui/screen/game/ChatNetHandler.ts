import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { ChatRecipientType } from '@/network/chat/ChatMessage';
import { RECIPIENT_ALL, RECIPIENT_TEAM } from '@/network/gservConfig';
import { validChatText, type LanChat, type LanMatchSession } from '@/network/lan/LanMatchSession';
import type { ChatHistory } from '@/gui/chat/ChatHistory';
import type { ChatMessageFormat } from '@/gui/chat/ChatMessageFormat';
import type { GameMenu } from './GameMenu';
import type { MessageList } from './component/hud/viewmodel/MessageList';

type Recipient = { type: ChatRecipientType; name: string };
type ChatPlayer = { name: string; isAi: boolean; defeated: boolean; color: { asHexString(): string } };

export class ChatNetHandler {
    private disposables = new CompositeDisposable();

    constructor(
        private session: Pick<LanMatchSession, 'onChat' | 'sendChat'>,
        private messageList: MessageList,
        private chatHistory: Pick<ChatHistory, 'addChatMessage'>,
        private chatMessageFormat: Pick<ChatMessageFormat, 'formatPrefixPlain'>,
        private localPlayer: ChatPlayer,
        private game: {
            currentTick: number;
            getPlayerByName(name: string): ChatPlayer;
            getNonNeutralPlayers(): ChatPlayer[];
            alliances: { getAllies(player: ChatPlayer): ChatPlayer[] };
        },
        private replayRecorder: { recordChatMessage(tick: number, from: string, text: string): void } | undefined,
        private mutedPlayers: Set<string>,
        private playIncomingMessage: () => void,
        private strings: { get(key: string): string },
    ) {}

    init(menu: Pick<GameMenu, 'onSendMessage'>): void {
        this.session.onChat.subscribe(this.handleMessage);
        menu.onSendMessage.subscribe(this.submitFromMenu);
        this.disposables.add(
            () => this.session.onChat.unsubscribe(this.handleMessage),
            () => menu.onSendMessage.unsubscribe(this.submitFromMenu),
        );
    }

    private submitFromMenu = ({ value, recipient }: { value: string; recipient: Recipient }) => {
        this.submitMessage(value, recipient);
    };

    private handleMessage = ({ from, text, team }: LanChat): void => {
        const own = from === this.localPlayer.name;
        if (!own && this.mutedPlayers.has(from)) return;
        const to = { type: ChatRecipientType.Channel, name: team ? RECIPIENT_TEAM : RECIPIENT_ALL };
        const message = { from, to, text, time: new Date() };
        const color = this.game.getPlayerByName(from).color.asHexString();
        if (!team) this.replayRecorder?.recordChatMessage(this.game.currentTick, from, text);
        this.messageList.addChatMessage(this.chatMessageFormat.formatPrefixPlain(message), text, color);
        if (!own) this.playIncomingMessage();
        this.chatHistory.addChatMessage(message);
    };

    submitMessage(text: string, recipient: Recipient): void {
        if (!validChatText(text) || recipient.type !== ChatRecipientType.Channel) return;
        const team = recipient.name === RECIPIENT_TEAM;
        if (!team && recipient.name !== RECIPIENT_ALL) return;
        const local = this.localPlayer;
        const others = this.game.getNonNeutralPlayers().filter(p => p.name !== local.name);
        const allies = team ? this.game.alliances.getAllies(local) : undefined;
        const recipients = new Set<string>();
        for (const player of others) {
            if (player.isAi) continue;
            if (allies && !allies.includes(player)) continue;
            if (!local.defeated && this.mutedPlayers.has(player.name)) continue;
            recipients.add(player.name);
        }
        if (local.defeated && allies && others.some(player => !allies.includes(player))) {
            this.messageList.addSystemMessage(this.strings.get('TXT_OBSERVER_CANT_SEND'), local, undefined, true);
            // Retail sends to nobody but still shows the player's own line (asm:620005).
            recipients.clear();
        }
        this.handleMessage({ from: local.name, text, team });
        this.session.sendChat(text, team, recipients);
    }

    dispose(): void {
        this.disposables.dispose();
    }
}
