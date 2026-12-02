'use client';

import { ArrowLeft, ArrowRight, Pause, Play } from 'lucide-react';
import Image from 'next/image';
import { type KeyboardEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import styles from './styles/editorial-carousel.module.css';
import { influencerByHandle, type Influencer } from './influencers';

const carouselId = 'editorial-creator-track';
const motionQuery = '(prefers-reduced-motion: reduce)';
const rotationDuration = 34_000;

function subscribeMotion(onChange: () => void) {
  const media = window.matchMedia(motionQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function prefersReducedMotion() {
  return window.matchMedia(motionQuery).matches;
}

export function EditorialCarousel({ influencers }: { influencers: readonly Influencer[] }) {
  const viewport = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const selection = useRef<{ index: number; left: number; max: number } | null>(null);
  const [paused, setPaused] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [failedPhotos, setFailedPhotos] = useState<ReadonlySet<string>>(() => new Set());
  const reducedMotion = useSyncExternalStore<boolean | null>(
    subscribeMotion,
    prefersReducedMotion,
    () => null,
  );
  const looping = reducedMotion === false && influencers.length > 1;
  const playing = looping && !paused;

  useEffect(() => {
    const scroller = viewport.current;
    const rail = track.current;
    if (!playing || !scroller || !rail) return;

    const first = rail.children.item(0) as HTMLElement;
    const repeat = rail.children.item(influencers.length) as HTMLElement;
    let frame = 0;
    let last = 0;
    let loopWidth = 0;
    let position = scroller.scrollLeft;
    let inView = false;
    const canHover = window.matchMedia('(hover: hover)');
    let hovered = canHover.matches && scroller.matches(':hover');

    const measure = () => {
      loopWidth = repeat.offsetLeft - first.offsetLeft;
      position = scroller.scrollLeft;
    };
    const animate = (time: number) => {
      if (last && loopWidth) {
        const distance = (Math.min(time - last, 50) * loopWidth) / rotationDuration;
        position = (position + distance) % loopWidth;
        scroller.scrollLeft = position;
      }
      last = time;
      frame = window.requestAnimationFrame(animate);
    };
    const sync = () => {
      window.cancelAnimationFrame(frame);
      last = 0;
      if (inView && !hovered && document.visibilityState === 'visible') {
        measure();
        frame = window.requestAnimationFrame(animate);
      }
    };
    const enter = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || !canHover.matches) return;
      hovered = true;
      sync();
    };
    const leave = () => {
      hovered = false;
      sync();
    };
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      sync();
    });
    const sizeObserver = new ResizeObserver(measure);

    visibilityObserver.observe(scroller);
    sizeObserver.observe(rail);
    scroller.addEventListener('pointerenter', enter);
    scroller.addEventListener('pointerleave', leave);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.cancelAnimationFrame(frame);
      visibilityObserver.disconnect();
      sizeObserver.disconnect();
      scroller.removeEventListener('pointerenter', enter);
      scroller.removeEventListener('pointerleave', leave);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [playing, influencers.length]);

  function navigate(direction: 'previous' | 'next' | 'first' | 'last') {
    const scroller = viewport.current;
    const rail = track.current;
    if (!scroller || !rail || influencers.length < 2) return;

    const slides = Array.from(rail.children).slice(0, influencers.length) as HTMLElement[];
    const start = slides[0].offsetLeft;
    const offsets = slides.map((slide) => slide.offsetLeft - start);
    const last = slides.length - 1;
    const loopWidth = looping
      ? (rail.children.item(influencers.length) as HTMLElement).offsetLeft - start
      : 0;
    const max = looping
      ? offsets[last]
      : Math.max(0, offsets[last] + slides[last].offsetWidth - scroller.clientWidth);
    const left = loopWidth ? scroller.scrollLeft % loopWidth : Math.min(max, scroller.scrollLeft);
    const current = selection.current;
    const samePosition =
      current && current.max === max && Math.abs(current.left - scroller.scrollLeft) <= 1;
    let index = direction === 'last' ? last : 0;
    if (direction === 'next') {
      if (samePosition) index = (current.index + 1) % slides.length;
      else if (left < max - 1) index = offsets.findIndex((offset) => offset > left + 1);
    } else if (direction === 'previous') {
      if (samePosition) index = (current.index + last) % slides.length;
      else index = left <= 1 ? last : offsets.findLastIndex((offset) => offset < left - 1);
    }
    if (index < 0) return;

    setPaused(true);
    scroller.scrollLeft = Math.min(offsets[index], max);
    // Várias fotos compartilham a última posição quando cabem juntas no viewport.
    selection.current = { index, left: scroller.scrollLeft, max };
    setAnnouncement(
      `Mostrando @${influencers[index].handle}, foto ${index + 1} de ${influencers.length}.`,
    );
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const directions = {
      ArrowLeft: 'previous',
      ArrowRight: 'next',
      Home: 'first',
      End: 'last',
    } as const;
    const direction = directions[event.key as keyof typeof directions];
    event.preventDefault();
    navigate(direction);
  }

  return (
    <section
      id="comunidade"
      className={styles.community}
      aria-labelledby="editorial-community-title"
      aria-roledescription="carrossel"
      tabIndex={-1}
      onKeyDown={handleKey}
    >
      <div className={styles.shell}>
        <header className={styles.heading}>
          <h2 id="editorial-community-title" className={styles.title}>
            Feito com quem
            <br /> cuida da casa.
          </h2>
          <p className={styles.subtitle}>
            Conheça as influenciadoras que compartilham suas rotinas com a{' '}
            <span translate="no">NUY</span>.
          </p>
        </header>
        {reducedMotion !== null && influencers.length > 1 && (
          <div className={styles.controls}>
            {reducedMotion === false && (
              <button
                type="button"
                className={styles.playback}
                aria-controls={carouselId}
                aria-label={playing ? 'Pausar carrossel' : 'Reproduzir carrossel'}
                onFocus={(event) => {
                  if (event.currentTarget.matches(':focus-visible')) setPaused(true);
                }}
                onClick={() => {
                  if (!playing) selection.current = null;
                  setPaused(playing);
                }}
              >
                {playing ? (
                  <Pause size={17} aria-hidden="true" />
                ) : (
                  <Play size={17} aria-hidden="true" />
                )}
                {playing ? 'Pausar' : 'Reproduzir'}
              </button>
            )}
            <div className={styles.arrows}>
              <button
                type="button"
                className={styles.control}
                aria-label="Ver fotos anteriores"
                aria-controls={carouselId}
                onFocus={() => setPaused(true)}
                onClick={() => navigate('previous')}
              >
                <ArrowLeft size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`${styles.control} ${styles.next}`}
                aria-label="Ver próximas fotos"
                aria-controls={carouselId}
                onFocus={() => setPaused(true)}
                onClick={() => navigate('next')}
              >
                <ArrowRight size={20} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
        <div
          ref={viewport}
          id={carouselId}
          className={styles.viewport}
          data-loop={looping}
          role="group"
          aria-label="Fotos das criadoras NUY"
          tabIndex={0}
          onFocus={() => setPaused(true)}
          onPointerDown={() => {
            selection.current = null;
            setPaused(true);
          }}
          onWheel={(event) => {
            if (event.deltaX || (event.shiftKey && event.deltaY)) {
              selection.current = null;
              setPaused(true);
            }
          }}
        >
          <div className={styles.track} ref={track}>
            {[...influencers, ...influencers].map(({ handle, width, height, src }, index) => {
              const duplicate = index >= influencers.length;
              const defaultSrc = influencerByHandle(handle)?.src;
              const managed = defaultSrc && src !== defaultSrc;
              const imageSrc = managed && failedPhotos.has(src) ? defaultSrc : src;
              return (
                <figure
                  key={`${handle}-${duplicate ? 'duplicate' : 'original'}`}
                  className={styles.person}
                  data-duplicate={duplicate}
                  role={duplicate ? undefined : 'group'}
                  aria-roledescription={duplicate ? undefined : 'slide'}
                  aria-label={
                    duplicate ? undefined : `${handle}, ${index + 1} de ${influencers.length}`
                  }
                  aria-hidden={duplicate || undefined}
                >
                  <div className={styles.photoFrame}>
                    <Image
                      className={styles.photo}
                      src={imageSrc}
                      width={width}
                      height={height}
                      sizes="(min-width: 1200px) 270px, (min-width: 768px) 30vw, (min-width: 480px) 45vw, 82vw"
                      alt={duplicate ? '' : `Conteúdo de @${handle} com produtos NUY.`}
                      loading={index < 4 ? 'eager' : 'lazy'}
                      draggable={false}
                      onError={
                        managed && imageSrc === src
                          ? () =>
                              setFailedPhotos((current) =>
                                current.has(src) ? current : new Set(current).add(src),
                              )
                          : undefined
                      }
                    />
                  </div>
                  <figcaption className={styles.handle} translate="no">
                    @{handle}
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </div>
        <span className={styles.visuallyHidden} aria-live="polite" aria-atomic="true">
          {announcement}
        </span>
      </div>
    </section>
  );
}
