import * as THREE from 'three';
import { UiObject } from '@/gui/UiObject';
import type { RadarClip } from './RadarTransmission';

/** The clip owns its mesh across HUD rebuilds. Only the current clip allocates a texture. */
export class RadarVideo implements RadarClip {
    readonly video = document.createElement('video');
    mesh?: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
    failed = false;
    private generation = 0;

    constructor(name: string) {
        const video = this.video;
        video.playsInline = true;
        video.preload = 'auto';
        video.onerror = () => { this.failed = true; };
        video.src = '/gameres/movies/md/' + encodeURIComponent(name.toLowerCase()) + '.webm';
    }

    get position() { return this.video.currentTime; }
    get ready() { return this.video.readyState >= this.video.HAVE_CURRENT_DATA; }
    get ended() { return this.video.ended; }

    play(volume: number) {
        if (!this.mesh) {
            const texture = new THREE.VideoTexture(this.video);
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.flipY = false;
            const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide });
            this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(140, 110), material);
            this.mesh.position.set(70, 55, UiObject.zIndexToWorld(2));
            this.mesh.frustumCulled = false;
        }
        const generation = ++this.generation;
        this.video.volume = volume;
        void this.video.play().catch(error => {
            // A deliberate pause or disposal aborts a pending play request.
            if (generation !== this.generation) return;
            console.warn('[RadarVideo] Playback failed', this.video.src, error);
            this.failed = true;
        });
    }

    pause() {
        this.generation++;
        this.video.pause();
    }

    dispose() {
        this.pause();
        this.video.onerror = null;
        this.video.removeAttribute('src');
        this.video.load();
        if (this.mesh) {
            this.mesh.removeFromParent();
            this.mesh.geometry.dispose();

            this.mesh.material.map?.dispose();
            this.mesh.material.dispose();
            this.mesh = undefined;
        }
    }
}
