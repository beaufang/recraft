import type { ComponentChildren } from 'preact';
import { Icon } from './Icon';

export function EmptyState({ icon, title, description, warn, children }: {
  icon: string;
  title: string;
  description?: string;
  warn?: boolean;
  children?: ComponentChildren;
}) {
  return <section class="recraft-empty">
    <div class="recraft-milestone">
      <div class={'recraft-milestone-icon' + (warn ? ' is-warn' : '')}><Icon name={icon} /></div>
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {children && <div class="recraft-row recraft-milestone-actions">{children}</div>}
    </div>
  </section>;
}
