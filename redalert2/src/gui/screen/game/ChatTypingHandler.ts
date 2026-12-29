import { ChatRecipientType } from '@/network/chat/ChatMessage';
import { RECIPIENT_ALL, RECIPIENT_TEAM } from '@/network/gservConfig';
import type { WorldInteraction } from './worldInteraction/WorldInteraction';
export class ChatTypingHandler {
    private isTyping = false;
    constructor(private world: Pick<WorldInteraction, 'keyboardHandler' | 'arrowScrollHandler' | 'releaseHeldKeys'>, private messageList: any, private chatHistory: any) { }
    startTyping(): void {
        if (!this.isTyping) {
            this.world.releaseHeldKeys();
            this.world.keyboardHandler.pause();
            this.world.arrowScrollHandler.pause();
            this.messageList.openEditLine();
            this.isTyping = true;
        }
    }
    endTyping(): void {
        if (this.isTyping) {
            this.world.keyboardHandler.unpause();
            this.world.arrowScrollHandler.unpause();
            this.messageList.closeEditLine();
            this.isTyping = false;
        }
    }
    handleKeyDown(event: KeyboardEvent): void {
        if (this.isTyping) {
            return;
        }
        if (event.key === 'Enter' || event.key === 'Backspace') {
            this.chatHistory.lastComposeTarget.value = {
                type: ChatRecipientType.Channel,
                name: event.key === 'Enter' ? RECIPIENT_ALL : RECIPIENT_TEAM,
            };
            this.startTyping();
        }
    }
    handleKeyUp(event: KeyboardEvent): void {
    }
    dispose(): void {
        this.world.keyboardHandler.unpause();
        this.world.arrowScrollHandler.unpause();
        this.messageList.closeEditLine();
    }
}
