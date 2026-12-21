import { Component, createRef, type ReactNode } from 'react';
import { isRendered } from '../lib/visibility.js';
import { prefersReducedMotion, subscribeMotion } from '../theme/motion.js';
import { landingMotion, type ResultPage } from './use-opening.js';

type Props = { scene: 'desk' | ResultPage; children: ReactNode };

function outline(surface: HTMLElement) {
  const { top, right, bottom, left } = surface.getBoundingClientRect();
  const radius = getComputedStyle(surface).borderTopLeftRadius;
  // Do not spend most of a short motion travelling through offscreen rows.
  const limit = -Number.parseFloat(radius);
  return `inset(${Math.max(top, limit)}px ${innerWidth - right}px ${Math.max(innerHeight - bottom, limit)}px ${left}px round ${radius})`;
}

// React's pre-mutation snapshot runs before the old grid, its sticky desk
// and its scroll range disappear. Only the plain paper changes dimensions.
// The real cards stay interactive and the deck handles its own landing.
export class OpeningLayout extends Component<Props> {
  private readonly root = createRef<HTMLDivElement>();
  private readonly paper = createRef<HTMLDivElement>();
  private stop?: () => void;

  private surface() {
    return this.root.current?.querySelector<HTMLElement>(':scope > :is(.opening-desk, .opening-results)');
  }

  override getSnapshotBeforeUpdate(previous: Props) {
    if (previous.scene === this.props.scene || document.hidden || prefersReducedMotion()) return null;
    const paper = this.paper.current;
    if (this.stop && paper) return getComputedStyle(paper).clipPath;
    const surface = this.surface();
    return surface && isRendered(surface) ? outline(surface) : null;
  }

  override componentDidUpdate(previous: Props, _state: unknown, from: string | null) {
    if (previous.scene === this.props.scene) return;
    this.stop?.();
    const root = this.root.current;
    const paper = this.paper.current;
    const surface = this.surface();
    if (!root || !paper || !surface || !isRendered(root)) return;
    const scroll = root.closest('#app-scroll-region');
    if (this.props.scene === 'desk') scroll?.scrollTo({ top: 0, behavior: 'instant' });
    if (!from || !paper.animate || document.hidden || prefersReducedMotion()) return;
    // Clip one flat colour. A long gallery never needs a full-page snapshot.
    let to = outline(surface);
    const motion = paper.animate(
      { clipPath: [from, to] },
      {
        id: 'opening-background',
        ...landingMotion,
        duration: this.props.scene === 'desk' || previous.scene === 'desk' ? landingMotion.duration : 225,
        fill: 'both',
      },
    );
    root.dataset.moving = '';
    // Buttons finish their first Lit update after React commits. Correct
    // the destination before paint without restarting the animation.
    const size = new ResizeObserver(() => {
      const next = outline(surface);
      if (next === to || !(motion.effect instanceof KeyframeEffect)) return;
      to = next;
      motion.effect.setKeyframes({ clipPath: [from, to] });
    });
    size.observe(surface);
    size.observe(root);
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const stop = () => {
      controller.abort();
      size.disconnect();
      unsubscribe();
      motion.cancel();
      delete root.dataset.moving;
      this.stop = undefined;
    };
    this.stop = stop;
    const unsubscribe = subscribeMotion(stop);
    motion.addEventListener('finish', stop, options);
    motion.addEventListener('cancel', stop, options);
    window.addEventListener('resize', stop, options);
    document.addEventListener('visibilitychange', stop, options);
    scroll?.addEventListener(
      'scroll',
      () => {
        if (scroll.scrollTop) stop();
      },
      options,
    );
  }

  override componentWillUnmount() {
    this.stop?.();
  }

  override render() {
    return (
      <div className={this.props.scene === 'desk' ? 'home-layout' : 'home-layout home-reading'} ref={this.root}>
        <div className="opening-ground" aria-hidden="true" ref={this.paper} />
        {this.props.children}
      </div>
    );
  }
}
