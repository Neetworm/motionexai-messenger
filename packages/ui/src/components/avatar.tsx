import * as React from 'react';
import { cn } from '../lib/utils';

export interface AvatarProps extends React.HTMLAttributes<HTMLSpanElement> {}

/**
 * Avatar — renders initials on a tinted background by default.
 * Pass an image `src` to render a photograph instead.
 */
export const Avatar = React.forwardRef<HTMLSpanElement, AvatarProps & { src?: string; alt?: string }>(
  ({ className, src, alt, ...props }, ref) => (
    <span
      ref={ref}
      className={cn(
        'inline-flex items-center justify-center overflow-hidden rounded-full',
        'bg-accent text-sm font-medium text-accent-foreground',
        className,
      )}
      {...props}
    >
      {src ? (
        <img src={src} alt={alt ?? 'avatar'} className="h-full w-full object-cover" />
      ) : (
        <span className="px-1 leading-none">{props.children}</span>
      )}
    </span>
  ),
);
Avatar.displayName = 'Avatar';

/** Extract up to two initials from a display name. */
export function getInitials(name: string | undefined | null): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
