/** A slide's ghost while it loads (skeleton.css): the viewer's page holds one from its first paint, and the app shows the same. */
export const SKELETON =
  '<div class="tobos-skeleton" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>';

/** A ghost on `stage`: the one the page's HTML came with, while no stage has taken it, or a new one. */
export function skeleton(stage: HTMLElement): HTMLElement {
  let ghost = document.querySelector<HTMLElement>('#tobos > .tobos-skeleton');
  if (!ghost) {
    const box = document.createElement('div');
    box.innerHTML = SKELETON;
    ghost = box.firstElementChild as HTMLElement;
  }
  stage.append(ghost);
  return ghost;
}

export function unveil(ghost: HTMLElement) {
  ghost.classList.add('tobos-drawn');
  window.setTimeout(() => ghost.remove(), 600);
}
