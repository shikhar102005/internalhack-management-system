import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useNavigate } from 'react-router-dom';

const links = [
  { text: 'Home', href: '/' },
  { text: 'Dashboard', href: '#late-hour-request' },
  { text: 'Navigation', href: '/dashboard/navigation' },
];

export function LandingNav() {
  const navigate = useNavigate();
  const [active, setActive] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function select(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    clearTimeout(timer.current);
    setActive(href);
    function finish() {
      setActive('');
      if (href.startsWith('#')) {
        navigate({ hash: href });
        const section = document.getElementById(href.slice(1));
        section?.focus({ preventScroll: true });
        section?.scrollIntoView();
      } else {
        navigate(href);
        if (href === '/') window.scrollTo({ top: 0 });
      }
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) finish();
    else timer.current = window.setTimeout(finish, 650);
  }
  return <nav aria-label="Primary">{links.map(({ href, text }) => (
    <a key={href} href={href} onClick={event => select(event, href)}
      aria-current={href === '/' ? 'page' : undefined}
      aria-label={text === 'Navigation' ? 'Open Navigation' : undefined}>
      {text}
      {active === href && <svg className="nav-doodle" aria-hidden="true" viewBox="0 0 120 56" preserveAspectRatio="none">
        <path d="M9 18 3 12 M13 11 9 4 M104 9l6-6 M111 16l7-3 M10 44q42 9 96-1 M19 50q42 5 77-1" />
      </svg>}
    </a>
  ))}</nav>;
}
