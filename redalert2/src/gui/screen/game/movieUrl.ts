import { Engine } from '@/engine/Engine';

export function movieUrl(name: string) {
    const folder = Engine.isRedAlert2() ? 'ra2' : 'md';
    return '/gameres/movies/' + folder + '/' + encodeURIComponent(name.toLowerCase()) + '.webm';
}
