/**
 * SidebarNav.tsx – The navigation building blocks of the Sidebar: the link
 * item with its count pill, the collapsible section with its header pill and
 * rail dot.
 * Dependencies: react-router-dom, i18n.store, ui/Icon, Collapse, sidebarStyles
 */
import { NavLink } from 'react-router-dom';
import { useI18n } from '../../stores/i18n.store';
import { Icon } from '../ui/Icon';
import { Collapse } from './Collapse';
import {
  ACTIVE,
  IDLE,
  ROW,
  ROW_WRAP,
  SECTION_HEADER,
  fade,
  iconTone,
  stagger,
} from './sidebarStyles';

export interface LinkItem {
  to: string;
  icon: string;
  label: string;
  end?: boolean;
  /** Open-item count shown as a pill when above 0. */
  badge?: number;
}

/** Small count pill; the accessible text names what is counted. */
function CountBadge({ count }: { count: number }) {
  const { t } = useI18n();
  if (count <= 0) return null;
  return (
    <span
      role="status"
      aria-label={t(count === 1 ? 'pendingRequestsBadge' : 'pendingRequestsBadgePlural', {
        n: count,
      })}
      className="ml-auto inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-error px-1 text-2xs font-semibold leading-none text-white"
    >
      <span aria-hidden="true">{count > 9 ? '9+' : count}</span>
    </span>
  );
}

export function NavItem({
  item,
  rail,
  onNavigate,
}: {
  item: LinkItem;
  rail: boolean;
  onNavigate?: () => void;
}) {
  return (
    <NavLink
      to={item.to}
      end={item.end}
      title={item.label}
      onClick={onNavigate}
      className={({ isActive }) => `${ROW} ${rail ? '' : ROW_WRAP} ${isActive ? ACTIVE : IDLE}`}
    >
      {({ isActive }) => (
        <>
          <Icon
            name={item.icon}
            size={20}
            className={`shrink-0 transition-colors duration-short ease-standard ${iconTone(isActive)}`}
          />
          <span
            className={`min-w-0 flex-1 ${rail ? 'truncate' : 'whitespace-normal break-words'} ${fade(rail)}`}
          >
            {item.label}
          </span>
          {!rail && <CountBadge count={item.badge ?? 0} />}
        </>
      )}
    </NavLink>
  );
}

export function NavSection({
  id,
  icon,
  label,
  links,
  open,
  active,
  rail,
  badge = 0,
  railDotLabel,
  onToggle,
  onNavigate,
}: {
  id: string;
  icon: string;
  label: string;
  links: LinkItem[];
  open: boolean;
  /** The current route belongs to the section. */
  active: boolean;
  rail: boolean;
  /** Open-item count shown on the header while the section is collapsed. */
  badge?: number;
  /** Accessible text of the rail dot shown when badge > 0. */
  railDotLabel?: string;
  onToggle: () => void;
  onNavigate?: () => void;
}) {
  // Mark the section itself when its current item is out of sight.
  const highlighted = active && (rail || !open);
  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        title={label}
        aria-expanded={rail ? undefined : open}
        aria-controls={rail ? undefined : id}
        className={`${ROW} ${rail ? '' : ROW_WRAP} ${highlighted ? ACTIVE : `${IDLE} ${rail ? '' : SECTION_HEADER}`}`}
      >
        <span className="relative inline-flex shrink-0">
          <Icon name={icon} size={20} className={`shrink-0 ${iconTone(highlighted)}`} />
          {rail && badge > 0 && (
            <span
              role="status"
              data-testid="rail-dot"
              aria-label={railDotLabel}
              className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-error ring-2 ring-[color:var(--bg-card)]"
            />
          )}
        </span>
        <span
          className={`min-w-0 flex-1 ${rail ? 'truncate' : 'whitespace-normal break-words'} ${fade(rail)}`}
        >
          {label}
        </span>
        {!open && !rail && <CountBadge count={badge} />}
        <Icon
          name="chevron_right"
          size={14}
          className={`shrink-0 text-[color:var(--text-muted)] transition-[transform,opacity] duration-medium ease-spring ${
            open && !rail ? 'rotate-90' : ''
          } ${rail ? 'opacity-0' : 'mt-[3px]'}`}
        />
      </button>
      <Collapse id={id} open={open && !rail}>
        <ul className="ml-5 flex flex-col gap-0.5 border-l border-[color:var(--border)] pb-1 pl-2 pt-0.5">
          {links.map((item, i) => (
            <li key={item.to} className="animate-list-item-in" style={stagger(i)}>
              <NavItem item={item} rail={false} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      </Collapse>
    </>
  );
}
