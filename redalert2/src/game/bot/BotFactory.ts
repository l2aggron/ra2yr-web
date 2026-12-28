import { AiDifficulty } from '../gameopts/GameOpts';
import { Bot } from './Bot';
import { DummyBot } from './DummyBot';
import { BotRegistry } from '../ai/thirdpartbot/BotRegistry';
import { ThirdPartyBotAdapter } from '../ai/thirdpartbot/ThirdPartyBotAdapter';
import { BuiltInBotAdapter } from '../ai/thirdpartbot/builtIn/BuiltInBotAdapter';
import { SUPALOSA_BOTS } from '../ai/thirdpartbot/builtIn/botProfiles';

export class BotFactory {
    create(player: {
        isAi: boolean;
        name: string;
        aiDifficulty: AiDifficulty;
        country: {
            name: string;
        };
        customBotId?: string;
    }): Bot {
        if (!player.isAi) {
            throw new Error(`Player "${player.name}" is not an AI`);
        }

        if (player.aiDifficulty === AiDifficulty.Custom) {
            const registry = BotRegistry.getInstance();
            if (player.customBotId) {
                const builtIn = SUPALOSA_BOTS.get(player.customBotId);
                if (builtIn) return new BuiltInBotAdapter(player.name, player.country.name, builtIn.profile);
                const meta = registry.get(player.customBotId);
                if (meta) {
                    console.info(`[BotFactory] Using bot "${meta.displayName}" for "${player.name}"`);
                    return new ThirdPartyBotAdapter(player.name, player.country.name, meta);
                }
            } else {
                const meta = registry.getUploadedBots()[0];
                if (meta) return new ThirdPartyBotAdapter(player.name, player.country.name, meta);
            }
            console.warn(`[BotFactory] Missing custom bot "${player.customBotId ?? ''}" for "${player.name}", using Training Dummy`);
            return new DummyBot(player.name, player.country.name);
        }
        // Medium doubles as the stationary "Training Dummy" lobby option.
        if (player.aiDifficulty === AiDifficulty.Medium ||
            player.aiDifficulty === AiDifficulty.MediumSea) {
            return new DummyBot(player.name, player.country.name);
        }
        throw new Error(`Unsupported AI difficulty "${player.aiDifficulty}"`);
    }
}
