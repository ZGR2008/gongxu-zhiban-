import {useCallback, useEffect, useLayoutEffect, useRef, type MouseEvent} from 'react';

const easeOut = 'cubic-bezier(0.16, 1, 0.3, 1)';
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** One rail per navigation landmark. Measuring siblings also covers density and font changes. */
export function NavigationIndicator({active, axis}: {active: string; axis: 'horizontal' | 'vertical'}) {
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef('');
  useLayoutEffect(() => {
    const rail = ref.current;
    const nav = rail?.parentElement;
    if (!rail || !nav) return;
    const horizontal = axis === 'horizontal';
    const measure = (animate: boolean) => {
      const item = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (!item || !item.offsetWidth || !rail.getClientRects().length) {
        delete rail.dataset.ready;
        return;
      }
      const destination = horizontal
        ? `translateX(${item.offsetLeft}px) scaleX(${item.offsetWidth})`
        : `translateY(${item.offsetTop + 9}px) scaleY(${Math.max(1,item.offsetHeight - 18)})`;
      if (rail.dataset.ready && rail.style.transform === destination) return;
      rail.style.transitionDuration = animate && rail.dataset.ready && !reduceMotion() ? '220ms' : '0ms';
      rail.style.transform = destination;
      rail.dataset.ready = 'true';
    };
    measure(Boolean(previous.current && previous.current !== active));
    previous.current = active;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const resize = () => measure(false);
    preference.addEventListener('change',resize);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(nav);
    nav.querySelectorAll<HTMLElement>('a, button').forEach(item => observer?.observe(item));
    return () => { observer?.disconnect(); preference.removeEventListener('change',resize); };
  }, [active, axis]);
  return <span ref={ref} className={`nav-rail nav-rail--${axis}`} aria-hidden="true"/>;
}

/** Animate the new surface in place. Editors and focus owners keep their React identity. */
export function useRouteMotion(path: string) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef(path);
  useLayoutEffect(() => {
    const changed = previous.current !== path;
    previous.current = path;
    const content = ref.current;
    if (!changed || !content || typeof content.animate !== 'function') return;
    const section = content.querySelector('.project-navigation');
    const targets = section ? Array.from(content.querySelectorAll<HTMLElement>('.project-navigation ~ *')) : [content];
    const entry = reduceMotion() ? [{opacity: .88},{opacity: 1}] :
      [{opacity: .78, transform: 'translateY(6px)'},{opacity: 1, transform: 'translateY(0)'}];
    const animations = targets.map(el => el.animate(entry, {duration: reduceMotion() ? 110 : 180, easing: easeOut}));
    return () => animations.forEach(animation => animation.cancel());
  }, [path]);
  return ref;
}

/** Keep native summary keyboard activation and defer hiding only until its short exit finishes. */
export function useDisclosureMotion() {
  const ref = useRef<HTMLDetailsElement>(null);
  const playback = useRef<Animation | null>(null);
  useEffect(() => () => playback.current?.cancel(), []);
  const setExpanded = useCallback((expand: boolean) => {
    const details = ref.current;
    const panel = details?.querySelector<HTMLElement>('[data-disclosure-panel]');
    if (!details || !panel || (details.open && !details.hasAttribute('data-closing')) === expand) return;
    const reduced = reduceMotion();
    const hidden = reduced ? {opacity: 0} : {opacity: 0, transform: 'translateY(6px)'};
    const visible = reduced ? {opacity: 1} : {opacity: 1, transform: 'none'};
    let start: Keyframe = expand ? hidden : visible;
    if (playback.current) {
      const style = getComputedStyle(panel);
      start = reduced ? {opacity: style.opacity} : {opacity: style.opacity, transform: style.transform};
      playback.current.cancel();
    }
    if (expand) details.open = true;
    details.toggleAttribute('data-closing', !expand);
    panel.inert = !expand;
    const finish = () => {
      details.open = expand;
      details.removeAttribute('data-closing');
      panel.inert = false;
      playback.current?.cancel();
      playback.current = null;
    };
    if (typeof panel.animate !== 'function') { finish(); return; }
    const animation = panel.animate([start, expand ? visible : hidden], {
      duration: expand ? (reduced ? 110 : 200) : (reduced ? 100 : 140),
      easing: expand ? easeOut : 'ease-in', fill: 'both',
    });
    playback.current = animation;
    animation.onfinish = () => { if (playback.current === animation) finish(); };
  }, []);
  function toggle(event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    setExpanded(!ref.current?.open || Boolean(ref.current?.hasAttribute('data-closing')));
  }
  const close = useCallback(() => setExpanded(false), [setExpanded]);
  useEffect(() => {
    const details = ref.current;
    if (!details) return;
    const outside = (event: PointerEvent) => {
      if (details.open && event.target instanceof Node && !details.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (details.open && event.key === 'Escape') {
        close();
        details.querySelector('summary')?.focus({preventScroll:true});
      }
    };
    document.addEventListener('pointerdown',outside);
    details.addEventListener('keydown',escape);
    return () => {
      document.removeEventListener('pointerdown',outside);
      details.removeEventListener('keydown',escape);
    };
  }, [close]);
  return {ref,toggle,close};
}

/** Active indicators stop pulsing when scrolled out of view or the tab is hidden. */
export function useVisibleActivity<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || !active || typeof IntersectionObserver === 'undefined') return;
    let visible = false;
    const sync = () => node.toggleAttribute('data-pulse',visible && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(node);
    document.addEventListener('visibilitychange',sync);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange',sync); node.removeAttribute('data-pulse'); };
  }, [active]);
  return ref;
}
