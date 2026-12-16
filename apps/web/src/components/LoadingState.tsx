import {useEffect, useState, type ReactNode} from 'react';
import {useVisibleActivity} from './WorkspaceMotion';

export function LoadingState({ children, compact = false, section = false }: { children: ReactNode; compact?: boolean; section?: boolean }) {
  const [slow,setSlow] = useState(false);
  const activity = useVisibleActivity<HTMLDivElement>(slow);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div ref={activity} className={compact ? 'loading-state loading-state--compact' : section ? 'loading-state loading-state--section' : 'loading-state'} role="status">
      <span className="loading-state-track" aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}
