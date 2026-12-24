import { PREVIEW_BOX, PREVIEW_IMAGE, previewPlaceholder } from './project-card';

const CARD =
  'group relative flex flex-col min-w-0 bg-base-200 border border-base-content/10 rounded-lg overflow-hidden ' +
  'cursor-pointer outline-none transition-colors hover:border-base-content/25 ' +
  'focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/40';

export type PictureCardContent = {
  title: string;
  description?: string;
  /** The picture's address; empty for none. */
  picture: string;
  /** The picture reaches the edges of what it shows, and gets some air around it. */
  cropped?: boolean;
  /** What a click does: follow a link, or something here. */
  role: 'link' | 'button';
  tooltip?: string;
};

/** A picture with a title and a line under it, a little smaller than a project's card: a tutorial, or a sample. */
export function pictureCard({ title, description, picture, cropped, role, tooltip }: PictureCardContent, activate: () => void): HTMLElement {
  const card = document.createElement('div');
  card.className = CARD;
  card.tabIndex = 0;
  card.setAttribute('role', role);
  if (tooltip) {
    card.title = tooltip;
  }

  const box = document.createElement('div');
  box.className = PREVIEW_BOX;
  if (picture) {
    const img = document.createElement('img');
    img.className = cropped ? `${PREVIEW_IMAGE} p-3` : PREVIEW_IMAGE;
    img.src = picture;
    img.alt = '';
    img.draggable = false;
    box.appendChild(img);
  } else {
    box.appendChild(previewPlaceholder(null));
  }

  const body = document.createElement('div');
  body.className = 'px-3 pt-2 pb-2.5 grid gap-0.5 min-w-0';
  const heading = document.createElement('div');
  heading.className = 'font-semibold text-[13px] text-base-content';
  heading.textContent = title;
  body.appendChild(heading);
  if (description) {
    const line = document.createElement('div');
    line.className = 'text-xs text-base-content/60 line-clamp-2';
    line.textContent = description;
    body.appendChild(line);
  }

  card.addEventListener('click', activate);
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activate();
    }
  });
  card.append(box, body);
  return card;
}
