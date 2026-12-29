import { chooserTitle, games, switchUrl, type Edition } from '../../engine/EditionChoice';
import { LocalPrefs, StorageKey } from '../../LocalPrefs';
import './EditionChooser.css';

export function chooseEdition(): Promise<Edition> {
    return new Promise(resolve => {
        const dialog = document.createElement('dialog');
        dialog.className = 'edition-chooser';
        dialog.setAttribute('aria-labelledby', 'edition-title');
        // Esc closes a modal dialog even when `cancel` is prevented, if the page had no click yet.
        dialog.onclose = () => dialog.showModal();
        const title = document.createElement('h1');
        title.id = 'edition-title';
        title.textContent = chooserTitle(navigator.language);
        dialog.append(title);
        for (const edition of ['ra2', 'yr'] as const) {
            const button = document.createElement('button');
            button.type = 'button';
            button.autofocus = edition === 'ra2';
            button.textContent = games[edition];
            button.onclick = () => {
                dialog.onclose = null;
                dialog.close();
                dialog.remove();
                resolve(edition);
            };
            dialog.append(button);
        }
        document.body.append(dialog);
        dialog.showModal();
    });
}

export function switchEdition(edition: Edition): void {
    LocalPrefs.browser().setItem(StorageKey.Edition, edition);
    window.history.replaceState(null, '', switchUrl(window.location.href));
    window.location.reload();
}
