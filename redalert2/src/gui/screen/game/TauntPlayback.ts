import { ChannelType } from '@/engine/sound/ChannelType';
import { pad } from '@/util/string';
export class TauntPlayback {
    private static readonly COUNTRY_CODES = new Map([
        ['Americans', 'am'],
        ['French', 'fr'],
        ['Germans', 'ge'],
        ['British', 'br'],
        ['Russians', 'ru'],
        ['Confederation', 'cu'],
        ['Africans', 'li'],
        ['Arabs', 'ir'],
        ['Alliance', 'ko'],
        ['YuriCountry', 'yu'],
    ]);
    private generation = 0;
    private current?: { stop(): void };

    constructor(private audioSystem: any, private taunts: any) {}

    stop(): void {
        this.generation++;
        this.current?.stop();
        this.current = undefined;
    }

    async playTaunt(player: { name: string; country?: { name: string } }, tauntNumber: number): Promise<void> {
        if (!player.country) return;
        const fileName = this.getTauntFileName(player.country.name, tauntNumber);
        const generation = ++this.generation;
        try {
            const file = await this.taunts.get(fileName);
            if (!file) {
                console.warn(`Taunt file "${fileName}" not found.`);
                return;
            }
            if (generation !== this.generation) return;
            this.current?.stop();
            this.current = this.audioSystem.playWavFile(file, ChannelType.Voice);
        } catch (error) {
            console.warn(`Cannot play taunt "${fileName}".`, error);
        }
    }

    private getTauntFileName(countryName: string, tauntNumber: number): string {
        const countryCode = TauntPlayback.COUNTRY_CODES.get(countryName);
        return `tau${countryCode}${pad(tauntNumber, '00')}.wav`;
    }
}
