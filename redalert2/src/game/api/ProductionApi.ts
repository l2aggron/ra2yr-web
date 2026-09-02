export class ProductionApi {
    private readonly production: any;
    constructor(production: any) {
        this.production = production;
    }
    isAvailableForProduction(object: any): boolean {
        return this.production.isAvailableForProduction(object);
    }
    getAvailableObjects(queueType?: any): any[] {
        // BotManager is the only place a ProductionApi is built, so this filter
        // is bot-only by construction: a structure whose lone payload is a super
        // weapon the lobby option withholds is a dud, and a bot that buys one
        // has burned 5000 credits on nothing. The human sidebar, which reads
        // Production directly, still offers it.
        let objects = this.production
            .getAvailableObjects()
            .filter((obj: any) => !this.production.grantsNothingWithSuperWeaponsOff(obj));
        if (queueType !== undefined) {
            objects = objects.filter(obj => this.getQueueTypeForObject(obj) === queueType);
        }
        return objects;
    }
    getQueueTypeForObject(object: any): any {
        return this.production.getQueueTypeForObject(object);
    }
    getQueueData(queue: any): {
        size: number;
        maxSize: number;
        status: any;
        type: any;
        items: Array<{
            rules: any;
            quantity: number;
        }>;
    } {
        const queueData = this.production.getQueue(queue);
        return {
            size: queueData.currentSize,
            maxSize: queueData.maxSize,
            status: queueData.status,
            type: queueData.type,
            items: queueData.getAll().map(item => ({
                rules: item.rules,
                quantity: item.quantity
            }))
        };
    }
}
