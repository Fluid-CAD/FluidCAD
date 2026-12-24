import type { FeedTutorial } from './host';
import { pictureCard } from './picture-card';
import { sectionHeading } from './section-heading';

/**
 * "Learn FluidCAD": the feed's tutorials, a little smaller than the project
 * cards. A click leaves for the browser. Hidden while the feed has none — an
 * offline first run shows no empty section.
 */
export class LearnPanel {
  readonly element: HTMLElement;
  private readonly list: HTMLDivElement;

  constructor(private readonly openLink: (url: string) => void) {
    this.element = document.createElement('section');
    this.element.className = 'hidden mt-8';
    this.element.setAttribute('aria-label', 'Learn FluidCAD');
    this.list = document.createElement('div');
    this.list.className = 'grid gap-3.5 grid-cols-[repeat(auto-fill,minmax(170px,1fr))]';
    this.element.append(sectionHeading('Learn FluidCAD'), this.list);
  }

  render(tutorials: FeedTutorial[]): void {
    // The feed's pictures are composed square already; they are shown whole.
    this.list.replaceChildren(...tutorials.map(({ title, description, thumbnail, url }) =>
      pictureCard({ title, description, picture: thumbnail, role: 'link', tooltip: url }, () => this.openLink(url))));
    this.element.classList.toggle('hidden', tutorials.length === 0);
  }
}
