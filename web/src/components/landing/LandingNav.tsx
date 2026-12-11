import { Link } from 'react-router-dom';

const links = [
  { text: 'Home', href: '/' },
  { text: 'Dashboard', href: '/dashboard' },
  { text: 'Navigation', href: '/dashboard/navigation' },
];

export function LandingNav() {
  return (
    <nav aria-label="Primary">
      {links.map(({ href, text }) => (
        <Link
          key={href}
          to={href}
          onClick={href === '/' ? () => window.scrollTo({ top: 0 }) : undefined}
          aria-current={href === '/' ? 'page' : undefined}
          aria-label={text === 'Navigation' ? 'Open Navigation' : undefined}
        >
          {text}
        </Link>
      ))}
    </nav>
  );
}
