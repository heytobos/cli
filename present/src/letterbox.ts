export const STAGE_WIDTH = 1920;
export const STAGE_HEIGHT = 1080;

/** What of the container is seen: enlarged `zoom` times, its top left corner moved to `x`, `y`. */
export interface Look {
  zoom: number;
  x: number;
  y: number;
}

export interface Letterbox {
  stage: HTMLElement;
  readonly at: Readonly<Look>;
  /** Enlarge the stage, moved no further than its edges, or centred where it is the smaller. */
  look: (to: Look) => void;
  destroy: () => void;
}

/** Where a stage of `size` that starts at `start` may go in `room`, asked for `to`. */
function within(to: number, zoom: number, start: number, size: number, room: number): number {
  const [from, long] = [start * zoom, size * zoom];
  if (long <= room) return (room - long) * (start ? 1 / 2 : 0) - from;
  return Math.min(-from, Math.max(room - long - from, to));
}

/**
 * A 1920×1080 stage inside `container`, scaled to fit: centred with bars, or in its top left corner
 * (`start`). Its scale is the stage's `--tobos-scale`. Offsets are rounded to whole device pixels:
 * Safari draws hairlines otherwise.
 */
export function letterbox(container: HTMLElement, align: 'center' | 'start' = 'center'): Letterbox {
  container.classList.add('tobos-letterbox');
  const stage = document.createElement('div');
  stage.className = 'tobos-stage';
  container.append(stage);
  let at: Look = { zoom: 1, x: 0, y: 0 };
  const fit = () => {
    const { width, height } = container.getBoundingClientRect();
    const contain = Math.min(width / STAGE_WIDTH, height / STAGE_HEIGHT);
    const cover = Math.max(width / STAGE_WIDTH, height / STAGE_HEIGHT);
    // A room within two pixels of 16:9 across, as a 16:9 frame is once the browser rounds its
    // page to whole pixels, is filled: a bar that thin is only a dark hairline.
    const scale = (cover - contain) * STAGE_WIDTH < 2 ? cover : contain;
    const dpr = window.devicePixelRatio || 1;
    const before = align === 'center' ? 1 / 2 : 0;
    const x = Math.round((width - STAGE_WIDTH * scale) * before * dpr) / dpr;
    const y = Math.round((height - STAGE_HEIGHT * scale) * before * dpr) / dpr;
    if (at.zoom > 1) {
      const { zoom } = at;
      at = {
        zoom,
        x: within(at.x, zoom, x, STAGE_WIDTH * scale, width),
        y: within(at.y, zoom, y, STAGE_HEIGHT * scale, height),
      };
    } else at = { zoom: 1, x: 0, y: 0 };
    stage.style.transform = `translate(${at.x + x * at.zoom}px, ${at.y + y * at.zoom}px) scale(${scale * at.zoom})`;
    stage.style.setProperty('--tobos-scale', String(scale));
  };
  const observer = new ResizeObserver(fit);
  observer.observe(container);
  fit();
  return {
    stage,
    get at() {
      return at;
    },
    look: (to) => {
      at = to;
      fit();
    },
    destroy: () => {
      observer.disconnect();
      stage.remove();
    },
  };
}
