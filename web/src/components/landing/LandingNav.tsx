import { Link } from 'react-router-dom';

const links = [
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
          aria-label={text === 'Navigation' ? 'Open Navigation' : undefined}
        >
          {text}
        </Link>
      ))}
    </nav>
  );
}
