import type { ProjectSample } from './host';
import { pictureCard } from './picture-card';
import { sectionHeading } from './section-heading';

/**
 * "Samples": models to open and take apart, for a host that has some. They
 * are below the projects, and are all there is before the first one.
 */
export class SamplesPanel {
  readonly element: HTMLElement;

  constructor(samples: readonly ProjectSample[], open: (sample: ProjectSample) => void) {
    this.element = document.createElement('section');
    this.element.className = 'hidden';
    this.element.setAttribute('aria-label', 'Samples');
    const heading = sectionHeading('Samples');
    heading.classList.replace('mb-3', 'mb-1');
    const hint = document.createElement('p');
    hint.className = 'text-sm text-base-content/60 mb-3';
    hint.textContent = 'Open one to look around and change it. You work on a copy of your own, stored in this browser.';
    const list = document.createElement('div');
    list.className = 'grid gap-3.5 grid-cols-[repeat(auto-fill,minmax(155px,1fr))]';
    list.append(...samples.map((sample) => pictureCard({ ...sample, cropped: true, role: 'button' }, () => open(sample))));
    this.element.append(heading, hint, list);
  }

  /** `below` when there is something above it. */
  render({ shown, below }: { shown: boolean; below: boolean }): void {
    this.element.classList.toggle('hidden', !shown);
    this.element.classList.toggle('mt-8', below);
  }
}
